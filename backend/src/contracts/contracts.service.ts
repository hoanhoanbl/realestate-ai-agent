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
import { EntityManager, Repository } from 'typeorm';
import * as crypto from 'crypto';
import {
  ACTIVE_CONTRACT_INDEX,
  ACTIVE_CONTRACT_LEAD_INDEX,
  ACTIVE_CONTRACT_STATUSES,
  CLOSED_CONTRACT_STATUSES,
  Contract,
  SIGNED_CONTRACT_STATUSES,
} from './entities/contract.entity';
import {
  CancelSignedContractDto,
  CreateContractDto,
  DraftContractDto,
  SignContractDto,
} from './dto/contract.dto';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { Property } from '../properties/entities/property.entity';
import { LeadsService } from '../leads/leads.service';
import { assertLeadAccess, canAccessLead, ownerScope } from '../leads/lead-access';
import { closeFeedbackWork } from '../feedback/feedback-work.lifecycle';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import { lockProperty } from '../viewings/booking-rules';
import { N8nService } from '../n8n/n8n.service';
import { ArchiveMode, ContractArchiveService } from './archive/contract-archive.service';
import { buildContractPdf } from './archive/contract-pdf';
import type { AuthUser } from '../auth/auth.types';

const SIGN_VALID_DAYS = 7;
// Hợp đồng ở bước soạn quá thời gian này mới cho gọi n8n soạn lại
const REDRAFT_AFTER_SECONDS = 60;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Các mốc của vòng đời hợp đồng. Luồng 3 lấy giờ từ backend nên không tự tính lại
const APPROVAL_MS = 48 * HOUR;
const REMIND_AFTER_MS = 48 * HOUR;
const HOLD_DAYS = 30;
// Lượt quét chỉ dọn những gì luồng 3 bỏ sót: chờ duyệt thêm 1 giờ sau hạn, bước soạn 24 giờ
const SWEEP_APPROVAL_GRACE_MS = HOUR;
const DRAFTING_MAX_MS = DAY;
// n8n trả các mã này khi lần chạy đang chờ không còn: đã xong, đã lỗi, đã bị xoá. 409 "còn đang chạy" đã được
// N8nService.resume thử lại 10 giây; vẫn vậy thì backend tự làm và cắt liên kết với lần chạy đó.
const DEAD_RUN_STATUSES = [401, 403, 404, 409, 410];

