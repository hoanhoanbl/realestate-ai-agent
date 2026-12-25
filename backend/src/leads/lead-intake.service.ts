import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { Lead } from './entities/lead.entity';
import { LeadEvent } from './entities/lead-event.entity';
import { User } from '../users/entities/user.entity';
import { Property } from '../properties/entities/property.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { closeFeedbackWork } from '../feedback/feedback-work.lifecycle';
import { formatVn } from '../viewings/viewing-time';
import { assertNotMidVisit, assertSaleFree, findSaleConflict, lockSale } from '../viewings/booking-rules';
import { canAccessLead } from './lead-access';
import type { AuthUser } from '../auth/auth.types';
import { AssignLeadDto, CreateLeadDto } from './dto/create-lead.dto';
import {
  ASSIGNMENT_LOCK_SQL,
  NORMALIZED_PHONE_SQL,
  normalizePhone,
  responseDeadline,
} from './intake-rules';
import { CARE_EMAIL_CONSENT_VERSION } from './lead.constants';

export interface IntakeResult {
  lead: Lead;
  created: boolean;
  reopened: boolean;
}
export interface IntakeOptions {
  actor?: AuthUser;
  status?: 'NEW' | 'CONSULTING';
  // Đặt buổi xem (POST /viewings): gắn buổi xem vào lead cũ nếu khách chưa có buổi nào đang mở.
  booking?: boolean;
  // FE-53: giờ và căn khách chọn; chia sale lần lượt bỏ qua sale đang bận lúc đó (sale bị bỏ qua giữ lượt).
  slot?: IntakeSlot;
  // Quyền nhận email chăm sóc L9 do chính khách chọn trên form đặt lịch (mặc định false; nhân viên/bot không được cấp).
  careEmailConsent?: boolean;
  careEmailConsentSource?: string;
}
export interface IntakeSlot {
  time: Date;
  propertyId: number;
}

@Injectable()
export class LeadIntakeService {
  constructor(
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
  ) {}

  private phoneQuery(em: EntityManager, phone: string) {
    return em
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where(`${NORMALIZED_PHONE_SQL} = :phone`, { phone })
      .orderBy('l.id', 'ASC');
  }

  // Sale tra trúng khách của người khác: chỉ biết số đã có và ai phụ trách, không thấy tên hay tiến độ
  async lookup(phone: string, actor: AuthUser) {
    const lead = await this.phoneQuery(
      this.leads.manager,
      normalizePhone(phone),
    ).getOne();
    if (!lead) return null;
    const owner = lead.assignedUserId
      ? await this.leads.manager.findOneBy(User, { id: lead.assignedUserId })
      : null;
    const canOpen = canAccessLead(lead, actor);
    return {
      id: lead.id,
      canOpen,
      name: canOpen ? lead.name : null,
      status: canOpen ? lead.status : null,
      assignedUserId: lead.assignedUserId,
      assignedUserName: owner?.name ?? null,
    };
  }

  create(dto: CreateLeadDto, actor?: AuthUser): Promise<IntakeResult> {
    return this.leads.manager.transaction((em) =>
      this.receive(em, dto, { actor }),
    );
  }

