import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, MoreThanOrEqual, Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { Viewing } from './entities/viewing.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { ACTIVE_CONTRACT_STATUSES, Contract } from '../contracts/entities/contract.entity';
import { CreateViewingDto } from './dto/create-viewing.dto';
import {
  AttendanceDto,
  BookForLeadDto,
  L1bFailDto,
  L1bFinalizeDto,
  L1bPrepareDto,
  ResolveRescheduleTaskDto,
  UpdateViewingDto,
} from './dto/update-viewing.dto';
import { addWorkingHours } from '../leads/intake-rules';
import {
  buildViewingConfirmationNote,
  CARE_EMAIL_CONSENT_VERSION,
  hasValidCareEmailConsent,
  maskEmailAddress,
} from '../leads/lead.constants';
import { DeliveryAction } from '../delivery/delivery-action.entity';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import {
  assertCustomerSlot,
  assertStaffTime,
  assertViewingDue,
  bookableSlots,
  earliestBookableSlot,
  formatVn,
  latestBookableTime,
  parseViewingTime,
  vnDateKey,
  vnTimeKey,
} from './viewing-time';
import {
  assertNoBookingConflict,
  assertSaleFree,
  BOOKING_GAP_MINUTES,
  lockProperty,
  lockSale,
} from './booking-rules';
import { LeadsService } from '../leads/leads.service';
import { assertLeadAccess, ownerScope } from '../leads/lead-access';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { N8nService } from '../n8n/n8n.service';
import type { AuthUser } from '../auth/auth.types';
import { scheduleFor, type ScheduleRow, type VisibleScheduleRow } from './schedule-view';
import { propertyClosedReason, signStaffLink, staffLinkRefusal, staffLinkUrl, verifyStaffLink } from './staff-link';
import { confirmViewing, linkReassigned, REASSIGNED_LINK_MESSAGE } from './confirm-viewing';
import { mailFailurePhase, recordVisitMailFailure, sendVisitMail, type VisitMail, type VisitMailEvent } from './visit-mail';

const fmt = (d: Date) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const webUrl = (path: string) => `${(process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '')}${path}`;

@Injectable()
export class ViewingsService {
  private readonly logger = new Logger(ViewingsService.name);

  constructor(
    @InjectRepository(Viewing)
    private readonly viewingRepository: Repository<Viewing>,
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(Property)
    private readonly propertyRepository: Repository<Property>,
    private readonly httpService: HttpService,
    private readonly leadsService: LeadsService,
    private readonly n8nService: N8nService,
    private readonly intake: LeadIntakeService,
    @Optional() private readonly deliveryActions?: DeliveryActionsService,
  ) {}

  async create(createViewingDto: CreateViewingDto): Promise<{ viewing: Viewing; lead: Lead }> {
    const {
      name,
      email,
      phone,
      budget,
      needs,
      propertyId,
      viewingTime,
      source,
      careEmailConsent,
      website,
    } = createViewingDto;

    // Ô bẫy bot có chữ: không lưu gì
    if (website && website.trim() !== '') {
      throw new BadRequestException('Yêu cầu không hợp lệ');
    }

    const property = await this.propertyRepository.findOne({
      where: { id: propertyId },
    });

    if (!property) {
      throw new NotFoundException(`Property with id ${propertyId} not found`);
    }
    if (property.status !== 'AVAILABLE') {
      throw new BadRequestException('Căn nhà này hiện không nhận đặt lịch xem');
    }

    const { text: normalizedViewingTime, date: viewingDate } = parseViewingTime(viewingTime);
    // Khách và bot: trong giờ xem, tròn giờ, đặt trước 3 giờ làm việc, không quá 14 ngày (kiểm tra trước mọi thao tác ghi)
    assertCustomerSlot(viewingDate);

    // Kiểm tra trùng và ghi trong cùng một transaction, khoá theo căn để hai yêu cầu cùng lúc không lọt cả hai
    const { savedLead, savedViewing, emailAdded } = await this.viewingRepository.manager.transaction(async (em) => {
      await lockProperty(em, propertyId);
      // Đọc lại trong khoá: hợp đồng cọc có thể vừa chuyển căn sang RESERVED
      const current = await em.findOne(Property, { where: { id: propertyId } });
      if (!current || current.status !== 'AVAILABLE') {
        throw new BadRequestException('Căn nhà này hiện không nhận đặt lịch xem');
      }
      await assertNoBookingConflict(em, propertyId, viewingDate);

      const isTelegramBot = (source || '').trim().toLowerCase() === 'telegram';
      const { lead: savedLead, emailAdded } = await this.intake.receive(em, {
        name, email, phone, budget, needs, source: source || 'direct',
        interestedPropertyIds: [propertyId],
      }, {
        status: 'NEW',
        booking: true,
        slot: { time: viewingDate, propertyId },
        careEmailConsent: !isTelegramBot && careEmailConsent === true,
        careEmailConsentSource: 'booking_form',
      });
      const savedViewing = await em.save(
        em.create(Viewing, {
          propertyId,
          leadId: savedLead.id,
          viewingTime: viewingDate,
          status: 'NEW',
          manageToken: crypto.randomBytes(16).toString('hex'),
        }),
      );
      return { savedLead, savedViewing, emailAdded };
    });

    // Thư xác nhận đi tới email vừa gõ, mà hồ sơ cũ chưa có email để đối chiếu: chỉ dùng tên, nhu cầu, ngân sách người
    // đặt vừa gõ, không gửi thông tin đã lưu của chủ số điện thoại.
    const mailLead = emailAdded ? { ...savedLead, name, needs: needs ?? null, budget } : savedLead;
    // Call n8n webhook asynchronously so lead/viewing saving isn't blocked by n8n failure
    this.triggerN8nWebhook(mailLead, propertyId, normalizedViewingTime, savedViewing.manageToken, savedViewing.id).catch((err) => {
      this.logger.error(`Error triggering n8n webhook: ${err.message}`);
    });

    return { viewing: savedViewing, lead: savedLead };
  }