const vnd = (n: number | string) => `${Number(n).toLocaleString('vi-VN')} đ`;
const contractCode = (id: number) => `HD-${String(id).padStart(4, '0')}`;
const webBase = () => (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
const signUrlOf = (token: string) => `${webBase()}/ky/${token}`;

function assertDeposit(deposit: number, agreedPrice: number | null, listedPrice: number): void {
  if (agreedPrice !== null && deposit > agreedPrice) {
    throw new BadRequestException('Tiền đặt cọc không được lớn hơn giá thoả thuận');
  }
  if (agreedPrice === null && deposit > listedPrice) {
    throw new BadRequestException('Tiền đặt cọc không được lớn hơn giá căn nhà');
  }
}

// Hợp đồng chờ duyệt từ trước khi có cột approval_due_at: tính từ lần cập nhật cuối (lúc lưu bản nháp)
const approvalDueAt = (c: Contract) => c.approvalDueAt ?? new Date(new Date(c.updatedAt).getTime() + APPROVAL_MS);

// Lý do hợp đồng đã tới hạn đóng, hoặc null nếu chưa. Một chỗ duy nhất cho luồng 3, l3-state và lượt quét
function overdueReason(c: Contract, graceMs = 0): string | null {
  const now = Date.now();
  if (c.status === 'SENT' && c.expiresAt && c.expiresAt.getTime() <= now) return 'Khách không ký trong thời hạn';
  if (c.status === 'PENDING_APPROVAL' && approvalDueAt(c).getTime() + graceMs <= now) return 'Quá 48 giờ chưa được duyệt';
  return null;
}

const LEAD_HAS_CONTRACT = 'Khách này đã có hợp đồng đang xử lý';

interface LockedContract {
  em: EntityManager;
  contract: Contract;
  lead: Lead;
}

@Injectable()
export class ContractsService {
  private readonly logger = new Logger(ContractsService.name);

  constructor(
    @InjectRepository(Contract)
    private readonly contractRepository: Repository<Contract>,
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(Viewing)
    private readonly viewingRepository: Repository<Viewing>,
    @InjectRepository(Property)
    private readonly propertyRepository: Repository<Property>,
    private readonly leadsService: LeadsService,
    private readonly n8nService: N8nService,
    private readonly archiveService: ContractArchiveService,
    @Optional() private readonly deliveryActions?: DeliveryActionsService,
  ) {}

  // ---- Lấy hợp đồng, kèm các cột bị ẩn mặc định ----

  private async findOneOrFail(id: number): Promise<Contract> {
    const contract = await this.contractRepository.findOne({ where: { id } });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    return contract;
  }

  // Sale chỉ xem và xử lý hợp đồng của khách mình phụ trách
  private async assertLeadOwner(leadId: number, user: AuthUser): Promise<void> {
    if (ownerScope(user) !== null) await this.leadsService.findOneFor(leadId, user);
  }

  async assertAccess(id: number, user: AuthUser): Promise<void> {
    const contract = await this.findOneOrFail(id);
    await this.assertLeadOwner(contract.leadId, user);
  }

  // 409 nếu căn đã có hợp đồng còn hiệu lực. Tên khách chỉ nêu cho quản lý và sale phụ trách khách đó
  private async assertNoActiveContract(em: EntityManager, propertyId: number, user: AuthUser): Promise<void> {
    const rows: { id: number; status: string; name: string; owner: number | null }[] = await em.query(
      `SELECT c.id, c.status, l.name, l.assigned_user_id AS owner
         FROM contracts c JOIN leads l ON l.id = c.lead_id
        WHERE c.property_id = $1 AND c.status = ANY($2)
        LIMIT 1`,
      [propertyId, ACTIVE_CONTRACT_STATUSES],
    );
    if (rows.length > 0) {
      const who = canAccessLead({ assignedUserId: rows[0].owner }, user) ? ` của khách ${rows[0].name}` : '';
      throw new ConflictException(
        `Căn này đang có hợp đồng #${rows[0].id} (${rows[0].status})${who}, không lập thêm hợp đồng được`,
      );
    }
  }

  // Mọi bước đổi trạng thái đi qua đây: khoá căn -> khách -> hợp đồng rồi mới đọc trạng thái, nên ký, duyệt, rút,
  // hết hạn chạy cùng lúc thì lần lượt và bên sau thấy đúng trạng thái mới.
  private async withLock<T>(id: number, work: (locked: LockedContract) => Promise<T>): Promise<T> {
    const { propertyId, leadId } = await this.findOneOrFail(id);
    return this.contractRepository.manager.transaction(async (em) => {
      await lockProperty(em, propertyId);
      const lead = await em.findOne(Lead, { where: { id: leadId }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException(`Lead with id ${leadId} not found`);
      const contract = await em.findOne(Contract, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
      return work({ em, contract, lead });
    });
  }

  private async addEvent(em: EntityManager, leadId: number, type: string, note: string, user?: AuthUser): Promise<void> {
    await em.getRepository(LeadEvent).save({ leadId, type, note, actorUserId: user?.id ?? null });
  }

  private async moveLead(em: EntityManager, lead: Lead, status: string, note: string, user?: AuthUser): Promise<void> {
    if (lead.status === status) return;
    const from = lead.status;
    lead.status = status;
    await em.update(Lead, lead.id, { status });
    if (status === 'SIGNED') await closeFeedbackWork(em, lead.id, 'Khách đã đóng hoặc đã ký');
    await this.addEvent(em, lead.id, 'STATUS_CHANGED', `${from} -> ${status}: ${note}`, user);
  }

  // Hợp đồng dừng trước khi ký (từ chối, rút, huỷ khi đang soạn, hết hạn): khách về VIEWED, căn về AVAILABLE
  private async closeUnsigned(
    { em, contract, lead }: LockedContract,
    status: 'REJECTED' | 'EXPIRED',
    reason: string,
    what: string,
    user?: AuthUser,
  ): Promise<void> {
    // Chưa gửi khách thì chưa ai duyệt: bỏ tên ghi tạm lúc bấm duyệt mà n8n lỗi
    if (contract.status !== 'SENT') contract.approvedBy = null;
    contract.status = status;
    contract.rejectReason = reason;
    await em.save(contract);
    await this.addEvent(em, lead.id, status === 'EXPIRED' ? 'CONTRACT_EXPIRED' : 'CONTRACT_REJECTED', `Hợp đồng #${contract.id} ${what}: ${reason}`, user);
    if (lead.status === 'DEPOSIT') await this.moveLead(em, lead, 'VIEWED', `Hợp đồng #${contract.id} ${what}`, user);
    await em.query(`UPDATE properties SET status = 'AVAILABLE' WHERE id = $1 AND status = 'RESERVED'`, [contract.propertyId]);
  }

  // Báo sale phụ trách (chưa có ai phụ trách thì sub-workflow báo quản lý). Chỉ gọi sau khi đã commit.
  private notifySale(contract: Contract, lead: Lead, title: string, message: string, note?: string, assigneeId = lead.assignedUserId): Promise<boolean> {
    return this.n8nService.notifyStaff({
      assigneeId,
      leadId: lead.id,
      title: `${title} ${contractCode(contract.id)}`,
      message,
      note,
      fields: [
        { label: 'Khách', value: lead.name },
        { label: 'Điện thoại', value: lead.phone },
      ],
      actions: [{ label: 'Mở hợp đồng', url: `${webBase()}/admin/hop-dong/${contract.id}` }],
    });
  }

  private findWithSecrets(where: { id?: number; signToken?: string }): Promise<Contract | null> {
    const qb = this.contractRepository
      .createQueryBuilder('c')
      .addSelect(['c.resumeUrl', 'c.signature']);
    if (where.id !== undefined) qb.where('c.id = :id', { id: where.id });
    if (where.signToken !== undefined) qb.where('c.signToken = :t', { t: where.signToken });
    return qb.getOne();
  }

  // ---- Nhân viên tạo hợp đồng ----

  async create(dto: CreateContractDto, user: AuthUser): Promise<Contract> {
    const lead = await this.leadsService.findOneFor(dto.leadId, user);
    if (lead.status !== 'VIEWED') {
      throw new BadRequestException('Chỉ tạo hợp đồng cho khách đã xem nhà (trạng thái VIEWED)');
    }
    // Sale chọn căn thì khách phải đã đến xem đúng căn đó. Không chọn thì lấy căn của buổi xem gần nhất
    // mà khách đã đến; buổi xem sau bị huỷ hay không đến không đổi căn của hợp đồng.
    const viewing = await this.viewingRepository.findOne({
      where: { leadId: lead.id, status: 'ATTENDED', ...(dto.propertyId !== undefined && { propertyId: dto.propertyId }) },
      order: { viewingTime: 'DESC', id: 'DESC' },
    });
    if (!viewing) {
      throw new BadRequestException(
        dto.propertyId !== undefined
          ? 'Khách chưa đến xem căn này, chưa lập hợp đồng cho căn này được'
          : 'Khách chưa có buổi xem nào đã đến, chưa lập hợp đồng được',
      );
    }
    const property = await this.propertyRepository.findOne({ where: { id: viewing.propertyId } });
    if (!property) throw new BadRequestException('Khách chưa có căn nhà để lập hợp đồng');
    // Cọc so với giá hiệu lực: giá thoả thuận nếu có, không thì giá niêm yết. null và undefined đều là "bỏ trống".
    const agreedPrice = dto.agreedPrice ?? null;
    assertDeposit(dto.depositAmount, agreedPrice, Number(property.price));

    // Mỗi căn, mỗi khách chỉ một hợp đồng còn hiệu lực. Kiểm tra, tạo, giữ căn, đổi trạng thái khách và lịch sử
    // trong một transaction; hai chỉ mục duy nhất chặn nốt trường hợp lọt qua kiểm tra.
    let contract: Contract;
    try {
      contract = await this.contractRepository.manager.transaction(async (em) => {
        await lockProperty(em, property.id);
        // Serialize against feedback outcomes which may close the client or book another viewing.
        const currentLead = await em.findOne(Lead, { where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
        if (currentLead) assertLeadAccess(currentLead, user);
        const held: unknown[] = await em.query('SELECT 1 FROM contracts WHERE lead_id = $1 AND status = ANY($2) LIMIT 1', [
          lead.id,
          ACTIVE_CONTRACT_STATUSES,
        ]);
        if (held.length > 0) throw new ConflictException(LEAD_HAS_CONTRACT);
        if (!currentLead || currentLead.status !== 'VIEWED') throw new ConflictException('Khách vừa thay đổi trạng thái, hãy tải lại trước khi lập hợp đồng');
        if (await em.getRepository(Viewing).existsBy({ leadId: lead.id, status: 'NEW' }))
          throw new ConflictException('Khách đang có lịch xem chờ xử lý');
        await this.assertNoActiveContract(em, property.id, user);
        const current = await em.findOne(Property, { where: { id: property.id } });
        if (!current || current.status !== 'AVAILABLE') {
          throw new BadRequestException('Căn này đang ẩn hoặc không còn mở bán, không lập hợp đồng được');
        }
        const listedPrice = Number(current.price); // giá có thể vừa được sửa
        assertDeposit(dto.depositAmount, agreedPrice, listedPrice);
        const saved = await em.save(
          em.create(Contract, {
            leadId: lead.id,
            propertyId: property.id,
            depositAmount: dto.depositAmount,
            propertyPrice: listedPrice,
            agreedPrice,
            status: 'DRAFTING',
            createdBy: user.name,
            holdUntil: new Date(Date.now() + HOLD_DAYS * DAY),
          }),
        );
        await em.update(Property, property.id, { status: 'RESERVED' });
        await this.moveLead(em, currentLead, 'DEPOSIT', `Tạo hợp đồng #${saved.id} (bởi ${user.name})`, user);
        await this.addEvent(em, lead.id, 'CONTRACT_CREATED', `Hợp đồng #${saved.id}, cọc ${vnd(dto.depositAmount)} (bởi ${user.name})`, user);
        if (agreedPrice !== null) {
          await this.addEvent(
            em, lead.id, 'CONTRACT_PRICE_AGREED',
            `Hợp đồng #${saved.id}: giá thoả thuận ${vnd(agreedPrice)}, giá niêm yết ${vnd(listedPrice)} (bởi ${user.name})`, user,
          );
        }
        await this.addEvent(em, lead.id, 'PROPERTY_RESERVED', `Căn "${property.name}" chuyển sang đang giữ cọc`, user);
        return saved;
      });
    } catch (err: any) {
      const constraint = err?.code === '23505' ? String(err?.constraint ?? err?.driverError?.constraint) : null;
      if (constraint === ACTIVE_CONTRACT_INDEX) {
        throw new ConflictException('Căn này vừa có hợp đồng khác được tạo, vui lòng tải lại trang');
      }
      if (constraint === ACTIVE_CONTRACT_LEAD_INDEX) throw new ConflictException(LEAD_HAS_CONTRACT);
      throw err;
    }

    this.n8nService
      .callWebhook('contract-requested', { contractId: contract.id })
      .catch((err) => this.logger.error(`Không gọi được luồng 3 cho hợp đồng ${contract.id}: ${err.message}`));

    return contract;
  }

  // ---- Danh sách và chi tiết (admin) ----

  findAll(user: AuthUser) {
    const scope = ownerScope(user);
    const qb = this.contractRepository
      .createQueryBuilder('c')
      .innerJoin(Lead, 'l', 'l.id = c.lead_id')
      .innerJoin(Property, 'p', 'p.id = c.property_id')
      .select([
        'c.id AS "id"',
        'c.status AS "status"',
        'c.deposit_amount AS "depositAmount"',
        'c.created_at AS "createdAt"',
        'c.signed_at AS "signedAt"',
        'c.lead_id AS "leadId"',
        'l.name AS "leadName"',
        'p.name AS "propertyName"',
      ])
      .orderBy('c.id', 'DESC');
    if (scope !== null) qb.where('l.assigned_user_id = :scope', { scope });
    return qb.getRawMany();
  }

  async findDetail(id: number, user: AuthUser) {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    await this.assertLeadOwner(contract.leadId, user);
    const lead = await this.leadRepository.findOne({ where: { id: contract.leadId } });
    const property = await this.propertyRepository.findOne({ where: { id: contract.propertyId } });
    // Không trả đường dẫn file lưu trữ: chỉ nhân viên cần mã băm, giờ lưu và kết quả kiểm
    const { resumeUrl: _hidden, signToken, signedFilePath: _path, ...rest } = contract;
    return {
      ...rest,
      // Chỉ nhân viên đăng nhập mới thấy link ký (để hỗ trợ khách khi cần)
      signUrl: signToken && contract.status === 'SENT' ? signUrlOf(signToken) : null,
      archive: await this.archiveService.summary(contract),
      lead: lead ? { id: lead.id, name: lead.name, email: lead.email, phone: lead.phone } : null,
      property,
    };
  }

  // ---- Quản lý duyệt, từ chối, rút: đánh thức lần chạy n8n đang chờ; lần chạy đã mất thì backend tự làm ----

  // true: n8n đã nhận; false: lần chạy không còn, nơi gọi tự làm. Lỗi khác (n8n tắt, 500, quá giờ) thì ném lên.
  private async resumeRun(resumeUrl: string | null, action: string, extra: Record<string, string> = {}): Promise<boolean> {
    if (!resumeUrl) return false;
    try {
      await this.n8nService.resume(resumeUrl, action, extra);
      return true;
    } catch (err: any) {
      if (DEAD_RUN_STATUSES.includes(err?.response?.status)) return false;
      throw err;
    }
  }

  // Ghi tên người duyệt chỉ khi hợp đồng còn chờ duyệt (null = xoá tên vừa ghi). SQL thẳng để updated_at không nhảy.
  private async setApprover(id: number, name: string | null): Promise<boolean> {
    const result: unknown[] = await this.contractRepository.query(
      `UPDATE contracts SET approved_by = $2 WHERE id = $1 AND status = 'PENDING_APPROVAL' RETURNING id`,
      [id, name],
    );
    return (Array.isArray(result[0]) ? (result[0] as unknown[]) : result).length > 0;
  }

  // signUrl khác null: thư mời ký chưa tới tay khách qua n8n, quản lý chép link gửi khách
  async approve(id: number, user: AuthUser): Promise<{ ok: true; emailSent: boolean; signUrl: string | null }> {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    if (contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
    const lead = await this.leadRepository.findOne({ where: { id: contract.leadId } });
    const email = lead?.email?.trim();
    if (!(await this.setApprover(id, user.name))) throw new ConflictException('Hợp đồng vừa được xử lý, hãy tải lại trang');

    let failure: any = null;
    // Khách không có email thì không cần lần chạy n8n: phát link rồi để quản lý tự gửi
    const resumed = email
      ? await this.resumeRun(contract.resumeUrl, 'approve').catch((err) => {
          failure = err;
          return true;
        })
      : false;
    if (!resumed) {
      const { signUrl } = await this.issueToken(id, { approvedBy: user.name, detachRun: true });
      const emailSent = !!email && (await this.n8nService.notifyCustomer({
        to: email,
        name: lead!.name,
        subject: 'Hợp đồng đặt cọc cần anh/chị ký',
        lines: [
          `Hợp đồng đặt cọc ${contractCode(id)} đã sẵn sàng. Anh/chị vui lòng đọc kỹ và ký xác nhận trực tuyến.`,
          `Tiền đặt cọc: ${vnd(contract.depositAmount)}. Liên kết có hiệu lực ${SIGN_VALID_DAYS} ngày.`,
        ],
        action: { label: 'Xem và ký hợp đồng', url: signUrl },
      }));
      return { ok: true, emailSent, signUrl };
    }

    // Tin trạng thái thật: n8n có thể đã phát link rồi mới lỗi (thường là thư cho khách hỏng)
    const after = await this.findOneOrFail(id);
    if (after.status === 'SENT' && after.signToken) {
      return { ok: true, emailSent: !failure, signUrl: failure ? signUrlOf(after.signToken) : null };
    }
    if (after.status !== 'PENDING_APPROVAL') throw new ConflictException('Hợp đồng vừa được xử lý, hãy tải lại trang');
    await this.setApprover(id, null);
    throw new BadGatewayException(`n8n chưa gửi được hợp đồng cho khách (${failure?.message ?? 'chưa có link ký'}), hãy thử lại`);
  }

  // Từ chối bản nháp, hoặc rút lại hợp đồng đã gửi khách mà chưa ký
  async reject(id: number, reason: string, user: AuthUser): Promise<{ ok: true; emailSent?: boolean }> {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    const full = `${reason} (bởi ${user.name})`;
    if (contract.status === 'SENT') return this.withdraw(id, full, user);
    if (contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');

    let failure: any = null;
    const resumed = await this.resumeRun(contract.resumeUrl, 'reject', { reason: full }).catch((err) => {
      failure = err;
      return true;
    });
    if (!resumed) {
      const { contract: closed, lead } = await this.rejectPending(id, full, user);
      await this.notifySale(closed, lead, 'Quản lý từ chối hợp đồng', `Lý do: ${full}`, 'Khách đã về "Đã xem nhà", căn mở bán lại.');
      return { ok: true };
    }
    if ((await this.findOneOrFail(id)).status === 'REJECTED') return { ok: true };
    throw new BadGatewayException(`n8n chưa ghi nhận từ chối (${failure?.message ?? 'hợp đồng chưa đổi trạng thái'}), hãy thử lại`);
  }

  private rejectPending(id: number, reason: string, user?: AuthUser): Promise<LockedContract> {
    return this.withLock(id, async (locked) => {
      if (locked.contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
      await this.closeUnsigned(locked, 'REJECTED', reason, 'bị từ chối', user);
      return locked;
    });
  }

  // Lần chạy n8n đang chờ khách ký tự kết thúc ở lần thức kế tiếp vì hợp đồng đã đóng
  private async withdraw(id: number, reason: string, user: AuthUser): Promise<{ ok: true; emailSent: boolean }> {
    const { contract, lead } = await this.withLock(id, async (locked) => {
      if (locked.contract.status !== 'SENT') throw new ConflictException('Khách vừa ký hoặc hợp đồng đã đóng, hãy tải lại trang');
      await this.closeUnsigned(locked, 'REJECTED', reason, 'được quản lý rút lại', user);
      return locked;
    });
    const emailSent = !!lead.email?.trim() && (await this.n8nService.notifyCustomer({
      to: lead.email.trim(),
      name: lead.name,
      subject: 'Hợp đồng đặt cọc đã được rút lại',
      lines: [
        `Văn phòng đã rút lại hợp đồng đặt cọc ${contractCode(id)}. Liên kết ký trong email trước không còn dùng được, anh/chị không cần làm gì thêm.`,
        'Nhân viên phụ trách sẽ liên hệ với anh/chị. Xin lỗi vì sự bất tiện này.',
      ],
    }));
    await this.notifySale(
      contract, lead, 'Quản lý rút hợp đồng', `Lý do: ${reason}`,
      emailSent ? 'Khách đã được gửi thư báo. Hãy gọi để giải thích thêm.' : `Khách chưa nhận được thư báo, hãy gọi ${lead.phone}.`,
    );
    return { ok: true, emailSent };
  }

  // Huỷ hợp đồng đã ký (LH-23). Chữ ký, bản PDF và mã băm giữ nguyên; căn mở bán lại, khách về "Đã xem nhà".
  async cancelSigned(id: number, dto: CancelSignedContractDto, user: AuthUser) {
    const { contract, lead } = await this.withLock(id, async (locked) => {
      const { em, contract: c, lead: l } = locked;
      if (c.status !== 'SIGNED') throw new ConflictException('Chỉ huỷ được hợp đồng đã ký và chưa huỷ');
      const refund = this.settle(c, dto);
      c.status = 'CANCELLED';
      c.cancelledAt = new Date();
      c.cancelledBy = user.name;
      c.cancelReason = dto.reason;
      c.settlement = dto.settlement;
      c.refundAmount = refund;
      await em.save(c);
      const money = refund === null ? 'chưa nhận tiền cọc' : refund === 0 ? 'khách mất cọc' : `trả lại khách ${vnd(refund)}`;
      await this.addEvent(em, l.id, 'CONTRACT_CANCELLED', `Huỷ hợp đồng #${id} sau khi ký, ${money}: ${dto.reason} (bởi ${user.name})`, user);
      if (l.status === 'SIGNED') await this.moveLead(em, l, 'VIEWED', `Huỷ hợp đồng #${id} (bởi ${user.name})`, user);
      await em.query(`UPDATE properties SET status = 'AVAILABLE' WHERE id = $1 AND status IN ('RESERVED', 'SOLD')`, [c.propertyId]);
      await this.addEvent(em, l.id, 'PROPERTY_REOPENED', `Căn mở bán lại sau khi huỷ hợp đồng #${id}`, user);
      return locked;
    });
    await this.notifySale(contract, lead, 'Quản lý huỷ hợp đồng đã ký', `Lý do: ${dto.reason}`, 'Khách đã về "Đã xem nhà", căn mở bán lại.');
    return this.findDetail(id, user);
  }

  // Số tiền trả lại khách theo cách xử lý cọc; null = chưa từng nhận cọc nên không có tiền để trả
  private settle(c: Contract, { settlement, refundAmount }: CancelSignedContractDto): number | null {
    const deposit = Number(c.depositAmount);
    const given = refundAmount ?? null;
    if (settlement === 'NOT_RECEIVED') {
      if (c.depositReceivedAt) throw new BadRequestException('Tiền cọc đã được xác nhận là đã nhận, hãy chọn mất cọc, hoàn cọc hoặc bồi thường');
      if (given !== null) throw new BadRequestException('Chưa nhận cọc thì không có tiền trả lại khách');
      return null;
    }
    if (!c.depositReceivedAt) throw new BadRequestException('Tiền cọc chưa được xác nhận đã nhận, chỉ chọn được "Chưa nhận cọc"');
    if (settlement === 'REFUNDED') {
      if (given === null || given < 1 || given > deposit) {
        throw new BadRequestException(`Số tiền hoàn phải từ 1 đ đến ${vnd(deposit)}`);
      }
      return given;
    }
    // Điều 4: mất cọc thì không trả lại; Bên A từ chối bán thì hoàn cọc và bồi thường thêm một khoản bằng tiền cọc
    const fixed = settlement === 'COMPENSATED' ? deposit * 2 : 0;
    if (given !== null && given !== fixed) throw new BadRequestException(`Theo Điều 4, số tiền trả lại khách là ${vnd(fixed)}`);
    return fixed;
  }

  // Lưu bản đã ký thành PDF (FE-49). 'auto' cho luồng 3 (webhook): bản lưu hỏng thì 409; 'restore' cho nút
  // "Lưu lại bản đã ký" của quản lý: phục hồi có dấu vết. Chưa ký thì 409 trước khi tốn công dựng PDF.
  async archiveSigned(id: number, mode: ArchiveMode, actor?: AuthUser) {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    if (!SIGNED_CONTRACT_STATUSES.includes(contract.status)) throw new ConflictException('Hợp đồng chưa ký, không lưu trữ được');
    const lead = await this.leadRepository.findOne({ where: { id: contract.leadId } });
    const property = await this.propertyRepository.findOne({ where: { id: contract.propertyId } });
    const pdf = await buildContractPdf(contract, lead, property);
    const result = await this.archiveService.store(id, pdf, mode, actor?.name);
    return {
      ok: true as const,
      written: result.written,
      restoredBecause: result.restoredBecause,
      fileName: result.fileName,
      sha256: result.sha256,
      storedAt: result.storedAt,
    };
  }

  // Quản lý xác nhận đã nhận tiền cọc (sau khi khách ký)
  async markDepositReceived(id: number, user: AuthUser) {
    await this.withLock(id, async ({ em, contract, lead }) => {
      if (contract.status !== 'SIGNED') {
        throw new BadRequestException('Chỉ xác nhận nhận cọc được khi hợp đồng đã ký');
      }
      if (contract.depositReceivedAt) throw new ConflictException('Hợp đồng này đã được xác nhận nhận cọc rồi');
      contract.depositReceivedAt = new Date();
      contract.depositReceivedBy = user.name;
      await em.save(contract);
      await this.addEvent(em, lead.id, 'DEPOSIT_RECEIVED', `Đã nhận tiền cọc ${vnd(contract.depositAmount)} của hợp đồng #${id} (bởi ${user.name})`, user);
    });
    // Trả cùng dạng với GET /contracts/:id (không lộ sign token)
    return this.findDetail(id, user);
  }

  // ---- Hợp đồng kẹt ở bước soạn (n8n tắt hoặc lỗi lúc nhân viên bấm tạo) ----

  // Gọi lại luồng 3. Chỉ khi hợp đồng đã chờ đủ lâu: soạn bình thường mất khoảng 30 giây, gọi sớm hơn
  // sẽ chạy hai lần song song và lần sau bị từ chối vì "đã có bản nháp". Việc kiểm tra và đánh dấu
  // thời điểm gọi làm trong một câu UPDATE nên hai người bấm cùng lúc chỉ một người gọi được.
  async retryDraft(id: number, user: AuthUser): Promise<{ ok: true }> {
    const contract = await this.findOneOrFail(id);
    await this.assertLeadOwner(contract.leadId, user);
    if (contract.status !== 'DRAFTING') throw new BadRequestException('Chỉ soạn lại được hợp đồng đang ở bước soạn');
    const previous = contract.updatedAt;
    const touched: unknown[] = await this.contractRepository.query(
      `UPDATE contracts SET updated_at = now()
        WHERE id = $1 AND status = 'DRAFTING' AND updated_at < now() - make_interval(secs => $2)
        RETURNING id`,
      [id, REDRAFT_AFTER_SECONDS],
    );
    // TypeORM trả [rows, count] cho UPDATE ... RETURNING
    const rows = Array.isArray(touched[0]) ? (touched[0] as unknown[]) : touched;
    if (rows.length === 0) {
      throw new ConflictException(`n8n còn đang soạn, hãy đợi ít nhất ${REDRAFT_AFTER_SECONDS} giây từ lúc tạo hoặc lần soạn lại trước`);
    }
    try {
      await this.n8nService.callWebhook('contract-requested', { contractId: id });
    } catch (err: any) {
      // Chưa gọi được thì trả lại mốc cũ để nhân viên thử lại ngay khi n8n chạy
      await this.contractRepository.query(`UPDATE contracts SET updated_at = $2 WHERE id = $1`, [id, previous]);
      throw new BadGatewayException(`Không gọi được n8n (${err?.message ?? 'lỗi không rõ'}). Kiểm tra n8n đang chạy và luồng 3 đã Publish`);
    }
    await this.leadsService.addEvent(contract.leadId, {
      type: 'CONTRACT_REDRAFT_REQUESTED',
      note: `Hợp đồng #${id} chưa có bản nháp, đã gọi n8n soạn lại (bởi ${user.name})`,
    });
    return { ok: true };
  }

  // Huỷ hợp đồng chưa soạn xong: trả khách về VIEWED và nhả căn. Nếu n8n soạn xong sau đó,
  // saveDraft bị từ chối vì hợp đồng không còn ở trạng thái soạn.
  async cancelDraft(id: number, user: AuthUser): Promise<{ ok: true }> {
    const contract = await this.findOneOrFail(id);
    await this.assertLeadOwner(contract.leadId, user);
    if (contract.status !== 'DRAFTING') throw new BadRequestException('Chỉ huỷ được hợp đồng đang ở bước soạn. Hợp đồng đã có bản nháp thì để quản lý từ chối');
    await this.withLock(id, async (locked) => {
      assertLeadAccess(locked.lead, user);
      if (locked.contract.status !== 'DRAFTING') throw new ConflictException('Hợp đồng vừa có bản nháp, hãy tải lại trang');
      await this.closeUnsigned(locked, 'REJECTED', `Huỷ khi chưa soạn xong (bởi ${user.name})`, 'bị huỷ', user);
    });
    return { ok: true };
  }

  // ---- n8n gọi vào ----

  // Bản nháp xong: lưu nội dung và link để chờ duyệt. n8n gửi lại cùng lần chạy (mất phản hồi lần đầu) thì coi như đã lưu.
  async saveDraft(id: number, dto: DraftContractDto): Promise<Contract> {
    return this.withLock(id, async ({ em, contract, lead }) => {
      if (contract.status === 'PENDING_APPROVAL') {
        const [{ resume_url }]: { resume_url: string | null }[] = await em.query('SELECT resume_url FROM contracts WHERE id = $1', [id]);
        if (resume_url === dto.resumeUrl) return contract;
      }
      if (contract.status !== 'DRAFTING') throw new BadRequestException('Hợp đồng đã có bản nháp hoặc đã đóng');
      contract.title = dto.title;
      contract.content = dto.content;
      contract.aiReview = dto.aiReview;
      contract.resumeUrl = dto.resumeUrl;
      contract.status = 'PENDING_APPROVAL';
      contract.approvalDueAt = new Date(Date.now() + APPROVAL_MS);
      const saved = await em.save(contract);
      await this.addEvent(em, lead.id, 'CONTRACT_DRAFTED', `Hợp đồng #${id} đã soạn xong, chờ quản lý duyệt`);
      return saved;
    });
  }

  // Quản lý đã duyệt: cấp link ký cho khách (hạn 7 ngày).
  // Idempotent: nếu hợp đồng đã ở trạng thái SENT với liên kết còn hiệu lực (thử gửi lại sau lỗi gửi rõ ràng), dùng lại cùng liên kết.
  // detachRun: backend tự phát vì lần chạy n8n đã mất, bỏ resumeUrl để lúc khách ký không gọi nhầm lần chạy đó.
  async issueToken(id: number, opts: { approvedBy?: string; detachRun?: boolean } = {}) {
    return this.withLock(id, async ({ em, contract, lead }) => {
      const reused = contract.status === 'SENT' && !!contract.signToken && !!contract.expiresAt && contract.expiresAt.getTime() > Date.now();
      if (!reused) {
        if (contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
        contract.signToken = crypto.randomBytes(24).toString('hex');
        contract.expiresAt = new Date(Date.now() + SIGN_VALID_DAYS * DAY);
        contract.status = 'SENT';
        contract.approvedBy = opts.approvedBy ?? contract.approvedBy ?? 'Quản lý (qua email)';
        if (opts.detachRun) contract.resumeUrl = null;
        await em.save(contract);
        await this.addEvent(em, lead.id, 'CONTRACT_SENT', `Hợp đồng #${id} đã được duyệt (${contract.approvedBy}) và gửi khách ký`);
      }
      const token = contract.signToken as string;
      return {
        token,
        signUrl: signUrlOf(token),
        expiresAt: contract.expiresAt as Date,
        remindAt: this.remindAt(contract),
        customerEmail: lead.email,
        reused,
      };
    });
  }

  private remindAt(contract: Contract): Date | null {
    return contract.expiresAt && new Date(contract.expiresAt.getTime() - SIGN_VALID_DAYS * DAY + REMIND_AFTER_MS);
  }

  // Luồng 3 đọc lại trạng thái hợp đồng mới nhất trước khi nhắc ký hoặc xử lý hết hạn (harden-core-n8n-workflows 3.3).
  async getL3State(id: number) {
    const contract = await this.findOneOrFail(id);
    const lead = await this.leadRepository.findOne({ where: { id: contract.leadId } });
    const property = await this.propertyRepository.findOne({ where: { id: contract.propertyId } });
    const linkExpired = contract.expiresAt !== null && contract.expiresAt.getTime() <= Date.now();
    const canRemind = contract.status === 'SENT' && !linkExpired && !!contract.signToken;
    const remindAt = this.remindAt(contract);
    return {
      id: contract.id,
      status: contract.status,
      leadId: contract.leadId,
      propertyId: contract.propertyId,
      depositAmount: Number(contract.depositAmount),
      propertyPrice: Number(contract.propertyPrice),
      signedAt: contract.signedAt,
      signerName: contract.signerName,
      expiresAt: contract.expiresAt,
      linkExpired,
      canRemind,
      // Link còn hạn và đã tới giờ nhắc (48 giờ sau khi gửi)
      remindAt,
      remindDue: canRemind && remindAt !== null && remindAt.getTime() <= Date.now(),
      approvalDueAt: contract.status === 'PENDING_APPROVAL' ? approvalDueAt(contract) : null,
      // Đã tới hạn thật: quá 48 giờ chưa duyệt, hoặc link ký hết hạn. Luồng 3 chỉ đóng hợp đồng khi cờ này bật
      shouldExpire: overdueReason(contract) !== null,
      isSigned: contract.status === 'SIGNED',
      isClosed: CLOSED_CONTRACT_STATUSES.includes(contract.status),
      signUrl: canRemind ? signUrlOf(contract.signToken as string) : null,
      // Bản hợp đồng để khách xem lại và in
      copyUrl: contract.signToken && SIGNED_CONTRACT_STATUSES.includes(contract.status) ? `${webBase()}/hop-dong/${contract.signToken}` : null,
      // Sale phụ trách hiện tại, 0 khi chưa có ai (sub-workflow thông báo khi đó báo quản lý)
      assigneeId: lead?.assignedUserId ?? 0,
      lead: lead ? { id: lead.id, name: lead.name, email: lead.email, phone: lead.phone, status: lead.status } : null,
      property: property ? { id: property.id, name: property.name, address: property.address, status: property.status } : null,
    };
  }

  async markRejected(id: number, reason: string) {
    const { contract, lead } = await this.rejectPending(id, reason);
    return { ...contract, assigneeId: lead.assignedUserId ?? 0 };
  }

  // Chỉ đóng khi đã tới hạn thật. Bấm lại link cũ trong email đánh thức nhầm luồng 3 thì vẫn bị chặn ở đây.
  async markExpired(id: number, reason?: string) {
    return this.withLock(id, async (locked) => {
      const { contract, lead } = locked;
      if (contract.status === 'SIGNED') {
        throw new ConflictException('Hợp đồng đã được ký, không thể đánh dấu hết hạn');
      }
      if (contract.status !== 'PENDING_APPROVAL' && contract.status !== 'SENT') {
        throw new BadRequestException('Hợp đồng không còn ở trạng thái có thể hết hạn');
      }
      const overdue = overdueReason(contract);
      if (!overdue) throw new ConflictException('Hợp đồng chưa tới hạn, không đánh dấu hết hạn được');
      await this.closeUnsigned(locked, 'EXPIRED', reason ?? overdue, 'hết hạn');
      return { ...contract, assigneeId: lead.assignedUserId ?? 0 };
    });
  }

  // Lượt quét định kỳ: đóng hợp đồng quá hạn mà luồng 3 không đóng (lần chạy lỗi, bị xoá, n8n tắt).
  // Hai máy cùng quét vẫn an toàn: mỗi hợp đồng được khoá và xem lại trạng thái, chỉ máy đóng được mới báo sale.
  async expireOverdue(): Promise<number[]> {
    const rows: { id: number }[] = await this.contractRepository.query(
      `SELECT id FROM contracts
        WHERE (status = 'SENT' AND expires_at <= now())
           OR (status = 'PENDING_APPROVAL' AND COALESCE(approval_due_at, updated_at + interval '48 hours') <= now())
           OR (status = 'DRAFTING' AND updated_at <= now() - interval '24 hours')
        ORDER BY id LIMIT 200`,
    );
    const closed: number[] = [];
    for (const { id } of rows) {
      try {
        const done = await this.withLock(id, async (locked) => {
          const { contract } = locked;
          const stuckDraft = contract.status === 'DRAFTING' && contract.updatedAt.getTime() + DRAFTING_MAX_MS <= Date.now();
          const reason = stuckDraft ? 'Quá 24 giờ chưa soạn xong' : overdueReason(contract, SWEEP_APPROVAL_GRACE_MS);
          if (!reason) return null;
          await this.closeUnsigned(locked, 'EXPIRED', reason, 'hết hạn');
          return locked;
        });
        if (!done) continue;
        closed.push(id);
        await this.notifySale(done.contract, done.lead, 'Hết hạn hợp đồng', `Lý do: ${done.contract.rejectReason}`, 'Khách đã về "Đã xem nhà", căn mở bán lại. Hãy liên hệ khách, cần thì lập hợp đồng mới.');
      } catch (err: any) {
        this.logger.error(`Không đóng được hợp đồng quá hạn ${id}: ${err?.message}`);
      }
    }
    return closed;
  }

  // ---- Khách ký (công khai, qua token) ----

  private async findByTokenOrFail(token: string): Promise<Contract> {
    const contract = await this.findWithSecrets({ signToken: token });
    if (!contract) throw new NotFoundException('Liên kết ký không hợp lệ');
    return contract;
  }

  async getPublic(token: string) {
    const contract = await this.findByTokenOrFail(token);
    const lead = await this.leadsService.findOne(contract.leadId);
    const property = await this.propertyRepository.findOne({ where: { id: contract.propertyId } });
    const expired = contract.status === 'SENT' && contract.expiresAt !== null && contract.expiresAt.getTime() < Date.now();
    return {
      id: contract.id,
      title: contract.title,
      content: contract.content,
      customerName: lead.name,
      propertyName: property?.name ?? null,
      propertyAddress: property?.address ?? null,
      propertyPrice: contract.propertyPrice,
      agreedPrice: contract.agreedPrice,
      depositAmount: contract.depositAmount,
      status: expired ? 'EXPIRED' : contract.status,
      expiresAt: contract.expiresAt,
      createdAt: contract.createdAt,
      approvedBy: contract.approvedBy,
      signedAt: contract.signedAt,
      signerName: contract.signerName,
      // Ảnh chữ ký chỉ trả khi đã ký, để khách in lại bản của mình
      signature: SIGNED_CONTRACT_STATUSES.includes(contract.status) ? contract.signature : null,
      cancelledAt: contract.cancelledAt,
    };
  }

  async sign(token: string, dto: SignContractDto, ip: string): Promise<{ ok: true }> {
    const { id, resumeUrl } = await this.findByTokenOrFail(token);
    await this.withLock(id, async ({ em, contract, lead }) => {
      if (contract.status === 'SIGNED') throw new ConflictException('Hợp đồng này đã được ký rồi');
      if (contract.status !== 'SENT') throw new BadRequestException('Hợp đồng này không còn có thể ký');
      if (contract.expiresAt && contract.expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException('Liên kết ký đã hết hạn');
      }
      if (lead.status === 'LOST') throw new ConflictException('Hồ sơ của anh/chị đã đóng, vui lòng liên hệ nhân viên');
      contract.signerName = dto.signerName;
      contract.signature = dto.signature;
      contract.signedAt = new Date();
      contract.signedIp = ip.slice(0, 64);
      contract.status = 'SIGNED';
      await em.save(contract);
      await this.moveLead(em, lead, 'SIGNED', `Khách ký hợp đồng #${id}`);
      await this.addEvent(em, lead.id, 'CONTRACT_SIGNED', `Hợp đồng #${id} do ${dto.signerName} ký online`);
    });

    // Luồng 3 đang chờ thì lưu PDF và gửi thư sau ký; lần chạy đã mất thì backend tự làm. Lỗi không làm mất chữ ký đã lưu.
    const after = this.resumeRun(resumeUrl, 'signed')
      .then((resumed) => (resumed ? undefined : this.finishSigned(id)))
      .catch((err) => this.logger.error(`Chưa làm được các việc sau ký của hợp đồng ${id}: ${err?.message}`));
    if (!resumeUrl) await after;
    return { ok: true };
  }

  // Việc sau ký khi không còn lần chạy n8n: lưu PDF, thư xác nhận cho khách, báo sale và quản lý.
  // Dùng chung khoá delivery_actions với luồng 3 nên mỗi thư chỉ gửi một lần.
  async finishSigned(id: number): Promise<void> {
    const { contract, lead } = await this.findOneOrFail(id).then(async (c) => ({ contract: c, lead: await this.leadsService.findOne(c.leadId) }));
    const problems: string[] = [];
    await this.archiveSigned(id, 'auto').catch((err) => {
      this.logger.error(`Không lưu được bản đã ký của hợp đồng ${id}: ${err?.message}`);
      problems.push('Chưa lưu được bản PDF, quản lý bấm "Lưu lại bản đã ký" ở trang hợp đồng.');
    });
    const to = lead.email?.trim();
    const told = !!to && (await this.sendOnce(`L3_SIGNED_CONFIRM:${id}`, 'SIGNED_CONFIRM', id, () =>
      this.n8nService.notifyCustomer({
        to,
        name: lead.name,
        subject: 'Đã nhận hợp đồng đặt cọc anh/chị ký',
        lines: [
          `Chúng tôi đã nhận hợp đồng đặt cọc ${contractCode(id)} anh/chị đã ký. Tiền đặt cọc: ${vnd(contract.depositAmount)}.`,
          'Nhân viên sẽ liên hệ để hướng dẫn các bước tiếp theo. Cảm ơn anh/chị đã tin tưởng.',
        ],
        action: { label: 'Xem và in bản hợp đồng', url: `${webBase()}/hop-dong/${contract.signToken}` },
      }),
    ));
    if (!told) problems.push(`Khách chưa nhận được thư xác nhận, hãy gọi ${lead.phone}.`);
    await this.sendOnce(`L3_SIGNED_STAFF:${id}`, 'SIGNED_STAFF', id, async () => {
      const targets = [...new Set([lead.assignedUserId ?? 0, 0])]; // 0 = quản lý
      const sent = await Promise.all(targets.map((assigneeId) =>
        this.notifySale(contract, lead, 'Khách đã ký hợp đồng', `Tiền đặt cọc: ${vnd(contract.depositAmount)}.`, problems.join(' '), assigneeId),
      ));
      return sent.every(Boolean);
    });
  }

  // true khi đã gửi (kể cả đã gửi từ trước). n8n không nhận thì chắc chắn chưa gửi, nên lần sau gửi lại được.
  private async sendOnce(actionKey: string, actionType: string, id: number, send: () => Promise<boolean>): Promise<boolean> {
    const actions = this.deliveryActions ?? new DeliveryActionsService(this.contractRepository.manager.connection);
    const begun = await actions.begin({ actionKey, workflow: 'L3', actionType, entityType: 'CONTRACT', entityId: id, channel: 'EMAIL' });
    if (!begun.proceed) return begun.state === 'COMPLETED' || begun.state === 'DELIVERED';
    if (await send()) {
      await actions.markCompleted(begun.actionId);
      return true;
    }
    await actions.markFailed(begun.actionId, { phase: 'BEFORE_SEND', reason: 'n8n không nhận yêu cầu gửi' });
    return false;
  }
}
