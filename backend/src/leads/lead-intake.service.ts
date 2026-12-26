import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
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
import { assertLeadAccess, canAccessLead } from './lead-access';
import type { AuthUser } from '../auth/auth.types';
import { AssignLeadDto, CreateLeadDto } from './dto/create-lead.dto';
import { ReopenLeadDto, UpdateLeadDto } from './dto/update-lead.dto';
import { Contract } from '../contracts/entities/contract.entity';
import { N8nService } from '../n8n/n8n.service';
import { maskPii } from '../chat-logs/chat-logs.service';
import {
  ASSIGNMENT_LOCK_SQL,
  NORMALIZED_PHONE_SQL,
  normalizePhone,
  phoneKey,
  responseDeadline,
} from './intake-rules';
import { CARE_EMAIL_CONSENT_VERSION, maskEmailAddress, maskPhone } from './lead.constants';

// Đặt lịch là đường công khai, ai cũng gõ được số của người khác: không nói giờ hẹn hay tình trạng hợp đồng,
// và dùng đúng một câu cho mọi lý do.
export const PHONE_BUSY_MESSAGE =
  'Số điện thoại này đang có lịch hoặc hồ sơ đang xử lý; nhân viên sẽ liên hệ với anh/chị. Nếu đã đặt lịch, anh/chị có thể đổi hoặc huỷ bằng liên kết trong email đã nhận.';

// Hợp đồng đã in tên, email, số điện thoại của khách: không sửa các ô đó khi hợp đồng đang chờ duyệt, chờ ký hoặc đã ký
const CONTRACT_LOCKS_CUSTOMER = ['PENDING_APPROVAL', 'SENT', 'SIGNED'];

// Sale còn được giao khách: tài khoản không bị khoá và đang bật nhận khách
const canReceive = (user: User) => user.active && user.acceptingLeads;