  // Dùng cùng transaction với nơi tạo buổi xem: không lưu lead mồ côi nếu đặt lịch thất bại.
  async receive(
    em: EntityManager,
    dto: CreateLeadDto,
    options: IntakeOptions = {},
  ): Promise<IntakeResult> {
    const phone = normalizePhone(dto.phone);
    await em.query(ASSIGNMENT_LOCK_SQL);
    const repo = em.getRepository(Lead);
    const existing = await this.phoneQuery(em, phone)
      .setLock('pessimistic_write')
      .getOne();
    // Mỗi khách chỉ có tối đa một buổi xem đang mở (FE-34): luồng 1, 1b, 2 và nút Duyệt đều tính theo lead
    // và lấy buổi xem mới nhất, nên chưa xử lý được nhiều buổi mở cùng lúc.
    if (existing && options.booking) {
      if (existing.status === 'DEPOSIT' || existing.status === 'SIGNED') {
        throw new ConflictException(
          'Bạn đang làm hợp đồng đặt cọc với chúng tôi. Vui lòng liên hệ nhân viên để đặt thêm lịch xem.',
        );
      }
      const open = await em.getRepository(Viewing).findOne({
        where: { leadId: existing.id, status: 'NEW' },
        order: { id: 'DESC' },
      });
      if (open) {
        throw new ConflictException(
          `Bạn đang có lịch xem lúc ${formatVn(open.viewingTime)}. Nếu cần đổi giờ, hãy dùng link trong email xác nhận hoặc liên hệ nhân viên.`,
        );
      }
    }
    if (existing && options.actor) {
      // Nhập tay không sửa/mở lại khách cũ; giao diện mời người dùng mở lead hiện có.
      const owner = existing.assignedUserId
        ? await em.findOneBy(User, { id: existing.assignedUserId })
        : null;
      throw new ConflictException({
        message: `Số này đã có: lead #${existing.id}${canAccessLead(existing, options.actor) ? ` ${existing.name}` : ''}, đang do ${owner?.name ?? 'chưa có nhân viên'} phụ trách`,
        leadId: existing.id,
        assignedUserId: existing.assignedUserId,
      });
    }
    if (existing) {
      const reopened = existing.status === 'LOST';
      existing.phoneNormalized = phone;
      // Không lấy dữ liệu mới đè tên, email, nguồn, consent hay điểm của khách cũ.
      if (reopened || !existing.assignedUserId) {
        const previous = existing.assignedUserId;
        const owner = previous
          ? await em.findOneBy(User, { id: previous })
          : null;
        if (!owner || !owner.acceptingLeads) {
          const assigned = await this.chooseOwner(em, undefined, options.slot);
          this.setOwner(existing, assigned.id);
          await this.event(
            em,
            existing.id,
            previous ? 'LEAD_REASSIGNED' : 'LEAD_ASSIGNED',
            `${previous ?? 'chưa có'} -> ${assigned.id} (${assigned.name})`,
          );
        } else if (reopened) {
          this.setOwner(existing, owner.id);
        }
      }
      if (reopened) {
        await closeFeedbackWork(em, existing.id, 'Kết thúc việc cũ trước khi mở lại khách');
        existing.status = 'CONSULTING';
        existing.lostReason = null;
        existing.approvalUrl = null;
        await this.event(
          em,
          existing.id,
          'LEAD_REOPENED',
          'Khách cũ liên hệ lại, mở về Đang tư vấn',
        );
      }
      if (options.booking) {
        const before = existing.status;
        existing.status = 'NEW';
        existing.email ??= dto.email?.trim().toLowerCase() || null;
        existing.budget ??= dto.budget ?? null;
        existing.needs ??= dto.needs?.trim() || null;
        existing.interestedPropertyIds = [
          ...new Set([
            ...(existing.interestedPropertyIds ?? []),
            ...(dto.interestedPropertyIds ?? []),
          ]),
        ];
        existing.eventId = randomUUID();
        existing.approvalUrl = null;
        existing.automationStatus = 'PENDING';
        existing.automationError = null;
        await this.event(
          em,
          existing.id,
          'STATUS_CHANGED',
          `${before} -> NEW: Đặt buổi xem mới`,
        );
        if (options.careEmailConsent === true && existing.email) {
          const submittedEmail = dto.email?.trim().toLowerCase() || existing.email;
          if (submittedEmail === existing.email.trim().toLowerCase()) {
            const now = new Date();
            existing.careEmailConsent = true;
            existing.careEmailConsentEmail = existing.email.trim().toLowerCase();
            existing.careEmailConsentAt = now;
            existing.careEmailConsentSource = options.careEmailConsentSource ?? 'booking_form';
            existing.careEmailConsentVersion = CARE_EMAIL_CONSENT_VERSION;
            existing.careEmailRevokedAt = null;
            await this.event(
              em,
              existing.id,
              'CARE_EMAIL_CONSENT_GRANTED',
              `Nguồn: ${existing.careEmailConsentSource}, phiên bản ${CARE_EMAIL_CONSENT_VERSION}`,
            );
          }
        }
      }
      if (dto.note?.trim())
        await this.noteInTransaction(em, existing, dto.note);
      return { lead: await repo.save(existing), created: false, reopened };
    }

    const propertyIds = dto.interestedPropertyIds ?? [];
    if (
      propertyIds.length &&
      (await em.getRepository(Property).countBy({ id: In(propertyIds) })) !==
        propertyIds.length
    ) {
      throw new BadRequestException('Có căn quan tâm không tồn tại');
    }
    const owner = await this.chooseOwner(
      em,
      options.actor ? (dto.assignedUserId ?? options.actor.id) : undefined,
      options.slot,
    );
    const normalizedEmail = dto.email?.trim().toLowerCase() || null;
    const grantCareEmail = !options.actor && options.booking === true && options.careEmailConsent === true && !!normalizedEmail;
    const consentTime = grantCareEmail ? new Date() : null;
    const consentSource = grantCareEmail ? (options.careEmailConsentSource ?? 'booking_form') : null;
    const lead = repo.create({
      name: dto.name.trim(),
      phone,
      phoneNormalized: phone,
      email: normalizedEmail,
      budget: dto.budget ?? null,
      needs: dto.needs?.trim() || null,
      source: dto.source.trim().toLowerCase(),
      consentMarketing: false,
      careEmailConsent: grantCareEmail,
      careEmailConsentEmail: grantCareEmail ? normalizedEmail : null,
      careEmailConsentAt: consentTime,
      careEmailConsentSource: consentSource,
      careEmailConsentVersion: grantCareEmail ? CARE_EMAIL_CONSENT_VERSION : null,
      careEmailRevokedAt: null,
      interestedPropertyIds: propertyIds,
      status: options.status ?? 'CONSULTING',
      automationStatus: 'PENDING',
      eventId: randomUUID(),
    });
    this.setOwner(lead, owner.id);
    const saved = await repo.save(lead);
    if (grantCareEmail) {
      await this.event(
        em,
        saved.id,
        'CARE_EMAIL_CONSENT_GRANTED',
        `Nguồn: ${consentSource}, phiên bản ${CARE_EMAIL_CONSENT_VERSION}`,
      );
    }
    await this.event(
      em,
      saved.id,
      'LEAD_CREATED',
      `Nguồn: ${saved.source}`,
      options.actor?.id,
    );
    await this.event(
      em,
      saved.id,
      'LEAD_ASSIGNED',
      `${owner.id} (${owner.name})`,
      options.actor?.id,
    );
    if (dto.note?.trim())
      await this.noteInTransaction(em, saved, dto.note, options.actor);
    return { lead: saved, created: true, reopened: false };
  }

