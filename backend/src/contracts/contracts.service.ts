import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { ACTIVE_CONTRACT_INDEX, ACTIVE_CONTRACT_STATUSES, Contract } from './entities/contract.entity';
import {
  CreateContractDto,
  DraftContractDto,
  SignContractDto,
} from './dto/contract.dto';
import { Lead } from '../leads/entities/lead.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { Property } from '../properties/entities/property.entity';
import { LeadsService } from '../leads/leads.service';
import { assertLeadAccess, canAccessLead, ownerScope } from '../leads/lead-access';
import { lockProperty } from '../viewings/booking-rules';
import { N8nService } from '../n8n/n8n.service';
import { ArchiveMode, ContractArchiveService } from './archive/contract-archive.service';
import { buildContractPdf } from './archive/contract-pdf';
import type { AuthUser } from '../auth/auth.types';

const SIGN_VALID_DAYS = 7;
// Hợp đồng ở bước soạn quá thời gian này mới cho gọi n8n soạn lại
const REDRAFT_AFTER_SECONDS = 60;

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

  // Hợp đồng bị từ chối / hết hạn: trả căn về AVAILABLE nếu căn vẫn đang giữ cọc và không còn hợp đồng nào khác
  private async releaseProperty(propertyId: number): Promise<void> {
    await this.propertyRepository.query(
      `UPDATE properties SET status = 'AVAILABLE'
        WHERE id = $1 AND status = 'RESERVED'
          AND NOT EXISTS (SELECT 1 FROM contracts WHERE property_id = $1 AND status = ANY($2))`,
      [propertyId, ACTIVE_CONTRACT_STATUSES],
    );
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
    const active = await this.contractRepository
      .createQueryBuilder('c')
      .where('c.lead_id = :id AND c.status NOT IN (:...done)', { id: lead.id, done: ['REJECTED', 'EXPIRED'] })
      .getCount();
    if (active > 0) throw new ConflictException('Khách này đã có hợp đồng đang xử lý');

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
    if (agreedPrice !== null && dto.depositAmount > agreedPrice) {
      throw new BadRequestException('Tiền đặt cọc không được lớn hơn giá thoả thuận');
    }
    if (agreedPrice === null && dto.depositAmount > Number(property.price)) {
      throw new BadRequestException('Tiền đặt cọc không được lớn hơn giá căn nhà');
    }

    // Mỗi căn chỉ một hợp đồng còn hiệu lực. Kiểm tra + tạo + giữ căn trong một transaction;
    // chỉ mục uq_contracts_active_property chặn nốt trường hợp hai người bấm cùng lúc.
    let contract: Contract;
    try {
      contract = await this.contractRepository.manager.transaction(async (em) => {
        await lockProperty(em, property.id);
        // Serialize against feedback outcomes which may close the client or book another viewing.
        const currentLead = await em.findOne(Lead, { where: { id: lead.id }, lock: { mode: 'pessimistic_write' } });
        if (currentLead) assertLeadAccess(currentLead, user);
        if (!currentLead || currentLead.status !== 'VIEWED') throw new ConflictException('Khách vừa thay đổi trạng thái, hãy tải lại trước khi lập hợp đồng');
        if (await em.getRepository(Viewing).existsBy({ leadId: lead.id, status: 'NEW' }))
          throw new ConflictException('Khách đang có lịch xem chờ xử lý');
        await this.assertNoActiveContract(em, property.id, user);
        const current = await em.findOne(Property, { where: { id: property.id } });
        if (!current || current.status !== 'AVAILABLE') {
          throw new BadRequestException('Căn này đang ẩn hoặc không còn mở bán, không lập hợp đồng được');
        }
        const saved = await em.save(
          em.create(Contract, {
            leadId: lead.id,
            propertyId: property.id,
            depositAmount: dto.depositAmount,
            propertyPrice: Number(property.price),
            agreedPrice,
            status: 'DRAFTING',
            createdBy: user.name,
          }),
        );
        await em.update(Property, property.id, { status: 'RESERVED' });
        return saved;
      });
    } catch (err: any) {
      if (err?.code === '23505' && String(err?.constraint ?? err?.driverError?.constraint) === ACTIVE_CONTRACT_INDEX) {
        throw new ConflictException('Căn này vừa có hợp đồng khác được tạo, vui lòng tải lại trang');
      }
      throw err;
    }

    await this.leadsService.updateStatus(lead.id, { status: 'DEPOSIT', note: `Tạo hợp đồng #${contract.id} (bởi ${user.name})` });
    await this.leadsService.addEvent(lead.id, { type: 'CONTRACT_CREATED', note: `Hợp đồng #${contract.id}, cọc ${dto.depositAmount.toLocaleString('vi-VN')} đ (bởi ${user.name})` });
    if (agreedPrice !== null) {
      const vnd = (n: number) => `${Number(n).toLocaleString('vi-VN')} đ`;
      await this.leadsService.addEvent(lead.id, {
        type: 'CONTRACT_PRICE_AGREED',
        note: `Hợp đồng #${contract.id}: giá thoả thuận ${vnd(agreedPrice)}, giá niêm yết ${vnd(Number(property.price))} (bởi ${user.name})`,
      });
    }
    await this.leadsService.addEvent(lead.id, { type: 'PROPERTY_RESERVED', note: `Căn "${property.name}" chuyển sang đang giữ cọc` });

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
    const base = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    return {
      ...rest,
      // Chỉ nhân viên đăng nhập mới thấy link ký (để hỗ trợ khách khi cần)
      signUrl: signToken && contract.status === 'SENT' ? `${base}/ky/${signToken}` : null,
      archive: await this.archiveService.summary(contract),
      lead: lead ? { id: lead.id, name: lead.name, email: lead.email, phone: lead.phone } : null,
      property,
    };
  }

  // ---- Quản lý duyệt hoặc từ chối: bấm link của lần chạy n8n đang chờ ----

  private async resumeApproval(id: number, action: string, extra: Record<string, string> = {}): Promise<void> {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    if (contract.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
    }
    if (!contract.resumeUrl) throw new BadRequestException('Hợp đồng chưa có bản nháp từ n8n');
    try {
      await this.n8nService.resume(contract.resumeUrl, action, extra);
    } catch (err: any) {
      const status = err?.response?.status;
      if ([401, 403, 404, 409, 410].includes(status)) {
        throw new ConflictException('Hợp đồng đã quá hạn duyệt, hãy tạo lại hợp đồng mới');
      }
      throw new BadGatewayException(`n8n báo lỗi: ${err?.message ?? status}`);
    }
  }

  async approve(id: number, user: AuthUser): Promise<{ ok: true }> {
    await this.contractRepository.update(id, { approvedBy: user.name });
    await this.resumeApproval(id, 'approve');
    return { ok: true };
  }

  async reject(id: number, reason: string, user: AuthUser): Promise<{ ok: true }> {
    await this.resumeApproval(id, 'reject', { reason: `${reason} (bởi ${user.name})` });
    return { ok: true };
  }

  // Quản lý xác nhận đã nhận tiền cọc (sau khi khách ký)
  // Lưu bản đã ký thành PDF (FE-49). 'auto' cho luồng 3 (webhook): bản lưu hỏng thì 409; 'restore' cho nút
  // "Lưu lại bản đã ký" của quản lý: phục hồi có dấu vết. Chưa ký thì 409 trước khi tốn công dựng PDF.
  async archiveSigned(id: number, mode: ArchiveMode, actor?: AuthUser) {
    const contract = await this.findWithSecrets({ id });
    if (!contract) throw new NotFoundException(`Contract with id ${id} not found`);
    if (contract.status !== 'SIGNED') throw new ConflictException('Hợp đồng chưa ký, không lưu trữ được');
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

  async markDepositReceived(id: number, user: AuthUser) {
    const contract = await this.findOneOrFail(id);
    if (contract.status !== 'SIGNED') {
      throw new BadRequestException('Chỉ xác nhận nhận cọc được khi hợp đồng đã ký');
    }
    if (contract.depositReceivedAt) throw new ConflictException('Hợp đồng này đã được xác nhận nhận cọc rồi');
    await this.contractRepository.update(id, { depositReceivedAt: new Date(), depositReceivedBy: user.name });
    await this.leadsService.addEvent(contract.leadId, {
      type: 'DEPOSIT_RECEIVED',
      note: `Đã nhận tiền cọc ${Number(contract.depositAmount).toLocaleString('vi-VN')} đ của hợp đồng #${id} (bởi ${user.name})`,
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
    const reason = `Huỷ khi chưa soạn xong (bởi ${user.name})`;
    const changed: unknown[] = await this.contractRepository.query(
      `UPDATE contracts SET status = 'REJECTED', reject_reason = $2, updated_at = now()
        WHERE id = $1 AND status = 'DRAFTING' RETURNING id`,
      [id, reason],
    );
    const rows = Array.isArray(changed[0]) ? (changed[0] as unknown[]) : changed;
    if (rows.length === 0) throw new ConflictException('Hợp đồng vừa có bản nháp, hãy tải lại trang');
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_REJECTED', note: `Hợp đồng #${id} bị huỷ: ${reason}` });
    await this.rollbackLead(contract.leadId, `Hợp đồng #${id} bị huỷ khi chưa soạn xong`);
    await this.releaseProperty(contract.propertyId);
    return { ok: true };
  }

  // ---- n8n gọi vào ----

  // Bản nháp xong: lưu nội dung và link để chờ duyệt
  async saveDraft(id: number, dto: DraftContractDto): Promise<Contract> {
    const contract = await this.findOneOrFail(id);
    if (contract.status !== 'DRAFTING') throw new BadRequestException('Hợp đồng đã có bản nháp');
    contract.title = dto.title;
    contract.content = dto.content;
    contract.aiReview = dto.aiReview;
    contract.resumeUrl = dto.resumeUrl;
    contract.status = 'PENDING_APPROVAL';
    const saved = await this.contractRepository.save(contract);
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_DRAFTED', note: `Hợp đồng #${id} đã soạn xong, chờ quản lý duyệt` });
    return saved;
  }

  // Quản lý đã duyệt: cấp link ký cho khách (hạn 7 ngày).
  // Idempotent: nếu hợp đồng đã ở trạng thái SENT với liên kết còn hiệu lực (thử gửi lại sau lỗi gửi rõ ràng), dùng lại cùng liên kết.
  async issueToken(id: number): Promise<{ token: string; signUrl: string; expiresAt: Date; reused?: boolean }> {
    const contract = await this.findOneOrFail(id);
    const base = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    if (
      contract.status === 'SENT' &&
      contract.signToken &&
      contract.expiresAt &&
      contract.expiresAt.getTime() > Date.now()
    ) {
      return {
        token: contract.signToken,
        signUrl: `${base}/ky/${contract.signToken}`,
        expiresAt: contract.expiresAt,
        reused: true,
      };
    }
    if (contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + SIGN_VALID_DAYS * 86400000);
    contract.signToken = token;
    contract.expiresAt = expiresAt;
    contract.status = 'SENT';
    contract.approvedBy = contract.approvedBy ?? 'Quản lý (qua email)';
    await this.contractRepository.save(contract);
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_SENT', note: `Hợp đồng #${id} đã được duyệt (${contract.approvedBy}) và gửi khách ký` });
    return { token, signUrl: `${base}/ky/${token}`, expiresAt, reused: false };
  }

  // Luồng 3 đọc lại trạng thái hợp đồng mới nhất trước khi nhắc ký hoặc xử lý hết hạn (harden-core-n8n-workflows 3.3).
  async getL3State(id: number) {
    const contract = await this.findOneOrFail(id);
    const lead = await this.leadRepository.findOne({ where: { id: contract.leadId } });
    const property = await this.propertyRepository.findOne({ where: { id: contract.propertyId } });
    const base = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const now = Date.now();
    const linkExpired = contract.expiresAt !== null && contract.expiresAt.getTime() <= now;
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
      canRemind: contract.status === 'SENT' && !linkExpired && !!contract.signToken,
      shouldExpire: contract.status === 'SENT' && linkExpired,
      isSigned: contract.status === 'SIGNED',
      signUrl: contract.status === 'SENT' && contract.signToken && !linkExpired ? `${base}/ky/${contract.signToken}` : null,
      lead: lead ? { id: lead.id, name: lead.name, email: lead.email, phone: lead.phone, status: lead.status } : null,
      property: property ? { id: property.id, name: property.name, address: property.address, status: property.status } : null,
    };
  }

  private async rollbackLead(leadId: number, note: string): Promise<void> {
    const lead = await this.leadsService.findOne(leadId);
    if (lead.status === 'DEPOSIT') await this.leadsService.updateStatus(leadId, { status: 'VIEWED', note });
  }

  async markRejected(id: number, reason: string): Promise<Contract> {
    const contract = await this.findOneOrFail(id);
    if (contract.status !== 'PENDING_APPROVAL') throw new BadRequestException('Hợp đồng không ở trạng thái chờ duyệt');
    contract.status = 'REJECTED';
    contract.rejectReason = reason;
    const saved = await this.contractRepository.save(contract);
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_REJECTED', note: `Hợp đồng #${id} bị từ chối: ${reason}` });
    await this.rollbackLead(contract.leadId, `Hợp đồng #${id} bị từ chối`);
    await this.releaseProperty(contract.propertyId);
    return saved;
  }

  async markExpired(id: number, reason?: string): Promise<Contract> {
    const contract = await this.findOneOrFail(id);
    if (contract.status === 'SIGNED') {
      throw new ConflictException('Hợp đồng đã được ký, không thể đánh dấu hết hạn');
    }
    if (contract.status !== 'PENDING_APPROVAL' && contract.status !== 'SENT') {
      throw new BadRequestException('Hợp đồng không còn ở trạng thái có thể hết hạn');
    }
    const wasSent = contract.status === 'SENT';
    contract.status = 'EXPIRED';
    contract.rejectReason = reason ?? (wasSent ? 'Khách không ký trong thời hạn' : 'Quá hạn chờ duyệt');
    const saved = await this.contractRepository.save(contract);
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_EXPIRED', note: `Hợp đồng #${id} hết hạn: ${contract.rejectReason}` });
    await this.rollbackLead(contract.leadId, `Hợp đồng #${id} hết hạn`);
    await this.releaseProperty(contract.propertyId);
    return saved;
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
      signature: contract.status === 'SIGNED' ? contract.signature : null,
    };
  }

  async sign(token: string, dto: SignContractDto, ip: string): Promise<{ ok: true }> {
    const contract = await this.findByTokenOrFail(token);
    if (contract.status === 'SIGNED') throw new ConflictException('Hợp đồng này đã được ký rồi');
    if (contract.status !== 'SENT') throw new BadRequestException('Hợp đồng này không còn có thể ký');
    if (contract.expiresAt && contract.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Liên kết ký đã hết hạn');
    }

    contract.signerName = dto.signerName;
    contract.signature = dto.signature;
    contract.signedAt = new Date();
    contract.signedIp = ip.slice(0, 64);
    contract.status = 'SIGNED';
    await this.contractRepository.save(contract);

    await this.leadsService.updateStatus(contract.leadId, { status: 'SIGNED', note: `Khách ký hợp đồng #${contract.id}` });
    await this.leadsService.addEvent(contract.leadId, { type: 'CONTRACT_SIGNED', note: `Hợp đồng #${contract.id} do ${dto.signerName} ký online` });

    // Báo cho n8n (luồng 3 đang chờ khách ký) gửi email xác nhận. n8n lỗi không làm mất chữ ký đã lưu.
    if (contract.resumeUrl) {
      this.n8nService
        .resume(contract.resumeUrl, 'signed')
        .catch((err) => this.logger.error(`Không báo được n8n hợp đồng ${contract.id} đã ký: ${err.message}`));
    }
    return { ok: true };
  }
}