  private async triggerN8nWebhook(
    lead: Lead,
    propertyId: number,
    viewingTime: string,
    manageToken: string | null,
    viewingId: number,
  ): Promise<void> {
    const webhookUrl =
      process.env.N8N_WEBHOOK_URL ||
      'http://localhost:5678/webhook-test/viewing-requested';
    const webhookSecret = process.env.WEBHOOK_SECRET || '';

    const payload = {
      event: 'viewing_requested',
      eventId: lead.eventId || crypto.randomUUID(),
      leadId: lead.id,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      budget: Number(lead.budget),
      needs: lead.needs || '',
      source: lead.source || 'direct',
      propertyId,
      viewingTime,
      viewingId, // luồng 1 so với buổi xem mới nhất để nút Duyệt cũ không chốt nhầm buổi xem mới
      manageToken,
      assignedUserId: lead.assignedUserId ?? null, // FE-35: thông báo gửi đúng sale phụ trách
    };

    const maxRetries = 3;
    let attempt = 0;
    let success = false;

    while (attempt < maxRetries && !success) {
      attempt++;
      try {
        await firstValueFrom(
          this.httpService.post(webhookUrl, payload, {
            headers: {
              'Content-Type': 'application/json',
              'X-Webhook-Secret': webhookSecret,
            },
            timeout: 5000,
          }),
        );
        success = true;
        this.logger.log(`Successfully triggered n8n webhook for lead ${lead.id} on attempt ${attempt}`);
      } catch (error: any) {
        this.logger.warn(
          `Attempt ${attempt} to trigger n8n webhook failed: ${error.message}`,
        );
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }

    if (!success) {
      this.logger.error(
        `Failed to trigger n8n webhook for lead ${lead.id} after ${maxRetries} attempts. Setting automationStatus to FAILED.`,
      );
      // Chỉ cập nhật 2 cột này. Không save(lead) cả bản ghi: sau vài giây nhân viên có thể đã đổi
      // trạng thái khách, save cả bản ghi cũ sẽ ghi đè trạng thái đó về NEW.
      await this.leadRepository.update(lead.id, {
        automationStatus: 'FAILED',
        automationError: `Không gọi được n8n sau ${maxRetries} lần thử`,
      });
    }
  }

  // Khung giờ khách đặt được cho một căn, đánh dấu khung đã có người hẹn. Công khai, không trả dữ liệu khách.
  async getSlots(propertyId: number, now: Date = new Date()) {
    const property = await this.propertyRepository.findOne({ where: { id: propertyId } });
    if (!property) throw new NotFoundException(`Property with id ${propertyId} not found`);
    if (property.status !== 'AVAILABLE') {
      throw new BadRequestException('Căn nhà này hiện không nhận đặt lịch xem');
    }
    const earliest = earliestBookableSlot(now);
    const latest = latestBookableTime(now);
    const gapMs = BOOKING_GAP_MINUTES * 60000;
    // Cùng điều kiện "lịch đang chờ" với assertNoBookingConflict: buổi xem NEW của khách còn NEW/CONFIRMED
    const rows: { viewing_time: Date }[] = await this.viewingRepository.query(
      `SELECT v.viewing_time
         FROM viewings v JOIN leads l ON l.id = v.lead_id
        WHERE v.property_id = $1 AND v.status = 'NEW' AND l.status IN ('NEW', 'CONFIRMED')
          AND v.viewing_time > $2::timestamptz - make_interval(mins => $4)
          AND v.viewing_time < $3::timestamptz + make_interval(mins => $4)`,
      [propertyId, earliest.toISOString(), latest.toISOString(), BOOKING_GAP_MINUTES],
    );
    const taken = rows.map((r) => new Date(r.viewing_time).getTime());
    const days: { date: string; slots: { time: string; start: string; available: boolean }[] }[] = [];
    for (const slot of bookableSlots(now)) {
      const date = vnDateKey(slot);
      if (days.length === 0 || days[days.length - 1].date !== date) days.push({ date, slots: [] });
      days[days.length - 1].slots.push({
        time: vnTimeKey(slot),
        start: slot.toISOString(),
        available: !taken.some((t) => Math.abs(t - slot.getTime()) < gapMs),
      });
    }
    return { earliest: earliest.toISOString(), latest: latest.toISOString(), days };
  }

  // Kèm manageToken của khách nên sale chỉ được lấy buổi xem của khách mình phụ trách
  findAll(user: AuthUser): Promise<Viewing[]> {
    const qb = this.viewingRepository.createQueryBuilder('v');
    const scope = ownerScope(user);
    if (scope !== null) {
      qb.innerJoin(Lead, 'l', 'l.id = v.lead_id').where('l.assigned_user_id = :scope', { scope });
    }
    return qb.orderBy('v.id', 'ASC').getMany();
  }

  // Lịch xem kèm thông tin khách và căn nhà, cho trang "Lịch xem" của admin.
  // Sale thấy giờ của cả nhóm để biết ai bận, nhưng buổi của khách người khác chỉ còn giờ, căn và tên sale
  // (canOpen = false); buổi đã huỷ của người khác không ảnh hưởng tới lịch của mình nên không trả về.
  async findSchedule(user: AuthUser): Promise<VisibleScheduleRow[]> {
    const rows: ScheduleRow[] = await this.viewingRepository
      .createQueryBuilder('v')
      .innerJoin(Lead, 'l', 'l.id = v.lead_id')
      .innerJoin(Property, 'p', 'p.id = v.property_id')
      .leftJoin(User, 'u', 'u.id = l.assigned_user_id')
      .select([
        'v.id AS "id"',
        'v.viewing_time AS "viewingTime"',
        'v.status AS "viewingStatus"',
        'v.lead_id AS "leadId"',
        'l.name AS "leadName"',
        'l.phone AS "leadPhone"',
        'l.level AS "leadLevel"',
        'l.status AS "leadStatus"',
        'l.assigned_user_id AS "assignedUserId"',
        'u.name AS "assignedUserName"',
        'p.id AS "propertyId"',
        'p.name AS "propertyName"',
        'p.address AS "propertyAddress"',
        'p.status AS "propertyStatus"',
      ])
      .orderBy('v.viewing_time', 'ASC')
      .getRawMany();
    return scheduleFor(rows, user);
  }

  // Nhân viên đổi giờ xem. Khách đã chốt lịch (CONFIRMED) thì n8n gửi email báo giờ mới.
  async update(id: number, dto: UpdateViewingDto, user: AuthUser): Promise<Viewing & { mail: VisitMail | null }> {
    const viewing = await this.viewingRepository.findOne({ where: { id } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${id} not found`);

    const lead = await this.leadsService.findOneFor(viewing.leadId, user);
    if (lead.status !== 'NEW' && lead.status !== 'CONFIRMED') {
      throw new BadRequestException('Chỉ đổi giờ được khi khách đang ở trạng thái NEW hoặc CONFIRMED');
    }
    if (viewing.status !== 'NEW') {
      throw new BadRequestException('Buổi xem này đã kết thúc hoặc đã huỷ, không đổi giờ được');
    }

    return this.reschedule(viewing, lead, dto.viewingTime, user);
  }

  // Đổi giờ trên chính dòng viewing (mỗi khách chỉ một dòng), có kiểm tra trùng lịch của căn
  // noShowNote: hẹn lại sau khi khách không đến; chỉ ghi sự kiện VIEWING_NO_SHOW khi giờ mới đã qua kiểm tra trùng
  private async reschedule(
    viewing: Viewing,
    lead: Lead,
    rawTime: string,
    user: AuthUser,
    noShowNote?: string,
  ): Promise<Viewing & { mail: VisitMail | null }> {
    const { date } = parseViewingTime(rawTime);
    // Nhân viên: giờ ở tương lai và trong giờ xem
    assertStaffTime(date);

    const { saved, currentLead } = await this.viewingRepository.manager.transaction(async (em) => {
      await lockProperty(em, viewing.propertyId);
      const currentLead = await em.getRepository(Lead).findOne({ where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
      const currentViewing = await em.getRepository(Viewing).findOne({ where: { id: viewing.id }, lock: { mode: 'pessimistic_write' } });
      if (!currentLead || !['NEW', 'CONFIRMED'].includes(currentLead.status) || !currentViewing || currentViewing.status !== 'NEW') {
        throw new BadRequestException('Khách hoặc lịch đã được xử lý, hãy tải lại trước khi đổi giờ.');
      }
      if (noShowNote && currentViewing.viewingTime.getTime() !== viewing.viewingTime.getTime()) {
        throw new BadRequestException('Khách hoặc lịch đã thay đổi, hãy tải lại trước khi điểm danh.');
      }
      assertLeadAccess(currentLead, user); // có thể vừa được chuyển cho người khác
      await assertNoBookingConflict(em, viewing.propertyId, date, viewing.id);
      // FE-53: sale phụ trách không được có buổi xem ở căn khác cách giờ mới dưới 90 phút
      if (currentLead.assignedUserId) {
        await lockSale(em, currentLead.assignedUserId);
        await assertSaleFree(em, currentLead.assignedUserId, date, {
          propertyId: viewing.propertyId,
          excludeViewingId: viewing.id,
        });
      }
      const oldTime = currentViewing.viewingTime;
      currentViewing.viewingTime = date;
      const updated = await em.save(currentViewing);
      await this.closeOpenRescheduleTasks(em, currentViewing.id, 'RESOLVED', user.name, 'Đã đổi sang giờ xem mới');
      // Sự kiện ghi cùng transaction: mã của nó là phiên bản lần đổi giờ trong khoá chống gửi trùng (l1bActionKey)
      if (noShowNote) await em.getRepository(LeadEvent).save({ leadId: lead.id, actorUserId: user.id, type: 'VIEWING_NO_SHOW', note: noShowNote });
      await em.getRepository(LeadEvent).save({
        leadId: lead.id,
        actorUserId: user.id,
        type: 'VIEWING_RESCHEDULED',
        note: `${fmt(oldTime)} -> ${fmt(date)} (bởi ${user.name})`,
      });
      if (!currentLead.firstResponseAt) {
        currentLead.firstResponseAt = new Date();
        await em.save(currentLead);
      }
      return { saved: updated, currentLead };
    });

    // Khách đã chốt lịch thì báo giờ mới; thư lỗi thì giờ mới vẫn giữ, `mail` cho biết sale phải gọi báo
    const mail =
      currentLead.status === 'CONFIRMED'
        ? await sendVisitMail(this.viewingRepository.manager, this.n8nService, {
            event: 'rescheduled', leadId: lead.id, email: currentLead.email, viewingId: saved.id, viewingTime: date, by: user.name,
          })
        : null;
    return { ...saved, mail };
  }

  // Sale hoặc quản lý đặt lịch hộ khách. Nhân viên đã hẹn trực tiếp với khách nên lịch chốt ngay, không qua bước duyệt.
  // Không bị giới hạn 3 giờ, 14 ngày, giờ tròn của khách (docs 01 mục 1.1).
  async bookForLead(leadId: number, dto: BookForLeadDto, user: AuthUser): Promise<{ viewing: Viewing; mail: VisitMail }> {
    const { date } = parseViewingTime(dto.viewingTime);
    assertStaffTime(date);
    const { viewing, lead } = await this.viewingRepository.manager.transaction(async (em) => {
      await lockProperty(em, dto.propertyId);
      const lead = await em.findOne(Lead, { where: { id: leadId }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${leadId} not found`);
      assertLeadAccess(lead, user);
      if (lead.status === 'LOST') throw new ConflictException('Khách đã đóng. Hãy mở lại khách trước khi đặt lịch xem.');
      if (
        ['DEPOSIT', 'SIGNED'].includes(lead.status) ||
        (await em.getRepository(Contract).existsBy({ leadId, status: In(ACTIVE_CONTRACT_STATUSES) }))
      ) {
        throw new ConflictException('Khách đang có hợp đồng đặt cọc, không đặt thêm lịch xem được. Cần xử lý hợp đồng trước.');
      }
      const open = await em.findOne(Viewing, { where: { leadId, status: 'NEW' }, order: { id: 'DESC' } });
      if (open) throw new ConflictException(`Khách đang có lịch xem lúc ${fmt(open.viewingTime)}. Hãy đổi giờ hoặc xử lý lịch đó trước.`);
      const property = await em.findOne(Property, { where: { id: dto.propertyId } });
      if (property?.status !== 'AVAILABLE') throw new ConflictException('Căn nhà này hiện không nhận lịch xem. Hãy chọn căn đang bán.');
      await assertNoBookingConflict(em, property.id, date);
      if (lead.assignedUserId) {
        await lockSale(em, lead.assignedUserId);
        await assertSaleFree(em, lead.assignedUserId, date, { propertyId: property.id });
      }
      const viewing = await em.save(
        em.create(Viewing, {
          leadId,
          propertyId: property.id,
          viewingTime: date,
          status: 'NEW',
          manageToken: crypto.randomBytes(16).toString('hex'),
        }),
      );
      const old = lead.status;
      lead.status = 'CONFIRMED';
      lead.approvalUrl = null;
      lead.interestedPropertyIds = [...new Set([...(lead.interestedPropertyIds ?? []), property.id])];
      if (!lead.firstResponseAt) lead.firstResponseAt = new Date();
      await em.save(lead);
      const how = `${user.name} đặt lịch hộ khách, căn ${property.name} lúc ${fmt(date)}`;
      await em.getRepository(LeadEvent).save([
        { leadId, actorUserId: user.id, type: 'STATUS_CHANGED', note: `${old} -> CONFIRMED: ${how}` },
        { leadId, actorUserId: user.id, type: 'APPROVED', note: `${how} (${buildViewingConfirmationNote(viewing.id, date)})` },
      ]);
      return { viewing, lead };
    });
    const mail = await sendVisitMail(this.viewingRepository.manager, this.n8nService, {
      event: 'approved', leadId, email: lead.email, viewingId: viewing.id, viewingTime: date, by: user.name,
    });
    return { viewing, mail };
  }