  // Người được chia lâu nhất nhận lượt tiếp; nhập tay cũng cập nhật lượt. Khoá chung bảo vệ nhiều request đồng thời.
  // Có `slot` (khách đặt buổi xem): bỏ qua sale đang bận ở căn khác trong 90 phút; ai cũng bận thì chia như cũ (FE-53).
  private async chooseOwner(
    em: EntityManager,
    requestedId?: number,
    slot?: IntakeSlot,
  ): Promise<User> {
    const users = em.getRepository(User);
    let owner: User | null;
    if (requestedId !== undefined) {
      owner = await users.findOneBy({ id: requestedId });
      if (!owner || !owner.active || (owner.role !== 'MANAGER' && !owner.acceptingLeads)) {
        throw new BadRequestException(
          'Người phụ trách không tồn tại hoặc đang ngừng nhận khách',
        );
      }
    } else {
      const queue = users
        .createQueryBuilder('u')
        .where('u.role = :role AND u.acceptingLeads = true AND u.active = true', { role: 'SALE' })
        .orderBy('u.lastAssignedAt', 'ASC', 'NULLS FIRST')
        .addOrderBy('u.id', 'ASC');
      if (slot) {
        const candidates = await queue.getMany();
        owner = null;
        for (const candidate of candidates) {
          // Khoá từng ứng viên rồi mới kiểm: khoá chia sale (1002) không chặn lượt đổi giờ đang chạy song song
          await lockSale(em, candidate.id);
          if (!(await findSaleConflict(em, candidate.id, slot.time, { propertyId: slot.propertyId }))) {
            owner = candidate;
            break;
          }
        }
        owner ??= candidates[0] ?? null;
      } else {
        owner = await queue.getOne();
      }
      owner ??= await users.findOne({
        where: { role: 'MANAGER', active: true },
        order: { id: 'ASC' },
      });
      if (!owner)
        throw new ServiceUnavailableException(
          'Chưa có sale nhận khách hoặc tài khoản quản lý; hãy cấu hình nhân sự trước',
        );
    }
    // Dùng thời gian sau khi lấy khoá, không dùng transaction_timestamp() có thể cũ hơn lượt trước.
    await users.update(owner.id, { lastAssignedAt: () => 'clock_timestamp()' });
    return owner;
  }

