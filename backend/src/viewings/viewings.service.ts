import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { Viewing } from './entities/viewing.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { CreateViewingDto } from './dto/create-viewing.dto';
import { AttendanceDto, L1bFinalizeDto, L1bPrepareDto, ResolveRescheduleTaskDto, UpdateViewingDto } from './dto/update-viewing.dto';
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
  assertViewingStarted,
  bookableSlots,
  earliestBookableSlot,
  latestBookableTime,
  parseViewingTime,
  vnDateKey,
  vnTimeKey,
} from './viewing-time';
import {
  assertNoBookingConflict,
  assertSaleFree,
  assertSaleFreeForApproval,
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
import { signStaffLink, staffLinkRefusal, staffLinkUrl, verifyStaffLink } from './staff-link';

const fmt = (d: Date) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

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
  async update(id: number, dto: UpdateViewingDto, user: AuthUser): Promise<Viewing> {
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
  ): Promise<Viewing> {
    const { date } = parseViewingTime(rawTime);
    // Nhân viên: giờ ở tương lai và trong giờ xem
    assertStaffTime(date);
    let oldTime = viewing.viewingTime;

    const saved = await this.viewingRepository.manager.transaction(async (em) => {
      await lockProperty(em, viewing.propertyId);
      const currentLead = await em.getRepository(Lead).findOne({ where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
      const currentViewing = await em.getRepository(Viewing).findOne({ where: { id: viewing.id }, lock: { mode: 'pessimistic_write' } });
      if (!currentLead || !['NEW', 'CONFIRMED'].includes(currentLead.status) || !currentViewing || currentViewing.status !== 'NEW') {
        throw new BadRequestException('Khách hoặc lịch đã được xử lý, hãy tải lại trước khi đổi giờ.');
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
      oldTime = currentViewing.viewingTime;
      lead.status = currentLead.status;
      currentViewing.viewingTime = date;
      const updated = await em.save(currentViewing);
      await this.closeOpenRescheduleTasks(em, currentViewing.id, 'RESOLVED', user.name, 'Đã đổi sang giờ xem mới');
      return updated;
    });

    if (noShowNote) {
      await this.leadsService.addEvent(lead.id, { type: 'VIEWING_NO_SHOW', note: noShowNote });
    }
    await this.leadsService.addEvent(lead.id, {
      type: 'VIEWING_RESCHEDULED',
      note: `${fmt(oldTime)} -> ${fmt(date)} (bởi ${user.name})`,
    });
    await this.leadsService.recordFirstResponse(lead.id, user);

    if (lead.status === 'CONFIRMED') {
      try {
        await this.n8nService.callWebhook('viewing-admin-action', {
          event: 'rescheduled',
          leadId: lead.id,
          by: user.name,
        });
      } catch {
        this.logger.warn(`Đã đổi giờ cho lead ${lead.id} nhưng chưa báo được khách (n8n lỗi)`);
      }
    }
    return saved;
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
    assertViewingStarted(viewing.viewingTime);
    const by = `(bởi ${user.name})`;

    if (dto.next === 'RESCHEDULE') {
      await this.reschedule(
        viewing,
        lead,
        dto.viewingTime as string,
        user,
        `Khách không đến buổi xem ${fmt(viewing.viewingTime)}, hẹn lại ${dto.note ? dto.note + ' ' : ''}${by}`,
      );
      return this.leadsService.findOne(lead.id);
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
      assertViewingStarted(visit.viewingTime);
      await views.update(visit.id, { status: 'NO_SHOW', noShowAt: new Date() });
      await this.closeOpenRescheduleTasks(em, visit.id, 'CANCELLED', user.name, 'Khách không đến buổi xem');
      current.status = await views.existsBy({ leadId: lead.id, status: 'ATTENDED' }) ? 'VIEWED' : 'CONSULTING';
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
    return {
      leadName: lead.name,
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

  async customerCancel(token: string): Promise<{ ok: true }> {
    const { viewing, lead } = await this.findByManageToken(token);
    this.assertCustomerCanChange(viewing, lead);
    await this.viewingRepository.update(viewing.id, { status: 'CANCELLED' });
    await this.closeOpenRescheduleTasks(this.viewingRepository.manager, viewing.id, 'CANCELLED', 'Khách hàng', 'Khách tự huỷ lịch');
    // Bỏ link duyệt đang chờ để web admin không duyệt nhầm lịch đã huỷ
    await this.leadRepository.update(lead.id, { approvalUrl: null });
    await this.leadsService.addEvent(lead.id, {
      type: 'VIEWING_CANCELLED',
      note: `Khách tự huỷ lịch xem ${fmt(viewing.viewingTime)} qua link trong email`,
    });
    await this.leadsService.restoreBaseStatus(lead.id, 'Khách tự huỷ lịch');
    return { ok: true };
  }

  async customerRescheduleRequest(token: string, note?: string) {
    const { viewing: initialViewing } = await this.findByManageToken(token);
    return this.viewingRepository.manager.transaction(async (em) => {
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
        const manager = await em.getRepository(User).findOne({ where: { role: 'MANAGER' }, order: { id: 'ASC' } });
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
      return {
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
    });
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

  async resolveRescheduleTask(viewingId: number, dto: ResolveRescheduleTaskDto, user: AuthUser) {
    return this.viewingRepository.manager.transaction(async (em) => {
      const viewing = await em.getRepository(Viewing).findOne({
        where: { id: viewingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
      const lead = await em.getRepository(Lead).findOne({
        where: { id: viewing.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead) throw new NotFoundException(`Lead with id ${viewing.leadId} not found`);
      const taskRepo = em.getRepository(ViewingRescheduleTask);
      const task = await taskRepo.findOne({
        where: { viewingId, status: 'OPEN' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) throw new NotFoundException('Buổi xem này không có yêu cầu đổi giờ đang mở');
      if (user.role !== 'MANAGER' && lead.assignedUserId !== user.id) {
        throw new ForbiddenException('Chỉ người phụ trách hoặc quản lý được đóng yêu cầu đổi giờ');
      }
      const now = new Date();
      task.status = 'RESOLVED';
      task.resolvedAt = now;
      task.resolvedBy = user.name;
      task.resolutionNote = dto.note?.trim() || 'Đã xử lý yêu cầu đổi giờ';
      await taskRepo.save(task);
      if (!lead.firstResponseAt && (user.role === 'MANAGER' || lead.assignedUserId === user.id)) {
        lead.firstResponseAt = now;
        await em.getRepository(Lead).save(lead);
      }
      await em.getRepository(LeadEvent).save({
        leadId: lead.id,
        type: 'RESCHEDULE_TASK_RESOLVED',
        actorUserId: user.id,
        note: `Buổi xem #${viewing.id}: ${task.resolutionNote} (bởi ${user.name})`,
      });
      return task;
    });
  }

  // ---- Link Duyệt / Đổi giờ cho nhân viên (FE-35) ----

  // n8n (luồng 1) xin hai link cho buổi xem vừa đặt để gắn vào thông báo
  async issueStaffLinks(viewingId: number) {
    const viewing = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    return {
      approveUrl: staffLinkUrl(signStaffLink({ viewingId, action: 'approve' })),
      rescheduleUrl: staffLinkUrl(signStaffLink({ viewingId, action: 'reschedule' })),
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
    const refusal = staffLinkRefusal({
      action: parsed.action,
      leadStatus: lead.status,
      automationStatus: lead.automationStatus,
      viewingStatus: viewing.status,
      viewingTime: viewing.viewingTime,
      isOpenViewing: latest?.id === viewing.id,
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

  async confirmStaffLink(token: string): Promise<{ ok: true; action: string; already?: true }> {
    const { parsed, viewing, lead, refusal } = await this.loadStaffLink(token);
    if (refusal) throw new BadRequestException(refusal);

    if (parsed.action === 'reschedule') {
      // Bấm lại nhiều lần trong 10 phút chỉ gửi một thư cho khách
      const recent: unknown[] = await this.leadRepository.query(
        `SELECT 1 FROM lead_events WHERE lead_id = $1 AND type = 'RESCHEDULE_REQUESTED'
            AND created_at > now() - interval '10 minutes' LIMIT 1`,
        [lead.id],
      );
      if (recent.length > 0) return { ok: true, action: parsed.action, already: true };
    } else {
      // FE-53: chặn trước khi gọi n8n nếu sale phụ trách đang bận ở căn khác
      await assertSaleFreeForApproval(this.viewingRepository.manager, lead.id);
    }

    try {
      await this.n8nService.callWebhook('viewing-admin-action', {
        event: parsed.action === 'approve' ? 'approved' : 'reschedule_requested',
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
    return { ok: true, action: parsed.action };
  }

  // ---- Phục hồi và bù trạng thái L1b theo buổi xem & giờ hẹn (harden-core-n8n-workflows 3.2) ----

  async l1bPrepare(viewingId: number, dto: L1bPrepareDto) {
    const viewing = await this.viewingRepository.findOne({ where: { id: viewingId } });
    if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
    const lead = await this.leadRepository.findOne({ where: { id: viewing.leadId } });
    if (!lead) throw new NotFoundException(`Lead with id ${viewing.leadId} not found`);
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    const latest = await this.viewingRepository.findOne({ where: { leadId: lead.id }, order: { id: 'DESC' } });
    const viewingTimeIso = viewing.viewingTime.toISOString();
    const actionKey = `L1B_${dto.event.toUpperCase()}:${viewing.id}:${viewingTimeIso}`;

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
      ((dto.event === 'approved' && lead.status === 'NEW') ||
        (dto.event === 'rescheduled' && lead.status === 'CONFIRMED') ||
        (dto.event === 'reschedule_requested' && lead.status === 'NEW'));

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

    if (!lead.email?.trim()) {
      return {
        action: 'SKIP' as const,
        actionId: existingAction?.id ?? null,
        actionKey,
        reason: 'Khách không có địa chỉ email',
      };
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

  async l1bFinalize(viewingId: number, dto: L1bFinalizeDto) {
    const expectedTime = new Date(dto.viewingTime);
    if (Number.isNaN(expectedTime.getTime())) {
      throw new BadRequestException('viewingTime không hợp lệ');
    }
    const viewingTimeIso = expectedTime.toISOString();
    const actionKey = `L1B_${dto.event.toUpperCase()}:${viewingId}:${viewingTimeIso}`;

    return this.viewingRepository.manager.transaction(async (em) => {
      const viewing = await em.getRepository(Viewing).findOne({
        where: { id: viewingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!viewing) throw new NotFoundException(`Viewing with id ${viewingId} not found`);
      const lead = await em.getRepository(Lead).findOne({
        where: { id: viewing.leadId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lead) throw new NotFoundException(`Lead with id ${viewing.leadId} not found`);

      const actionRepo = em.getRepository(DeliveryAction);
      let action = dto.actionId
        ? await actionRepo.findOne({ where: { id: dto.actionId }, lock: { mode: 'pessimistic_write' } })
        : await actionRepo.findOne({ where: { actionKey }, lock: { mode: 'pessimistic_write' } });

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
      let confirmed = false;
      let approvedEvent = false;
      let confirmationSentEvent = false;

      if (dto.event === 'approved') {
        if (lead.status === 'NEW') {
          const now = new Date();
          lead.status = 'CONFIRMED';
          lead.approvalUrl = null;
          if (!lead.firstResponseAt) lead.firstResponseAt = now;
          await em.getRepository(Lead).save(lead);
          await eventRepo.save({
            leadId: lead.id,
            type: 'STATUS_CHANGED',
            note: `NEW -> CONFIRMED: Nhân viên ${by} duyệt lịch xem #${viewing.id}`,
          });
          confirmed = true;
        }
        const approvedNote = `Nhân viên ${by} duyệt lịch xem (viewing=${viewing.id};time=${viewingTimeIso})`;
        const hasApproved = await eventRepo
          .createQueryBuilder('e')
          .where('e.lead_id = :leadId AND e.type = :type AND e.note LIKE :pat', {
            leadId: lead.id,
            type: 'APPROVED',
            pat: `%viewing=${viewing.id};time=${viewingTimeIso}%`,
          })
          .getExists();
        if (!hasApproved) {
          await eventRepo.save({ leadId: lead.id, type: 'APPROVED', note: approvedNote });
          approvedEvent = true;
        }
      }

      if (dto.event === 'approved' || dto.event === 'rescheduled') {
        const confirmNote = buildViewingConfirmationNote(viewing.id, expectedTime);
        const hasConfirmSent = await eventRepo.existsBy({
          leadId: lead.id,
          type: 'VIEWING_CONFIRMATION_SENT',
          note: confirmNote,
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
        action.metadata = {
          ...action.metadata,
          confirmed,
          approvedEvent,
          confirmationSentEvent,
        };
        await actionRepo.save(action);
      }

      return {
        ok: true,
        status: 'COMPLETED' as const,
        backfilled: { confirmed, approvedEvent, confirmationSentEvent },
      };
    });
  }
}