  // Nhân viên ghi nhận kết quả buổi xem: có đến / không đến (hẹn lại hoặc đóng)
  async recordAttendance(id: number, dto: AttendanceDto, user: AuthUser) {
    const viewing = await this.viewingRepository.findOne({ where: { id } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${id} not found`);
    const lead = await this.leadsService.findOneFor(viewing.leadId, user);

    if (dto.outcome === 'ATTENDED') {
      return this.leadsService.markAttended(lead, viewing, user, dto.note);
    }

    if (lead.status !== 'CONFIRMED') {
      throw new BadRequestException('Chỉ ghi nhận "không đến" được khi khách đã chốt lịch (CONFIRMED)');
    }
    if (viewing.status !== 'NEW') {
      throw new BadRequestException('Buổi xem này đã được ghi nhận rồi');
    }
    assertViewingDue(viewing.viewingTime);
    const by = `(bởi ${user.name})`;

    if (dto.next === 'RESCHEDULE') {
      const { mail } = await this.reschedule(
        viewing,
        lead,
        dto.viewingTime as string,
        user,
        `Khách không đến buổi xem ${fmt(viewing.viewingTime)}, hẹn lại ${dto.note ? dto.note + ' ' : ''}${by}`,
      );
      return { ...(await this.leadsService.findOne(lead.id)), mail };
    }

    // L2 phải thấy đồng thời mốc vắng, trạng thái khách và lịch sử đã hoàn tất.
    return this.viewingRepository.manager.transaction(async em => {
      const leads = em.getRepository(Lead);
      const views = em.getRepository(Viewing);
      const current = await leads.findOne({ where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
      const visit = await views.findOne({ where: { id, leadId: lead.id }, lock: { mode: 'pessimistic_write' } });
      if (current?.status !== 'CONFIRMED' || visit?.status !== 'NEW' || !visit.viewingTime ||
          visit.viewingTime.getTime() !== viewing.viewingTime?.getTime()) {
        throw new BadRequestException('Khách hoặc lịch đã thay đổi, hãy tải lại trước khi điểm danh.');
      }
      assertLeadAccess(current, user);
      assertViewingDue(visit.viewingTime);
      await views.update(visit.id, { status: 'NO_SHOW', noShowAt: new Date() });
      await this.closeOpenRescheduleTasks(em, visit.id, 'CANCELLED', user.name, 'Khách không đến buổi xem');
      current.status = await this.baseStatus(em, lead.id);
      await em.getRepository(LeadEvent).save([
        { leadId: lead.id, actorUserId: user.id, type: 'VIEWING_NO_SHOW',
          note: `Khách không đến buổi xem ${fmt(visit.viewingTime)} ${by}` },
        { leadId: lead.id, actorUserId: user.id, type: 'STATUS_CHANGED',
          note: `CONFIRMED -> ${current.status}: Khách không đến ${dto.note ? dto.note + ' ' : ''}${by}` },
      ]);
      return leads.save(current);
    });
  }

  // ---- Khách tự quản lý lịch qua link /lich/<token> ----

  private async findByManageToken(token: string): Promise<{ viewing: Viewing; lead: Lead; property: Property | null }> {
    const viewing = token ? await this.viewingRepository.findOne({ where: { manageToken: token } }) : null;
    if (!viewing) throw new NotFoundException('Liên kết không hợp lệ');
    const lead = await this.leadsService.findOne(viewing.leadId);
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    return { viewing, lead, property };
  }

  private canCustomerChange(viewing: Viewing, lead: Lead): boolean {
    return (
      (lead.status === 'NEW' || lead.status === 'CONFIRMED') &&
      viewing.status === 'NEW' &&
      viewing.viewingTime !== null &&
      viewing.viewingTime.getTime() > Date.now()
    );
  }

  private assertCustomerCanChange(viewing: Viewing, lead: Lead): void {
    if (!this.canCustomerChange(viewing, lead)) {
      throw new BadRequestException('Lịch này không còn thay đổi được. Vui lòng liên hệ nhân viên nếu cần hỗ trợ.');
    }
  }

  private async closeOpenRescheduleTasks(
    em: EntityManager,
    viewingId: number,
    status: 'RESOLVED' | 'CANCELLED',
    resolvedBy: string,
    resolutionNote: string,
  ): Promise<void> {
    if (!em.connection?.hasMetadata?.(ViewingRescheduleTask)) return;
    await em.getRepository(ViewingRescheduleTask).update(
      { viewingId, status: 'OPEN' },
      { status, resolvedAt: new Date(), resolvedBy, resolutionNote },
    );
  }

  async getManageInfo(token: string) {
    const { viewing, lead, property } = await this.findByManageToken(token);
    const consented = hasValidCareEmailConsent(lead);
    // Không trả tên đã lưu: người đặt bằng số điện thoại của khách chưa có email sẽ nhận link này
    return {
      propertyName: property?.name ?? null,
      propertyAddress: property?.address ?? null,
      viewingTime: viewing.viewingTime,
      leadStatus: lead.status,
      viewingStatus: viewing.status,
      canChange: this.canCustomerChange(viewing, lead),
      hasEmail: !!lead.email?.trim(),
      emailMasked: maskEmailAddress(lead.email),
      careEmailConsent: consented,
      careEmailConsentAt: consented ? lead.careEmailConsentAt : null,
      careEmailConsentVersion: CARE_EMAIL_CONSENT_VERSION,
    };
  }

  async updateCustomerCareEmailConsent(token: string, consent: boolean) {
    const { viewing } = await this.findByManageToken(token);
    return this.viewingRepository.manager.transaction(async (em) => {
      const lead = await em.getRepository(Lead).findOne({
        where: { id: viewing.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead) throw new NotFoundException('Liên kết không hợp lệ');
      const now = new Date();
      const normalizedEmail = lead.email?.trim().toLowerCase() || null;
      if (consent) {
        if (!normalizedEmail) {
          throw new BadRequestException('Hồ sơ chưa có địa chỉ email để đăng ký nhận thư chăm sóc.');
        }
        lead.careEmailConsent = true;
        lead.careEmailConsentEmail = normalizedEmail;
        lead.careEmailConsentAt = now;
        lead.careEmailConsentSource = 'manage_link';
        lead.careEmailConsentVersion = CARE_EMAIL_CONSENT_VERSION;
        lead.careEmailRevokedAt = null;
        await em.getRepository(Lead).save(lead);
        await em.getRepository(LeadEvent).save({
          leadId: lead.id,
          type: 'CARE_EMAIL_CONSENT_GRANTED',
          note: `Khách tự xác nhận qua link quản lý lịch (${CARE_EMAIL_CONSENT_VERSION})`,
        });
      } else {
        lead.careEmailConsent = false;
        lead.careEmailRevokedAt = now;
        await em.getRepository(Lead).save(lead);
        await em.getRepository(LeadEvent).save({
          leadId: lead.id,
          type: 'CARE_EMAIL_CONSENT_REVOKED',
          note: 'Khách tự rút quyền nhận email chăm sóc qua link quản lý lịch',
        });
      }
      const active = hasValidCareEmailConsent(lead);
      return {
        ok: true as const,
        careEmailConsent: active,
        emailMasked: maskEmailAddress(lead.email),
        careEmailConsentAt: active ? lead.careEmailConsentAt : null,
      };
    });
  }

  // Một buổi xem kết thúc mà khách chưa đến (khách huỷ, không đến): lead không bị đóng mà về trạng thái gốc:
  // VIEWED nếu đã từng đến buổi khác, không thì CONSULTING (sale tiếp tục chăm).
  private async baseStatus(em: EntityManager, leadId: number): Promise<'VIEWED' | 'CONSULTING'> {
    return (await em.getRepository(Viewing).existsBy({ leadId, status: 'ATTENDED' })) ? 'VIEWED' : 'CONSULTING';
  }

  async customerCancel(token: string): Promise<{ ok: true }> {
    const { viewing: initial, property } = await this.findByManageToken(token);
    const { lead, viewing } = await this.viewingRepository.manager.transaction(async (em) => {
      await lockProperty(em, initial.propertyId);
      const lead = await em.findOne(Lead, { where: { id: initial.leadId }, lock: { mode: 'pessimistic_write' } });
      const viewing = await em.findOne(Viewing, { where: { id: initial.id }, lock: { mode: 'pessimistic_write' } });
      if (!lead || !viewing) throw new NotFoundException('Liên kết không hợp lệ');
      // Kiểm lại trong khoá: sale có thể vừa điểm danh hoặc đóng khách
      this.assertCustomerCanChange(viewing, lead);
      viewing.status = 'CANCELLED';
      await em.save(viewing);
      await this.closeOpenRescheduleTasks(em, viewing.id, 'CANCELLED', 'Khách hàng', 'Khách tự huỷ lịch');
      const old = lead.status;
      lead.status = await this.baseStatus(em, lead.id);
      lead.approvalUrl = null;
      await em.save(lead);
      await em.getRepository(LeadEvent).save([
        { leadId: lead.id, type: 'VIEWING_CANCELLED', note: `Khách tự huỷ lịch xem ${fmt(viewing.viewingTime)} qua link trong email` },
        { leadId: lead.id, type: 'STATUS_CHANGED', note: `${old} -> ${lead.status}: Khách tự huỷ lịch` },
      ]);
      return { lead, viewing };
    });
    this.tellAssignee(lead, viewing, property, 'Khách huỷ lịch xem', 'Khách vừa tự huỷ lịch. Gọi hỏi lý do và hẹn giờ khác nếu khách còn nhu cầu.');
    return { ok: true };
  }

  // Báo người phụ trách khách vừa làm gì với lịch. Gọi sau khi commit và không chờ: khách không phải đợi n8n.
  private tellAssignee(lead: Lead, viewing: Viewing, property: Property | null, title: string, message: string, note?: string | null): void {
    void this.n8nService.notifyStaff({ assigneeId: lead.assignedUserId, ...this.staffMessage(lead, viewing, property, title, message, note) });
  }

  private staffMessage(lead: Lead, viewing: Viewing, property: Property | null, title: string, message: string, note?: string | null) {
    return {
      leadId: lead.id,
      title: `${title}: ${lead.name}`,
      message,
      ...(note ? { note } : {}),
      fields: [
        { icon: '👤', label: 'Khách', value: lead.name },
        { icon: '📞', label: 'Điện thoại', value: lead.phone },
        { icon: '🏠', label: 'Căn nhà', value: property?.name ?? `Căn #${viewing.propertyId}` },
        { icon: '🕒', label: 'Giờ hẹn', value: fmt(viewing.viewingTime) },
      ],
      actions: [{ label: 'Mở hồ sơ khách', url: webUrl(`/admin/leads/${lead.id}`) }],
    };
  }

