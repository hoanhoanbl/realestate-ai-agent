import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Lead } from './entities/lead.entity';
import { LeadEvent } from './entities/lead-event.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Property } from '../properties/entities/property.entity';
import { N8nService } from '../n8n/n8n.service';
import type { AuthUser } from '../auth/auth.types';
import { assertViewingStarted } from '../viewings/viewing-time';
import { NORMALIZED_PHONE_SQL, phoneKey } from './intake-rules';
import { User } from '../users/entities/user.entity';
import { closeFeedbackWork } from '../feedback/feedback-work.lifecycle';
import { manualLostReason, planContactAttempt, planContactMark, sessionContactedAt } from './contact.rules';
import { confirmViewing } from '../viewings/confirm-viewing';
import { sendVisitMail, type VisitMail } from '../viewings/visit-mail';
import { visitState } from '../viewings/visit-state';
import { assertLeadAccess, ownerScope } from './lead-access';

// Khách đang DEPOSIT có hợp đồng còn hiệu lực và căn đang "Đang giữ cọc". Đóng lead lúc này thì hợp đồng
// vẫn còn và căn bị khoá. Quản lý phải từ chối hợp đồng trước: lead tự về VIEWED, căn tự về "Đang bán" (BF-06).
export function assertNotLosingDeposit(fromStatus: string, toStatus: string): void {
  if (fromStatus === 'DEPOSIT' && toStatus === 'LOST') {
    throw new BadRequestException(
      'Khách đang đặt cọc, chưa chuyển sang "Không mua" được. Quản lý từ chối hợp đồng trước, khách sẽ về "Đã xem nhà".',
    );
  }
}

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(LeadEvent)
    private readonly leadEventRepository: Repository<LeadEvent>,
    @InjectRepository(Viewing)
    private readonly viewingRepository: Repository<Viewing>,
    @InjectRepository(Property)
    private readonly propertyRepository: Repository<Property>,
    private readonly n8nService: N8nService,
  ) {}

  // Sale chỉ thấy khách mình phụ trách, quản lý thấy tất cả
  findAll(user: AuthUser, level?: string): Promise<Lead[]> {
    const scope = ownerScope(user);
    return this.leadRepository.find({
      where: { ...(level ? { level } : {}), ...(scope !== null ? { assignedUserId: scope } : {}) },
      order: { createdAt: 'DESC' },
    });
  }

  // Lấy khách và chặn người không phụ trách
  async findOneFor(id: number, user: AuthUser): Promise<Lead> {
    const lead = await this.findOne(id);
    assertLeadAccess(lead, user);
    return lead;
  }

  async findOne(id: number): Promise<Lead> {
    const lead = await this.leadRepository.findOne({
      where: { id },
    });

    if (!lead) {
      throw new NotFoundException(
        `Lead with id ${id} not found`,
      );
    }

    return lead;
  }

  // Cho GET /leads/:id: tra them viewing va property
  async findDetail(id: number, user: AuthUser) {
    const lead = await this.findOneFor(id, user);
    const viewing = await this.viewingRepository.findOne({
      where: { leadId: id },
      order: { id: 'DESC' },
    });
    const property = viewing
      ? await this.propertyRepository.findOne({
          where: { id: viewing.propertyId },
        })
      : null;
    // Chỉ liệt kê bản ghi cũ trùng điện thoại; FE-33 không tự gộp/xoá lịch sử.
    const otherBookings: {
      id: number;
      status: string;
      createdAt: Date;
      propertyName: string | null;
      viewingTime: Date | null;
    }[] = await this.leadRepository.query(
      `SELECT l.id, l.status, l.created_at AS "createdAt",
              p.name AS "propertyName", v.viewing_time AS "viewingTime"
         FROM leads l
         LEFT JOIN LATERAL (SELECT * FROM viewings WHERE lead_id = l.id ORDER BY id DESC LIMIT 1) v ON true
         LEFT JOIN properties p ON p.id = v.property_id
        WHERE ${NORMALIZED_PHONE_SQL} = $1 AND l.id <> $2
          AND ($3::int IS NULL OR l.assigned_user_id = $3)
        ORDER BY l.created_at DESC
        LIMIT 20`,
      [phoneKey(lead.phoneNormalized ?? lead.phone), lead.id, ownerScope(user)],
    );
    const owner = lead.assignedUserId ? await this.leadRepository.manager.findOne(User, { where: { id: lead.assignedUserId } }) : null;
    const assignedUser = owner ? { id: owner.id, name: owner.name, email: owner.email,
      role: owner.role, telegramChatId: owner.telegramChatId, acceptingLeads: owner.acceptingLeads } : null;
    // Lịch sử các buổi xem của khách, mới nhất trước (buổi đầu tiên là buổi hiện tại nếu còn mở)
    const viewings: {
      id: number;
      propertyId: number;
      propertyName: string | null;
      propertyPrice: string | null;
      propertyStatus: string | null;
      viewingTime: Date | null;
      status: string;
    }[] = await this.leadRepository.query(
      `SELECT v.id, v.property_id AS "propertyId", p.name AS "propertyName",
              p.price AS "propertyPrice", p.status AS "propertyStatus",
              v.viewing_time AS "viewingTime", v.status
         FROM viewings v LEFT JOIN properties p ON p.id = v.property_id
        WHERE v.lead_id = $1
        ORDER BY v.id DESC`,
      [id],
    );
    const visit = await visitState(this.leadRepository.manager, lead, viewing);
    return { ...lead, sessionContactedAt: await sessionContactedAt(this.leadRepository.manager, id),
      viewing, property, otherBookings, assignedUser, viewings, ...visit };
  }

  async updateAiResult(
    id: number,
    data: {
      score: number;
      level: string;
      reason?: string;
      aiReply?: string;
      emailSent?: boolean;
      staffNotified?: boolean;
      approvalUrl?: string;
    },
  ): Promise<Lead> {
    const { approvalUrl, ...scores } = data;
    // Ghi riêng cột AI; không save bản ghi cũ có thể đè trạng thái LOST vừa được L2 đóng.
    // Chấm được điểm nhưng thư cho khách không gửi được thì vẫn là FAILED (giữ automation_error luồng 1 vừa ghi).
    await this.leadRepository.update(id, { ...scores, automationStatus: data.emailSent === false ? 'FAILED' : 'COMPLETED' });
    if (approvalUrl !== undefined) await this.leadRepository.update({ id, status: 'NEW' }, { approvalUrl });
    return this.findOne(id);
  }

  async updateAutomationStatus(
    id: number,
    data: {
      status: string;
      error?: string;
    },
  ): Promise<Lead> {
    await this.leadRepository.update(id, {
      automationStatus: data.status,
      ...(data.error !== undefined ? { automationError: data.error } : {}),
    });
    return this.findOne(id);
  }

  async updateStatus(
    id: number,
    data: { status: string; note?: string; lostReason?: string },
  ): Promise<Lead> {
    const reason = data.status === 'LOST' ? manualLostReason(data.lostReason) : undefined;
    const result = await this.leadRepository.manager.transaction(async em => {
      // Cùng khóa với L2: callback duyệt cũ không mở lại lead vừa bị đóng EXPIRED.
      const repo = em.getRepository(Lead);
      const lead = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${id} not found`);
      const oldStatus = lead.status;
      if (oldStatus === data.status) return { saved: lead, changed: false };
      if (oldStatus === 'LOST') throw new BadRequestException('Khách đã đóng, không dùng lại thao tác duyệt cũ. Hãy tạo lịch mới.');
      assertNotLosingDeposit(oldStatus, data.status);
      if (data.status === 'CONFIRMED' && !(await em.getRepository(Viewing).findOne({ where: { leadId: id, status: 'NEW' } }))) {
        throw new BadRequestException('Khách chưa có lịch xem đang chờ, không chuyển sang "Đã chốt lịch" được');
      }
      lead.status = data.status;
      // Callback duyệt qua email/Telegram cũng là thao tác đầu tiên, không chỉ nút trên web.
      if (oldStatus === 'NEW' && data.status === 'CONFIRMED' && !lead.firstResponseAt) {
        lead.firstResponseAt = new Date();
      }
      if (data.status === 'LOST') {
        lead.lostReason = reason!;
        await em.getRepository(Viewing).update({ leadId: id, status: 'NEW' }, { status: 'CANCELLED' });
        if (em.connection?.hasMetadata?.(ViewingRescheduleTask)) {
          await em.getRepository(ViewingRescheduleTask).update(
            { leadId: id, status: 'OPEN' },
            { status: 'CANCELLED', resolvedAt: new Date(), resolvedBy: 'Hệ thống', resolutionNote: 'Khách đã đóng' },
          );
        }
      }
      const saved = await repo.save(lead);
      if (['LOST', 'SIGNED'].includes(data.status)) await closeFeedbackWork(em, id, 'Khách đã đóng hoặc đã ký');
      await em.getRepository(LeadEvent).save({ leadId: id, type: 'STATUS_CHANGED',
        note: `${oldStatus} -> ${data.status}${data.note ? `: ${data.note}` : ''}` });
      return { saved, changed: true };
    });
    return result.saved;
  }

  async addEvent(
    id: number,
    data: { type: string; note?: string },
  ): Promise<LeadEvent> {
    return this.leadRepository.manager.transaction(async em => {
      const repo = em.getRepository(Lead);
      const lead = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${id} not found`);
      const event = await em.getRepository(LeadEvent).save({
        leadId: id, type: data.type, note: data.note ?? null,
      });
      // Các sự kiện này chỉ phát sau thao tác nhân viên; không tính AI, nhắc lịch hay timeout.
      if (['APPROVED', 'RESCHEDULE_REQUESTED', 'VIEWING_RESCHEDULED'].includes(data.type) && !lead.firstResponseAt) {
        lead.firstResponseAt = event.createdAt;
        await repo.save(lead);
      }
      return event;
    });
  }

  async findEvents(id: number, user: AuthUser): Promise<LeadEvent[]> {
    await this.findOneFor(id, user);
    return this.leadEventRepository.find({
      where: { leadId: id },
      order: { createdAt: 'ASC' },
    });
  }

  // Nhân viên bấm Duyệt trên web admin. Lịch được chốt ngay ở đây, rồi luồng 1b gửi thư cho khách:
  // thư lỗi hay khách không có email thì lịch vẫn chốt, `mail` cho biết sale có phải gọi báo khách không.
  async approve(id: number, user: AuthUser): Promise<{ ok: true; mail: VisitMail }> {
    const { lead, viewing } = await confirmViewing(this.leadRepository.manager, { leadId: id, user });
    const mail = await sendVisitMail(this.leadRepository.manager, this.n8nService, {
      event: 'approved', leadId: id, email: lead.email, viewingId: viewing.id, viewingTime: viewing.viewingTime, by: user.name,
    });
    return { ok: true, mail };
  }

  markContacted(id: number, user: AuthUser): Promise<Lead & { sessionContactedAt: Date | null }> {
    return this.saveContact(id, user, { kind: 'mark' });
  }

  recordContactAttempt(id: number, result: unknown, user: AuthUser): Promise<Lead & { sessionContactedAt: Date | null }> {
    return this.saveContact(id, user, { kind: 'attempt', result });
  }

  private saveContact(
    id: number, user: AuthUser, action: { kind: 'mark' } | { kind: 'attempt'; result: unknown },
  ): Promise<Lead & { sessionContactedAt: Date | null }> {
    return this.leadRepository.manager.transaction(async em => {
      const repo = em.getRepository(Lead);
      const lead = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${id} not found`);
      const contactedAt = await sessionContactedAt(em, id);
      const now = new Date();
      const snapshot = { ...lead, sessionContactedAt: contactedAt };
      const plan = action.kind === 'mark' ? planContactMark(snapshot, user, now) : planContactAttempt(snapshot, user, action.result, now);
      if (Object.keys(plan.patch).length) {
        Object.assign(lead, plan.patch);
        await repo.save(lead);
      }
      // createdAt ghi theo đồng hồ của backend như assigned_at, để so được "liên hệ sau khi nhận khách"
      if (plan.event) await em.getRepository(LeadEvent).save({ leadId: id, ...plan.event, createdAt: now });
      return { ...lead, sessionContactedAt: plan.event?.type === 'CONTACTED' ? now : contactedAt };
    });
  }

  // Nhân viên tự đặt VIEWED hoặc đóng LOST bằng một lý do thủ công.
  async adminSetStatus(
    id: number,
    data: { status: string; note?: string; reason?: string },
    user: AuthUser,
  ): Promise<Lead> {
    if (data.status === 'VIEWED') {
      const lead = await this.findOneFor(id, user);
      const viewing = await this.viewingRepository.findOne({ where: { leadId: id }, order: { id: 'DESC' } });
      if (!viewing) throw new BadRequestException('Khách chưa có lịch xem');
      return this.markAttended(lead, viewing, user, data.note);
    }
    if (data.status !== 'LOST') throw new BadRequestException('Trạng thái thủ công không hợp lệ');
    const reason = manualLostReason(data.reason);
    const saved = await this.leadRepository.manager.transaction(async em => {
      const repo = em.getRepository(Lead);
      const lead = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${id} not found`);
      assertLeadAccess(lead, user);
      if (['SIGNED', 'LOST'].includes(lead.status)) throw new BadRequestException('Khách này đã ký hoặc đã mất, không đổi được');
      assertNotLosingDeposit(lead.status, 'LOST');
      const old = lead.status;
      lead.status = 'LOST'; lead.lostReason = reason;
      if (!lead.firstResponseAt && (user.role === 'MANAGER' || user.id === lead.assignedUserId)) lead.firstResponseAt = new Date();
      await em.getRepository(Viewing).update({ leadId: id, status: 'NEW' }, { status: 'CANCELLED' });
      if (em.connection?.hasMetadata?.(ViewingRescheduleTask)) {
        await em.getRepository(ViewingRescheduleTask).update(
          { leadId: id, status: 'OPEN' },
          { status: 'CANCELLED', resolvedAt: new Date(), resolvedBy: user.name, resolutionNote: 'Khách không mua' },
        );
      }
      await repo.save(lead);
      await closeFeedbackWork(em, id, 'Khách không mua');
      await em.getRepository(LeadEvent).save({ leadId: id, type: 'STATUS_CHANGED', actorUserId: user.id,
        note: `${old} -> LOST: ${reason}${data.note ? ` - ${data.note}` : ''} (bởi ${user.name})` });
      return lead;
    });
    return saved;
  }

  // Khách có đến xem: buổi xem ATTENDED, khách VIEWED. Dùng cho cả nút "Đã xem nhà" cũ và API ghi nhận buổi xem.
  async markAttended(lead: Lead, viewing: Viewing, user: AuthUser, note?: string): Promise<Lead> {
    const saved = await this.leadRepository.manager.transaction(async em => {
      const repo = em.getRepository(Lead);
      const current = await repo.findOne({ where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
      if (!current) throw new NotFoundException(`Lead with id ${lead.id} not found`);
      assertLeadAccess(current, user);
      const views = em.getRepository(Viewing);
      const currentViewing = await views.findOne({ where: { id: viewing.id, leadId: current.id }, lock: { mode: 'pessimistic_write' } });
      if (!currentViewing) throw new BadRequestException('Buổi xem không thuộc khách này');
      if (current.status !== 'CONFIRMED') throw new BadRequestException('Chỉ đánh dấu "đã xem" được khi khách đã chốt lịch (CONFIRMED)');
      if (currentViewing.status !== 'NEW') throw new BadRequestException('Buổi xem này đã được ghi nhận rồi');
      assertViewingStarted(currentViewing.viewingTime);
      const now = new Date();
      currentViewing.status = 'ATTENDED'; current.status = 'VIEWED';
      if (!(await sessionContactedAt(em, current.id))) {
        current.contactedAt ??= now;
        await em.getRepository(LeadEvent).save({ leadId: current.id, type: 'CONTACTED', actorUserId: user.id, createdAt: now,
          note: `Đã liên hệ được khi điểm danh có đến buổi xem #${viewing.id}` });
      }
      if (!current.firstResponseAt && (user.role === 'MANAGER' || user.id === current.assignedUserId)) current.firstResponseAt = now;
      await views.save(currentViewing);
      await repo.save(current);
      await em.getRepository(LeadEvent).save({ leadId: current.id, type: 'STATUS_CHANGED', actorUserId: user.id,
        note: `CONFIRMED -> VIEWED${note ? `: ${note}` : ''} (bởi ${user.name})` });
      return current;
    });
    return saved;
  }

  async recordFirstResponse(id: number, user: AuthUser): Promise<void> {
    await this.leadRepository.update({ id, firstResponseAt: IsNull(),
      ...(user.role === 'MANAGER' ? {} : { assignedUserId: user.id }) }, { firstResponseAt: new Date() });
  }

  // Điểm móc khi trạng thái hồ sơ đổi; hiện không gọi webhook nào.
  async notifyFollowupStatusChanged(_id: number): Promise<void> {
    return undefined;
  }
}