export interface IntakeResult {
  lead: Lead;
  created: boolean;
  reopened: boolean;
  // Khách cũ chưa có email, email vừa lấy từ yêu cầu đặt lịch này nên chưa chắc là của khách
  emailAdded?: boolean;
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
    @Optional() private readonly n8n?: N8nService,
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
      const busy =
        existing.status === 'DEPOSIT' ||
        existing.status === 'SIGNED' ||
        (await em.getRepository(Viewing).existsBy({ leadId: existing.id, status: 'NEW' }));
      if (busy) throw new ConflictException(PHONE_BUSY_MESSAGE);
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
      const emailAdded = options.booking === true && !existing.email && !!dto.email?.trim();
      existing.phoneNormalized = phone;
      // Không lấy dữ liệu mới đè tên, email, nguồn, consent hay điểm của khách cũ.
      // Đặt buổi xem hoặc mở lại là một lượt chăm mới: tính lại hạn phản hồi. Nhắn bot thì không.
      if (reopened || options.booking || !existing.assignedUserId) {
        await this.renewOwner(em, existing, { slot: options.slot });
      }
      if (reopened) {
        await this.reopenInTransaction(em, existing, 'Khách cũ liên hệ lại, mở về Đang tư vấn');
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
      const note = dto.note?.trim();
      if (note) await this.noteInTransaction(em, existing, note);
      // Khách cũ nhắn lại (bot): để lại dấu vết trong lịch sử. NOTE_ADDED không có người ghi nên tính là khách
      // có hoạt động, không tính là sale đã phản hồi.
      if (!options.booking) {
        const needs = dto.needs?.trim();
        if (needs || (!note && !reopened)) {
          await this.noteInTransaction(
            em,
            existing,
            `Khách liên hệ lại (${dto.source.trim().toLowerCase()})${needs ? `: ${needs}` : ''}`,
          );
        }
      }
      return { lead: await repo.save(existing), created: false, reopened, emailAdded };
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

  // Lượt phụ trách mới cho khách đã có: giữ sale cũ nếu còn nhận khách, không thì chia theo lượt; luôn tính lại hạn.
  private async renewOwner(
    em: EntityManager,
    lead: Lead,
    options: { slot?: IntakeSlot; requestedId?: number; actor?: AuthUser },
  ): Promise<void> {
    const previous = lead.assignedUserId;
    const current = previous ? await em.findOneBy(User, { id: previous }) : null;
    // Sale tự mở lại khách của mình thì vẫn giữ, dù đang tạm ngừng nhận khách mới
    const keep = current && (canReceive(current) || (current.active && options.actor?.id === current.id));
    if (keep && (options.requestedId ?? current.id) === current.id) {
      this.setOwner(lead, current.id);
      return;
    }
    const assigned = await this.chooseOwner(em, options.requestedId, options.slot);
    this.setOwner(lead, assigned.id);
    if (assigned.id === previous) return;
    await this.event(
      em,
      lead.id,
      previous ? 'LEAD_REASSIGNED' : 'LEAD_ASSIGNED',
      `${previous ?? 'chưa có'} -> ${assigned.id} (${assigned.name})`,
      options.actor?.id,
    );
  }

  // Khách đã đóng về Đang tư vấn. Dùng chung cho khách tự quay lại và nút "Mở lại khách".
  private async reopenInTransaction(em: EntityManager, lead: Lead, note: string, actor?: AuthUser) {
    await closeFeedbackWork(em, lead.id, 'Kết thúc việc cũ trước khi mở lại khách');
    lead.status = 'CONSULTING';
    lead.lostReason = null;
    lead.approvalUrl = null;
    await this.event(em, lead.id, 'LEAD_REOPENED', note, actor?.id);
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
    let moved = false;
    const result = await this.leads.manager.transaction(async (em) => {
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
      moved = true;
      return lead;
    });
    if (moved) this.notifyNewOwner(result, actor, 'Bạn được giao một khách', dto.note);
    return result;
  }

  // Nhân viên mở lại khách đã đóng nhầm hoặc khách gọi lại: người phụ trách hoặc quản lý.
  async reopen(id: number, dto: ReopenLeadDto, actor: AuthUser): Promise<Lead> {
    if (dto.assignedUserId !== undefined && actor.role !== 'MANAGER')
      throw new ForbiddenException('Chỉ quản lý được chọn người phụ trách');
    const result = await this.leads.manager.transaction(async (em) => {
      await em.query(ASSIGNMENT_LOCK_SQL);
      const lead = await this.lockLead(em, id);
      assertLeadAccess(lead, actor);
      if (lead.status !== 'LOST')
        throw new ConflictException('Khách này không ở trạng thái "Không mua" nên không cần mở lại. Hãy tải lại trang.');
      await this.renewOwner(em, lead, { requestedId: dto.assignedUserId, actor });
      const note = dto.note?.trim();
      await this.reopenInTransaction(em, lead, `Mở lại khách (bởi ${actor.name})${note ? `: ${note}` : ''}`, actor);
      return em.save(Lead, lead);
    });
    this.notifyNewOwner(result, actor, 'Khách được mở lại', dto.note);
    return result;
  }

  // Sửa thông tin khách: người phụ trách hoặc quản lý; số điện thoại chỉ quản lý vì là khoá nhận ra khách.
  updateInfo(id: number, dto: UpdateLeadDto, actor: AuthUser): Promise<Lead> {
    return this.leads.manager.transaction(async (em) => {
      // Đổi số phải xếp hàng với tiếp nhận khách, để không lọt hai hồ sơ cùng số
      if (dto.phone !== undefined) await em.query(ASSIGNMENT_LOCK_SQL);
      const lead = await this.lockLead(em, id);
      assertLeadAccess(lead, actor);
      const changes: string[] = [];
      let identityChanged = false;
      const change = (label: string, from: string | null, to: string | null) =>
        changes.push(`${label}: ${from || 'trống'} -> ${to || 'trống'}`);
      const short = (text: string | null) => (text && text.length > 200 ? `${text.slice(0, 200)}…` : text);

      if (dto.name !== undefined && dto.name !== lead.name) {
        change('Tên', lead.name, dto.name);
        lead.name = dto.name;
        identityChanged = true;
      }
      if (dto.phone !== undefined) {
        const phone = normalizePhone(dto.phone);
        if (phone !== phoneKey(lead.phoneNormalized ?? lead.phone)) {
          if (actor.role !== 'MANAGER')
            throw new ForbiddenException('Chỉ quản lý được đổi số điện thoại của khách');
          const other = await this.phoneQuery(em, phone).andWhere('l.id <> :id', { id }).getOne();
          if (other)
            throw new ConflictException(`Số điện thoại này đang thuộc khách #${other.id} (${other.name})`);
          change('Số điện thoại', maskPhone(lead.phone), maskPhone(phone));
          lead.phone = phone;
          lead.phoneNormalized = phone;
          identityChanged = true;
        }
      }
      let consentRevoked = false;
      if (dto.email !== undefined) {
        const email = dto.email?.toLowerCase() || null;
        if (email !== (lead.email?.trim().toLowerCase() || null)) {
          change('Email', maskEmailAddress(lead.email), maskEmailAddress(email));
          lead.email = email;
          identityChanged = true;
          // Khách đồng ý nhận thư chăm sóc cho đúng địa chỉ cũ, địa chỉ mới phải hỏi lại
          if (lead.careEmailConsent) {
            lead.careEmailConsent = false;
            lead.careEmailRevokedAt = new Date();
            consentRevoked = true;
          }
        }
      }
      if (dto.budget !== undefined) {
        const current = lead.budget === null ? null : Number(lead.budget);
        if (dto.budget !== current) {
          const money = (n: number | null) => (n === null ? null : `${n.toLocaleString('vi-VN')} đ`);
          change('Ngân sách', money(current), money(dto.budget));
          lead.budget = dto.budget;
        }
      }
      if (dto.needs !== undefined) {
        const needs = dto.needs || null;
        if (needs !== (lead.needs || null)) {
          change('Nhu cầu', short(lead.needs && maskPii(lead.needs)), short(needs && maskPii(needs)));
          lead.needs = needs;
        }
      }
      if (!changes.length) return lead;
      if (identityChanged) {
        const contract = await em
          .getRepository(Contract)
          .findOneBy({ leadId: id, status: In(CONTRACT_LOCKS_CUSTOMER) });
        if (contract)
          throw new ConflictException(
            `Hợp đồng #${contract.id} đang ghi tên, email và số điện thoại của khách nên chưa sửa được các ô này. Quản lý từ chối hoặc rút lại hợp đồng trước, rồi sửa và soạn lại.`,
          );
      }
      const saved = await em.save(Lead, lead);
      await this.event(em, id, 'LEAD_UPDATED', changes.join('; '), actor.id);
      if (consentRevoked) {
        await this.event(
          em,
          id,
          'CARE_EMAIL_CONSENT_REVOKED',
          'Email của khách đã đổi nên quyền nhận email chăm sóc của địa chỉ cũ hết hiệu lực',
          actor.id,
        );
      }
      return saved;
    });
  }

  // Báo người vừa nhận khách, sau khi đã commit. Không chờ n8n để màn hình không bị treo khi n8n chậm.
  private notifyNewOwner(lead: Lead, actor: AuthUser, title: string, reason?: string) {
    if (!lead.assignedUserId || lead.assignedUserId === actor.id) return;
    const web = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    void this.n8n?.notifyStaff({
      assigneeId: lead.assignedUserId,
      leadId: lead.id,
      title: `${title}: ${lead.name}`,
      fields: [
        { icon: '👤', label: 'Khách', value: lead.name },
        { icon: '📞', label: 'Số điện thoại', value: lead.phone },
        { icon: '📌', label: 'Lý do', value: reason?.trim() || 'Không ghi lý do' },
        { icon: '⏰', label: 'Cần liên hệ trước', value: formatVn(lead.responseDueAt!) },
        { icon: '🙋', label: 'Người giao', value: actor.name },
      ],
      actions: [{ label: 'Mở hồ sơ khách', url: `${web}/admin/leads/${lead.id}` }],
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