  async customerRescheduleRequest(token: string, note?: string) {
    const { viewing: initialViewing, property } = await this.findByManageToken(token);
    const { result, notify } = await this.viewingRepository.manager.transaction(async (em) => {
      const lead = await em.getRepository(Lead).findOne({
        where: { id: initialViewing.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      const viewing = await em.getRepository(Viewing).findOne({
        where: { id: initialViewing.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead || !viewing) throw new NotFoundException('Liên kết không hợp lệ');
      this.assertCustomerCanChange(viewing, lead);

      const now = new Date();
      let assigneeId = lead.assignedUserId ?? null;
      if (assigneeId === null && em.connection?.hasMetadata?.(User)) {
        const manager = await em.getRepository(User).findOne({ where: { role: 'MANAGER', active: true }, order: { id: 'ASC' } });
        assigneeId = manager?.id ?? null;
      }

      const trimmedNote = note?.trim() || null;
      let task: ViewingRescheduleTask | null = null;
      if (em.connection?.hasMetadata?.(ViewingRescheduleTask)) {
        const taskRepo = em.getRepository(ViewingRescheduleTask);
        task = await taskRepo.findOne({
          where: { viewingId: viewing.id, status: 'OPEN' },
          lock: { mode: 'pessimistic_write' },
        });
        if (task) {
          task.requestCount += 1;
          task.lastRequestedAt = now;
          task.requestedViewingTime = viewing.viewingTime;
          if (assigneeId !== null) task.assignedUserId = assigneeId;
          if (trimmedNote) task.note = trimmedNote;
          task = await taskRepo.save(task);
        } else {
          task = await taskRepo.save(
            taskRepo.create({
              viewingId: viewing.id,
              leadId: lead.id,
              requestedViewingTime: viewing.viewingTime,
              status: 'OPEN',
              assignedUserId: assigneeId,
              dueAt: addWorkingHours(now, 2),
              note: trimmedNote,
              requestCount: 1,
              lastRequestedAt: now,
            }),
          );
        }
      }

      // Bấm lại nhiều lần trong 10 phút chỉ ghi một sự kiện lịch sử (công việc mở vẫn cập nhật requestCount)
      const recent: unknown[] = await em.query(
        `SELECT 1 FROM lead_events WHERE lead_id = $1 AND type = 'CUSTOMER_RESCHEDULE_REQUESTED'
            AND created_at > now() - interval '10 minutes' LIMIT 1`,
        [lead.id],
      );
      if (recent.length === 0) {
        await em.getRepository(LeadEvent).save({
          leadId: lead.id,
          type: 'CUSTOMER_RESCHEDULE_REQUESTED',
          note: `Khách xin đổi lịch ${fmt(viewing.viewingTime)}${trimmedNote ? ': ' + trimmedNote : ''}`,
        });
      }
      const result = {
        ok: true as const,
        ...(task
          ? {
              taskId: task.id,
              assignedUserId: task.assignedUserId,
              dueAt: task.dueAt,
              requestCount: task.requestCount,
            }
          : {}),
      };
      return { result, notify: recent.length === 0 ? { lead, viewing, note: trimmedNote } : null };
    });
    if (notify) {
      this.tellAssignee(notify.lead, notify.viewing, property, 'Khách xin đổi giờ xem',
        'Gọi khách để hẹn giờ mới rồi đổi giờ trên hồ sơ. Khách đồng ý giữ giờ cũ thì bấm "Đã xử lý (giữ giờ cũ)".', notify.note);
    }
    return result;
  }

  async listRescheduleTasks(user: AuthUser) {
    const qb = this.viewingRepository.manager
      .getRepository(ViewingRescheduleTask)
      .createQueryBuilder('rt')
      .innerJoin(Lead, 'l', 'l.id = rt.lead_id')
      .innerJoin(Viewing, 'v', 'v.id = rt.viewing_id')
      .leftJoin(Property, 'p', 'p.id = v.property_id')
      .leftJoin(User, 'u', 'u.id = rt.assigned_user_id')
      .select([
        'rt.id AS id',
        'rt.viewing_id AS "viewingId"',
        'rt.lead_id AS "leadId"',
        'rt.status AS status',
        'rt.assigned_user_id AS "assignedUserId"',
        'u.name AS "assigneeName"',
        'rt.due_at AS "dueAt"',
        'rt.requested_viewing_time AS "requestedViewingTime"',
        'rt.note AS note',
        'rt.request_count AS "requestCount"',
        'rt.last_requested_at AS "lastRequestedAt"',
        'l.name AS "leadName"',
        'l.status AS "leadStatus"',
        'v.viewing_time AS "viewingTime"',
        'v.status AS "viewingStatus"',
        'p.name AS "propertyName"',
      ])
      .where("rt.status = 'OPEN'")
      .orderBy('rt.due_at', 'ASC')
      .addOrderBy('rt.id', 'ASC');
    // Theo người đang phụ trách khách, không theo người được giao lúc tạo việc: khách có thể đã chuyển sale
    const scope = ownerScope(user);
    if (scope !== null) qb.andWhere('l.assigned_user_id = :scope', { scope });
    return qb.getRawMany();
  }

  // Khách đồng ý giữ giờ cũ: đóng yêu cầu đổi giờ rồi báo khách lịch không đổi. Đổi sang giờ mới thì việc tự đóng.
  async resolveRescheduleTask(viewingId: number, dto: ResolveRescheduleTaskDto, user: AuthUser): Promise<ViewingRescheduleTask & { mail: VisitMail | null }> {
    const initial = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!initial) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    const { task, lead, viewing } = await this.viewingRepository.manager.transaction(async (em) => {
      const lead = await em.getRepository(Lead).findOne({
        where: { id: initial.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead) throw new NotFoundException(`Lead with id ${initial.leadId} not found`);
      assertLeadAccess(lead, user);
      const viewing = await em.getRepository(Viewing).findOneOrFail({
        where: { id: viewingId },
        lock: { mode: 'pessimistic_write' },
      });
      const taskRepo = em.getRepository(ViewingRescheduleTask);
      const task = await taskRepo.findOne({
        where: { viewingId, status: 'OPEN' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) throw new NotFoundException('Buổi xem này không có yêu cầu đổi giờ đang mở');
      const now = new Date();
      task.status = 'RESOLVED';
      task.resolvedAt = now;
      task.resolvedBy = user.name;
      task.resolutionNote = dto.note?.trim() || 'Khách đồng ý giữ giờ cũ';
      await taskRepo.save(task);
      if (!lead.firstResponseAt) {
        lead.firstResponseAt = now;
        await em.getRepository(Lead).save(lead);
      }
      await em.getRepository(LeadEvent).save({
        leadId: lead.id,
        type: 'RESCHEDULE_TASK_RESOLVED',
        actorUserId: user.id,
        note: `Buổi xem #${viewing.id}: ${task.resolutionNote} (bởi ${user.name})`,
      });
      return { task, lead, viewing };
    });
    if (!this.canCustomerChange(viewing, lead)) return { ...task, mail: null };
    if (!lead.email?.trim()) return { ...task, mail: 'NO_EMAIL' };
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    const sent = await this.n8nService.notifyCustomer({
      to: lead.email.trim(),
      name: lead.name,
      subject: 'Lịch xem nhà của anh/chị giữ nguyên giờ cũ',
      lines: [
        `Theo trao đổi với nhân viên, lịch xem ${property?.name ?? 'nhà'} của anh/chị giữ nguyên lúc ${formatVn(viewing.viewingTime)}.`,
        'Nếu cần thay đổi, anh/chị vui lòng liên hệ nhân viên phụ trách.',
      ],
      ...(viewing.manageToken ? { action: { label: 'Xem, đổi hoặc huỷ lịch', url: webUrl(`/lich/${viewing.manageToken}`) } } : {}),
    });
    return { ...task, mail: sent ? 'SENDING' : 'FAILED' };
  }

  // ---- Link Duyệt / Đổi giờ cho nhân viên (FE-35) ----

  // n8n (luồng 1) xin hai link cho buổi xem vừa đặt để gắn vào thông báo
  async issueStaffLinks(viewingId: number) {
    const viewing = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    // Link gắn với người đang phụ trách: khách chuyển sang sale khác thì link cũ hết tác dụng
    const assigneeId = (await this.leadsService.findOne(viewing.leadId)).assignedUserId ?? 0;
    return {
      approveUrl: staffLinkUrl(signStaffLink({ viewingId, action: 'approve', assigneeId })),
      rescheduleUrl: staffLinkUrl(signStaffLink({ viewingId, action: 'reschedule', assigneeId })),
    };
  }

  private async loadStaffLink(token: string) {
    // Mọi lỗi (token hỏng, buổi xem không còn) đều trả cùng một thông báo, không lộ buổi xem có tồn tại hay không
    const invalid = new NotFoundException('Liên kết không hợp lệ');
    const parsed = verifyStaffLink(token);
    if (!parsed) throw invalid;
    const viewing = await this.viewingRepository.findOne({ where: { id: parsed.viewingId } });
    if (!viewing) throw invalid;
    const lead = await this.leadRepository.findOne({ where: { id: viewing.leadId } });
    if (!lead) throw invalid;
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    const latest = await this.viewingRepository.findOne({ where: { leadId: lead.id }, order: { id: 'DESC' } });
    // Link không cần đăng nhập: người phụ trách bị khoá thì link trong email cũ của họ cũng hết dùng được
    const ownerLocked = !!lead.assignedUserId
      && (await this.viewingRepository.manager.existsBy(User, { id: lead.assignedUserId, active: false }));
    const refusal = linkReassigned(parsed.assigneeId, lead)
      ? REASSIGNED_LINK_MESSAGE
      : ownerLocked
      ? 'Tài khoản người phụ trách đã bị khoá. Quản lý mở hồ sơ trong trang quản trị để xử lý.'
      : staffLinkRefusal({
          action: parsed.action,
          leadStatus: lead.status,
          automationStatus: lead.automationStatus,
          requestedAt: viewing.createdAt ?? null,
          viewingStatus: viewing.status,
          viewingTime: viewing.viewingTime,
          isOpenViewing: latest?.id === viewing.id,
          propertyStatus: property?.status ?? null,
        });
    return { parsed, viewing, lead, property, refusal };
  }

  // Mở link chỉ xem tóm tắt, không đổi gì và không trả số điện thoại hay email
  async previewStaffLink(token: string) {
    const { parsed, viewing, lead, property, refusal } = await this.loadStaffLink(token);
    return {
      action: parsed.action,
      leadName: lead.name,
      propertyName: property?.name ?? null,
      propertyAddress: property?.address ?? null,
      viewingTime: viewing.viewingTime,
      leadStatus: lead.status,
      viewingStatus: viewing.status,
      canAct: refusal === null,
      refusal,
    };
  }

  async confirmStaffLink(token: string): Promise<{ ok: true; action: string; already?: true; mail?: VisitMail }> {
    const { parsed, viewing, lead, refusal } = await this.loadStaffLink(token);
    if (refusal) throw new BadRequestException(refusal);

    if (parsed.action === 'approve') {
      const confirmed = await confirmViewing(this.viewingRepository.manager, {
        leadId: lead.id,
        link: { viewingId: viewing.id, assigneeId: parsed.assigneeId },
      });
      const mail = await sendVisitMail(this.viewingRepository.manager, this.n8nService, {
        event: 'approved',
        leadId: lead.id,
        email: confirmed.lead.email,
        viewingId: viewing.id,
        viewingTime: confirmed.viewing.viewingTime,
        by: 'thông báo của nhân viên',
      });
      return { ok: true, action: parsed.action, mail };
    }

    // Bấm lại nhiều lần trong 10 phút chỉ gửi một thư cho khách
    const recent: unknown[] = await this.leadRepository.query(
      `SELECT 1 FROM lead_events WHERE lead_id = $1 AND type = 'RESCHEDULE_REQUESTED'
          AND created_at > now() - interval '10 minutes' LIMIT 1`,
      [lead.id],
    );
    if (recent.length > 0) return { ok: true, action: parsed.action, already: true };
    try {
      await this.n8nService.callWebhook('viewing-admin-action', {
        event: 'reschedule_requested',
        leadId: lead.id,
        viewingId: viewing.id,
        by: 'thông báo của nhân viên',
      });
    } catch {
      throw new BadGatewayException('Không gọi được n8n để xử lý, vui lòng thử lại hoặc dùng trang quản trị.');
    }
    // Ghi nhận phản hồi đầu tiên cho người phụ trách (nếu có): link không đăng nhập nên không biết ai bấm
    if (lead.assignedUserId) {
      await this.leadsService.recordFirstResponse(lead.id, {
        id: lead.assignedUserId,
        email: '',
        name: 'thông báo của nhân viên',
        role: 'SALE',
      });
    }
    return { ok: true, action: parsed.action, mail: lead.email?.trim() ? 'SENDING' : 'NO_EMAIL' };
  }

  // ---- Luồng 1b gửi thư theo buổi xem & giờ hẹn (harden-core-n8n-workflows 3.2). Lịch đã chốt trước khi gọi tới đây ----

  // Khoá chống gửi trùng. Đổi giờ kèm mã sự kiện VIEWING_RESCHEDULED mới nhất: đổi 10:00 -> 14:00 -> 10:00 là hai lần
  // đổi khác nhau nên khách nhận đủ hai thư, còn chạy lại của cùng một lần đổi vẫn trùng khoá.
  private async l1bActionKey(em: EntityManager, event: VisitMailEvent, viewing: Viewing): Promise<string> {
    const base = `L1B_${event.toUpperCase()}:${viewing.id}:${viewing.viewingTime.toISOString()}`;
    if (event !== 'rescheduled') return base;
    const change = await em.getRepository(LeadEvent).findOne({
      where: { leadId: viewing.leadId, type: 'VIEWING_RESCHEDULED' },
      order: { id: 'DESC' },
    });
    return change ? `${base}:${change.id}` : base;
  }

  async l1bPrepare(viewingId: number, dto: L1bPrepareDto) {
    const viewing = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    const lead = await this.leadRepository.findOne({ where: { id: viewing.leadId } });
    if (!lead) throw new NotFoundException(`Lead with id ${viewing.leadId} not found`);
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    const latest = await this.viewingRepository.findOne({ where: { leadId: lead.id }, order: { id: 'DESC' } });
    const viewingTimeIso = viewing.viewingTime.toISOString();
    const actionKey = await this.l1bActionKey(this.viewingRepository.manager, dto.event, viewing);
    // Lần chạy này soạn thư theo giờ cũ: bỏ, lần đổi giờ mới có lần chạy riêng
    if (dto.viewingTime && new Date(dto.viewingTime).getTime() !== viewing.viewingTime.getTime()) {
      return { action: 'SKIP' as const, actionId: null, actionKey, reason: 'Buổi xem vừa đổi giờ, thư theo giờ mới do lần chạy khác gửi' };
    }

    // Nếu trước đó thư cho chính buổi + giờ hẹn này đã được SMTP tiếp nhận (DELIVERED), cho phép bù trạng thái ngay cả khi một phần DB đã cập nhật.
    const existingAction = this.deliveryActions
      ? await this.deliveryActions.findByKey(actionKey)
      : await this.viewingRepository.manager.getRepository(DeliveryAction).findOneBy({ actionKey });

    if (existingAction?.status === 'DELIVERED') {
      return {
        action: 'FINALIZE_ONLY' as const,
        actionId: existingAction.id,
        actionKey,
        receipt: existingAction.receipt,
        viewingId: viewing.id,
        viewingTime: viewingTimeIso,
        leadId: lead.id,
        leadName: lead.name,
        email: lead.email,
        propertyName: property?.name ?? null,
        propertyAddress: property?.address ?? null,
        manageToken: viewing.manageToken,
      };
    }

    // Chặn click link của buổi xem cũ, lịch đã huỷ, hoặc sai trạng thái.
    const isLatestViewing = latest?.id === viewing.id;
    const stateValid =
      viewing.status === 'NEW' &&
      isLatestViewing &&
      lead.status === (dto.event === 'reschedule_requested' ? 'NEW' : 'CONFIRMED');

    if (!stateValid) {
      return {
        action: 'SKIP' as const,
        actionId: existingAction?.id ?? null,
        actionKey,
        reason: !isLatestViewing
          ? 'Buổi xem này không còn là buổi xem hiện hành'
          : 'Lịch đã huỷ hoặc đã được xử lý ở trạng thái khác',
      };
    }

    // Lịch còn hiệu lực nhưng không gửi thư được: luồng báo người phụ trách gọi khách
    const cannotMail =
      viewing.viewingTime.getTime() <= Date.now()
        ? 'Đã tới giờ hẹn'
        : propertyClosedReason(property?.status ?? null) ?? (lead.email?.trim() ? null : 'Khách không có địa chỉ email');
    // Đã có kết quả gửi trước đó thì để begin() bên dưới trả lời, không báo sale thêm lần nữa
    if (cannotMail && (!existingAction || existingAction.status === 'FAILED_BEFORE_SEND')) {
      return { action: 'TELL_STAFF' as const, actionId: null, actionKey, reason: cannotMail };
    }

    const deliverySvc = this.deliveryActions ?? new DeliveryActionsService(this.viewingRepository.manager.connection);
    const began = await deliverySvc.begin({
      actionKey,
      workflow: 'L1B',
      actionType: dto.event.toUpperCase(),
      entityType: 'VIEWING',
      entityId: viewing.id,
      leadId: lead.id,
      executionId: dto.executionId,
      channel: 'EMAIL',
      recipientMasked: maskEmailAddress(lead.email) ?? undefined,
      metadata: { event: dto.event, viewingTime: viewingTimeIso, by: dto.by ?? null },
    });

    if (began.needsFinalize) {
      return {
        action: 'FINALIZE_ONLY' as const,
        actionId: began.actionId,
        actionKey,
        receipt: began.receipt,
        viewingId: viewing.id,
        viewingTime: viewingTimeIso,
        leadId: lead.id,
        leadName: lead.name,
        email: lead.email,
        propertyName: property?.name ?? null,
        propertyAddress: property?.address ?? null,
        manageToken: viewing.manageToken,
      };
    }

    if (!began.proceed) {
      return {
        action: began.state === 'REVIEW' ? ('REVIEW' as const) : ('SKIP' as const),
        actionId: began.actionId,
        actionKey,
        reason: began.reason ?? began.state,
      };
    }

    return {
      action: 'SEND' as const,
      actionId: began.actionId,
      actionKey,
      viewingId: viewing.id,
      viewingTime: viewingTimeIso,
      leadId: lead.id,
      leadName: lead.name,
      email: lead.email,
      phone: lead.phone,
      propertyName: property?.name ?? null,
      propertyAddress: property?.address ?? null,
      manageToken: viewing.manageToken,
    };
  }

  // Thư không gửi được (hoặc không có email): ghi kết quả gửi, ghi lịch sử khách và trả nội dung báo người phụ trách
  // cho luồng 1b chuyển sang sub-workflow thong-bao-nhan-vien. Gọi lại nhiều lần không ghi thêm.
  async l1bFail(viewingId: number, dto: L1bFailDto) {
    const viewing = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    const lead = await this.leadsService.findOne(viewing.leadId);
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    // Không có actionId là chưa hề gửi
    const phase = dto.actionId ? mailFailurePhase(dto.error) : 'BEFORE_SEND';
    await this.viewingRepository.manager.transaction(async (em) => {
      if (dto.actionId) {
        const svc = this.deliveryActions ?? new DeliveryActionsService(em.connection);
        await svc.markFailed(dto.actionId, { phase, reason: dto.error, executionId: dto.executionId }, em);
      }
      if (dto.event !== 'reschedule_requested') {
        await recordVisitMailFailure(em, { leadId: lead.id, viewingId, viewingTime: viewing.viewingTime, reason: dto.error });
      }
    });
    const what = { approved: 'thư chốt lịch', rescheduled: 'thư báo giờ mới', reschedule_requested: 'thư xin hẹn lại giờ' }[dto.event];
    const say = { approved: 'xác nhận lịch xem', rescheduled: 'báo giờ xem mới', reschedule_requested: 'hẹn giờ xem khác' }[dto.event];
    const [title, message] =
      phase === 'BEFORE_SEND'
        ? ['Chưa gửi được thư, hãy gọi khách', `Khách chưa nhận được ${what}. Hãy gọi khách để ${say}.`]
        : ['Chưa chắc thư đã tới, hãy gọi khách', `Hệ thống mất kết nối khi đang gửi ${what} nên chưa rõ khách đã nhận chưa. Hãy gọi khách để ${say}.`];
    return {
      assigneeId: lead.assignedUserId ?? 0,
      ...this.staffMessage(lead, viewing, property, title, message, `Lý do: ${dto.error}`),
    };
  }

  // SMTP đã nhận thư: ghi biên nhận và sự kiện VIEWING_CONFIRMATION_SENT mà luồng 2 dựa vào
  async l1bFinalize(viewingId: number, dto: L1bFinalizeDto) {
    const expectedTime = new Date(dto.viewingTime);
    if (Number.isNaN(expectedTime.getTime())) {
      throw new BadRequestException('viewingTime không hợp lệ');
    }
    const viewingTimeIso = expectedTime.toISOString();
    const initial = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!initial) throw new NotFoundException(`Viewing with id ${viewingId} not found`);

    return this.viewingRepository.manager.transaction(async (em) => {
      const lead = await em.getRepository(Lead).findOne({
        where: { id: initial.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead) throw new NotFoundException(`Lead with id ${initial.leadId} not found`);
      const viewing = await em.getRepository(Viewing).findOneOrFail({
        where: { id: viewingId },
        lock: { mode: 'pessimistic_write' },
      });

      const actionRepo = em.getRepository(DeliveryAction);
      const action = await actionRepo.findOne({
        where: dto.actionId ? { id: dto.actionId } : { actionKey: await this.l1bActionKey(em, dto.event, viewing) },
        lock: { mode: 'pessimistic_write' },
      });

      if (action) {
        if (dto.receipt) action.receipt = dto.receipt;
        if (action.status === 'STARTED') action.status = 'DELIVERED';
      }

      // Kiểm tra phiên bản lịch: nếu lịch đã đổi giờ hoặc bị huỷ trong lúc gửi, đưa kết quả cũ vào REVIEW để đối soát, không đè lịch mới.
      if (viewing.status !== 'NEW' || viewing.viewingTime.getTime() !== expectedTime.getTime()) {
        if (action) {
          action.status = 'REVIEW';
          action.reason = 'Buổi xem đã đổi giờ hoặc bị huỷ trong lúc gửi thư L1b; cần đối soát kết quả cũ';
          await actionRepo.save(action);
        }
        return {
          ok: false,
          status: 'REVIEW' as const,
          reason: 'Buổi xem đã đổi giờ hoặc bị huỷ trong lúc gửi thư L1b',
        };
      }

      const eventRepo = em.getRepository(LeadEvent);
      const by = dto.by?.trim() || 'nhân viên';
      let confirmationSentEvent = false;

      if (dto.event === 'approved' || dto.event === 'rescheduled') {
        const confirmNote = buildViewingConfirmationNote(viewing.id, expectedTime);
        const hasConfirmSent = await eventRepo.existsBy({
          leadId: lead.id,
          type: 'VIEWING_CONFIRMATION_SENT',
          note: confirmNote,
          // Đổi giờ rồi đổi lại: sự kiện của lần gửi trước trùng ghi chú nhưng không phải thư này
          ...(action ? { createdAt: MoreThanOrEqual(action.attemptedAt) } : {}),
        });
        if (!hasConfirmSent) {
          await eventRepo.save({
            leadId: lead.id,
            type: 'VIEWING_CONFIRMATION_SENT',
            note: confirmNote,
          });
          confirmationSentEvent = true;
        }
      }

      if (dto.event === 'reschedule_requested') {
        const reqNote = `Nhân viên ${by} yêu cầu đổi giờ (viewing=${viewing.id};time=${viewingTimeIso})`;
        const hasReq = await eventRepo.existsBy({
          leadId: lead.id,
          type: 'RESCHEDULE_REQUESTED',
          note: reqNote,
        });
        if (!hasReq) {
          await eventRepo.save({ leadId: lead.id, type: 'RESCHEDULE_REQUESTED', note: reqNote });
        }
      }

      if (action) {
        action.status = 'COMPLETED';
        action.reason = null;
        action.metadata = { ...action.metadata, confirmationSentEvent };
        await actionRepo.save(action);
      }

      return {
        ok: true,
        status: 'COMPLETED' as const,
        confirmationSentEvent,
      };
    });
  }
}