  private setOwner(lead: Lead, id: number) {
    const now = new Date();
    lead.assignedUserId = id;
    lead.assignedAt = now;
    lead.responseDueAt = responseDeadline(now);
    lead.firstResponseAt = null;
  }

  async reassign(
    id: number,
    dto: AssignLeadDto,
    actor: AuthUser,
  ): Promise<Lead> {
    if (actor.role !== 'MANAGER')
      throw new ForbiddenException('Chỉ quản lý được chuyển người phụ trách');
    return this.leads.manager.transaction(async (em) => {
      await em.query(ASSIGNMENT_LOCK_SQL);
      const lead = await this.lockLead(em, id);
      if (lead.assignedUserId === dto.assignedUserId) return lead; // Không gia hạn bằng cách chọn lại cùng người.
      const previous = lead.assignedUserId;
      await assertNotMidVisit(em, lead.id, previous); // FE-53: không kéo lịch bận của sale đang dẫn buổi xem
      const owner = await this.chooseOwner(em, dto.assignedUserId);
      await this.assertNewOwnerFree(em, lead, owner.id);
      this.setOwner(lead, owner.id);
      await em.save(Lead, lead);
      await this.event(
        em,
        id,
        'LEAD_REASSIGNED',
        `${previous ?? 'chưa có'} -> ${owner.id} (${owner.name})${dto.note ? ': ' + dto.note : ''}`,
        actor.id,
      );
      return lead;
    });
  }

  // FE-53: sale mới không được bận với buổi xem đang mở nào của lead. Lỗi thì transaction rollback cả lượt chia.
  private async assertNewOwnerFree(em: EntityManager, lead: Lead, saleId: number) {
    if (!['NEW', 'CONFIRMED'].includes(lead.status)) return;
    const open = await em.getRepository(Viewing).find({
      where: { leadId: lead.id, status: 'NEW' },
      order: { viewingTime: 'ASC' },
    });
    if (!open.length) return;
    await lockSale(em, saleId);
    for (const v of open) {
      await assertSaleFree(
        em,
        saleId,
        v.viewingTime,
        { propertyId: v.propertyId, excludeViewingId: v.id },
        'reassign',
      );
    }
  }

  async addNote(id: number, note: string, actor: AuthUser): Promise<LeadEvent> {
    return this.leads.manager.transaction(async (em) => {
      const lead = await this.lockLead(em, id);
      if (actor.role !== 'MANAGER' && lead.assignedUserId !== actor.id) {
        throw new ForbiddenException(
          'Chỉ người phụ trách hoặc quản lý được ghi chú khách này',
        );
      }
      return this.noteInTransaction(em, lead, note, actor);
    });
  }

  private async noteInTransaction(
    em: EntityManager,
    lead: Lead,
    note: string,
    actor?: AuthUser,
  ) {
    if (!note.trim())
      throw new BadRequestException('Ghi chú không được để trống');
    const event = await this.event(
      em,
      lead.id,
      'NOTE_ADDED',
      note.trim(),
      actor?.id,
    );
    if (
      actor &&
      (actor.role === 'MANAGER' || actor.id === lead.assignedUserId) &&
      !lead.firstResponseAt
    ) {
      lead.firstResponseAt = new Date();
      await em
        .getRepository(Lead)
        .update(lead.id, { firstResponseAt: lead.firstResponseAt });
    }
    return event;
  }

  private async lockLead(em: EntityManager, id: number) {
    const lead = await em
      .getRepository(Lead)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!lead) throw new NotFoundException(`Lead with id ${id} not found`);
    return lead;
  }

  private event(
    em: EntityManager,
    leadId: number,
    type: string,
    note: string,
    actorUserId?: number,
  ) {
    return em
      .getRepository(LeadEvent)
      .save({ leadId, type, note, actorUserId: actorUserId ?? null });
  }
}
