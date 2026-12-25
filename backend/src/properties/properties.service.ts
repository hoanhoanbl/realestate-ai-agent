import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Property } from './entities/property.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { N8nService } from '../n8n/n8n.service';
import { lockProperty } from '../viewings/booking-rules';
import { cancelViewingsOfSoldProperty, countOpenViewings, type CancelledViewing } from '../viewings/property-viewings';
import type { AuthUser } from '../auth/auth.types';
import { CreatePropertyDto, UpdatePropertyDto } from './dto/create-property.dto';
import { SearchPropertyDto } from './dto/search-property.dto';
import { SAMPLE_PROPERTIES } from './sample-properties';

export type PropertyListItem = Omit<Property, 'images' | 'panoramas'> & {
  imageCount: number;
  panoramaCount: number;
};

export function toListItem(p: Property): PropertyListItem {
  const { images, panoramas, ...rest } = p;
  return { ...rest, imageCount: images?.length ?? 0, panoramaCount: panoramas?.length ?? 0 };
}

interface ActiveContract {
  id: number;
  status: string;
  lead_id: number;
  deposit_received_at: Date | null;
}

// Vì sao chưa đánh dấu "Đã bán" được; null = bán được. Dùng cho cả API đổi trạng thái và nút trên trang Quản lý nhà
function sellBlockedReason(propertyStatus: string, contract: Pick<ActiveContract, 'status' | 'deposit_received_at'> | undefined): string | null {
  if (propertyStatus !== 'RESERVED' || contract?.status !== 'SIGNED') {
    return 'Chỉ đánh dấu "đã bán" được khi căn đang giữ cọc và hợp đồng đã ký';
  }
  if (!contract.deposit_received_at) return 'Quản lý cần xác nhận đã nhận tiền cọc trước khi đánh dấu "đã bán"';
  return null;
}

// Tên, địa chỉ, diện tích có trong hợp đồng; bản PDF dựng từ dữ liệu hiện tại của căn nên phải khớp với bản khách ký
const CONTRACT_TEXT_STATUSES = ['PENDING_APPROVAL', 'SENT', 'SIGNED'];

export type AdminProperty = Property & {
  // Số lịch xem đang chờ, và lý do chưa bấm "Đã bán" được (null = bấm được)
  openViewings: number;
  sellBlockedReason: string | null;
};
export type UpdatedProperty = Property & { openViewings?: number; cancelledViewings?: number };

@Injectable()
export class PropertiesService implements OnModuleInit {
  private readonly logger = new Logger(PropertiesService.name);

  constructor(
    @InjectRepository(Property)
    private readonly propertyRepository: Repository<Property>,
    private readonly n8nService: N8nService,
  ) {}

  async onModuleInit() {
    await this.seedProperties();
    await this.backfillReserved();
  }

  // Căn đã có hợp đồng còn hiệu lực từ trước khi có trạng thái RESERVED: chuyển sang RESERVED (chạy lại nhiều lần không sao)
  private async backfillReserved() {
    try {
      const rows: { id: number }[] = await this.propertyRepository.query(
        `UPDATE properties p SET status = 'RESERVED'
          WHERE p.status = 'AVAILABLE'
            AND EXISTS (SELECT 1 FROM contracts c WHERE c.property_id = p.id
                         AND c.status IN ('DRAFTING', 'PENDING_APPROVAL', 'SENT', 'SIGNED'))
          RETURNING p.id`,
      );
      const ids = Array.isArray(rows[0]) ? (rows[0] as { id: number }[]) : rows;
      if (ids.length > 0) this.logger.log(`Marked ${ids.length} properties with active contracts as RESERVED.`);
    } catch (error: any) {
      this.logger.warn(`Reserved backfill skipped: ${error.message}`);
    }
  }

  async seedProperties() {
    try {
      const count = await this.propertyRepository.count();
      if (count === 0) {
        this.logger.log('Seeding 10 initial properties...');
        await this.propertyRepository.save(
          this.propertyRepository.create(SAMPLE_PROPERTIES.map(({ legacyDescription: _old, ...p }) => p)),
        );
        this.logger.log('Successfully seeded 10 properties.');
        return;
      }
      await this.backfillSampleDetails();
      await this.backfillSamplePanoramas();
      await this.backfillSampleExtras();
    } catch (error: any) {
      this.logger.warn(`Property seeding skipped or failed: ${error.message}`);
    }
  }

  // DB tạo trước khi có cột ảnh/mô tả: điền bù cho 10 căn mẫu theo tên.
  // Chỉ điền căn còn trống cả hai ô, để quản lý cố ý xoá một ô thì lần khởi động sau không bị điền lại.
  private async backfillSampleDetails() {
    let filled = 0;
    for (const sample of SAMPLE_PROPERTIES) {
      const result = await this.propertyRepository
        .createQueryBuilder()
        .update(Property)
        .set({ imageUrl: sample.imageUrl, description: sample.description })
        .where('name = :name AND image_url IS NULL AND description IS NULL', { name: sample.name })
        .execute();
      filled += result.affected ?? 0;
    }
    if (filled > 0) this.logger.log(`Backfilled image and description for ${filled} sample properties.`);
  }

  // DB tạo trước khi có cột panoramas: điền phòng 360° mẫu theo tên.
  // Chỉ điền căn còn null; quản lý xoá hết phòng thì lưu [] nên không bị điền lại.
  private async backfillSamplePanoramas() {
    let filled = 0;
    for (const sample of SAMPLE_PROPERTIES) {
      if (!sample.panoramas) continue;
      const result = await this.propertyRepository
        .createQueryBuilder()
        .update(Property)
        .set({ panoramas: sample.panoramas })
        .where('name = :name AND panoramas IS NULL', { name: sample.name })
        .execute();
      filled += result.affected ?? 0;
    }
    if (filled > 0) this.logger.log(`Backfilled 360° rooms for ${filled} sample properties.`);
  }

  // DB tạo trước FE-31: điền thông tin chi tiết, ảnh thêm, tiện ích, nội thất, dịch vụ xung quanh cho căn mẫu theo tên.
  // Chỉ điền căn có cả bốn mảng còn null (chưa từng lưu bằng form mới; form luôn gửi mảng, kể cả rỗng).
  // Mô tả chỉ thay khi vẫn còn đúng bản mẫu cũ, để không đè lên mô tả quản lý đã sửa.
  private async backfillSampleExtras() {
    let filled = 0;
    for (const s of SAMPLE_PROPERTIES) {
      const result = await this.propertyRepository
        .createQueryBuilder()
        .update(Property)
        .set({
          bedrooms: s.bedrooms ?? null,
          bathrooms: s.bathrooms ?? null,
          floors: s.floors ?? null,
          landArea: s.landArea ?? null,
          floorArea: s.floorArea ?? null,
          roadWidth: s.roadWidth ?? null,
          direction: s.direction ?? null,
          legalStatus: s.legalStatus ?? null,
          furnishing: s.furnishing ?? null,
          occupancy: s.occupancy ?? null,
          images: s.images ?? [],
          features: s.features ?? [],
          furniture: s.furniture ?? [],
          nearby: s.nearby ?? [],
        })
        .where(
          'name = :name AND images IS NULL AND features IS NULL AND furniture IS NULL AND nearby IS NULL',
          { name: s.name },
        )
        .execute();
      if ((result.affected ?? 0) > 0 && s.legacyDescription) {
        await this.propertyRepository
          .createQueryBuilder()
          .update(Property)
          .set({ description: s.description })
          .where('name = :name AND description = :old', { name: s.name, old: s.legacyDescription })
          .execute();
      }
      filled += result.affected ?? 0;
    }
    if (filled > 0) this.logger.log(`Backfilled details for ${filled} sample properties.`);
  }

  // Công khai: không trả các căn đã ẩn hoặc đã bán (căn đang giữ cọc vẫn hiện, kèm nhãn). Bộ lọc để trống thì trả hết như trước.
  // Bản gọn cho danh sách: bỏ link ảnh thêm và link 360° (tool "Tìm nhà" của luồng 6 đưa nguyên kết quả cho AI), thay bằng số lượng
  async findAll(filter: SearchPropertyDto = {}): Promise<PropertyListItem[]> {
    const qb = this.propertyRepository
      .createQueryBuilder('p')
      .where('p.status NOT IN (:...hidden)', { hidden: ['HIDDEN', 'SOLD'] });

    if (filter.q) {
      // thoát ký tự đặc biệt của LIKE để "50%" không khớp mọi thứ
      const like = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      qb.andWhere('(p.name ILIKE :like OR p.address ILIKE :like)', { like });
    }
    if (filter.minPrice !== undefined) qb.andWhere('p.price >= :minPrice', { minPrice: filter.minPrice });
    if (filter.maxPrice !== undefined) qb.andWhere('p.price <= :maxPrice', { maxPrice: filter.maxPrice });
    if (filter.minArea !== undefined) qb.andWhere('p.area >= :minArea', { minArea: filter.minArea });
    if (filter.type) qb.andWhere('p.type = :type', { type: filter.type });

    qb.orderBy('p.id', 'ASC');
    if (filter.limit) qb.take(filter.limit);
    return (await qb.getMany()).map(toListItem);
  }

  async findAllAdmin(): Promise<AdminProperty[]> {
    const properties = await this.propertyRepository.find({ order: { id: 'ASC' } });
    const rows: { id: number; open_viewings: number; status: string | null; deposit_received_at: Date | null }[] =
      await this.propertyRepository.query(
        `SELECT p.id, c.status, c.deposit_received_at,
                (SELECT count(*)::int FROM viewings v JOIN leads l ON l.id = v.lead_id
                  WHERE v.property_id = p.id AND v.status = 'NEW' AND l.status IN ('NEW', 'CONFIRMED')) AS open_viewings
           FROM properties p
           LEFT JOIN contracts c ON c.property_id = p.id AND c.status IN ('DRAFTING', 'PENDING_APPROVAL', 'SENT', 'SIGNED')`,
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return properties.map((p) => {
      const r = byId.get(p.id);
      return {
        ...p,
        openViewings: r?.open_viewings ?? 0,
        sellBlockedReason: sellBlockedReason(p.status, r?.status ? { status: r.status, deposit_received_at: r.deposit_received_at } : undefined),
      };
    });
  }

  create(dto: CreatePropertyDto): Promise<Property> {
    if (dto.status === 'SOLD') throw new BadRequestException('Căn mới chỉ được là AVAILABLE hoặc HIDDEN');
    return this.propertyRepository.save(
      this.propertyRepository.create({ ...dto, status: dto.status ?? 'AVAILABLE' }),
    );
  }

  // Luôn khoá theo căn (chung khoá với tạo hợp đồng, đặt lịch) và chỉ ghi cột được gửi, để lần sửa thông tin
  // không đè trạng thái RESERVED vừa được hợp đồng đặt.
  async update(id: number, dto: UpdatePropertyDto, user?: AuthUser): Promise<UpdatedProperty> {
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) as Partial<Property>;
    const result = await this.propertyRepository.manager.transaction(async (em) => {
      await lockProperty(em, id);
      const property = await em.findOne(Property, { where: { id } });
      if (!property) throw new NotFoundException(`Property with id ${id} not found`);
      const contract = await this.activeContract(em, id);
      this.assertContractText(property, changes, contract);
      const next = changes.status !== undefined && changes.status !== property.status ? changes.status : null;
      if (next !== null) this.assertStatusChange(property, next, contract);

      if (Object.keys(changes).length > 0) await em.update(Property, id, changes);
      let cancelled: CancelledViewing[] = [];
      if (next === 'SOLD') {
        await em.getRepository(LeadEvent).save({
          leadId: contract!.lead_id, type: 'PROPERTY_SOLD', actorUserId: user?.id ?? null,
          note: `Căn "${property.name}" đã bán${user ? ` (bởi ${user.name})` : ''}`,
        });
        cancelled = await cancelViewingsOfSoldProperty(em, property, contract!.lead_id, user);
      }
      const saved = (await em.findOne(Property, { where: { id } })) as Property;
      return { saved, next, cancelled, openViewings: next === 'HIDDEN' ? await countOpenViewings(em, id) : 0 };
    });
    if (result.next === 'SOLD') {
      await Promise.all(result.cancelled.map((v) => this.tellSold(result.saved, v)));
      return { ...result.saved, cancelledViewings: result.cancelled.length };
    }
    return result.next === 'HIDDEN' ? { ...result.saved, openViewings: result.openViewings } : result.saved;
  }

  // Báo khách bị huỷ lịch và sale phụ trách. notify* không ném lỗi: việc bán căn đã xong.
  private async tellSold(property: Property, v: CancelledViewing): Promise<void> {
    const base = (process.env.PUBLIC_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const when = v.viewingTime ? new Date(v.viewingTime).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : null;
    const email = v.email?.trim();
    const told = !!email && (await this.n8nService.notifyCustomer({
      to: email,
      name: v.name,
      subject: 'Căn nhà anh/chị hẹn xem đã bán',
      lines: [
        `Căn "${property.name}" vừa được bán nên lịch xem${when ? ` lúc ${when}` : ''} của anh/chị đã được huỷ. Xin lỗi vì sự bất tiện này.`,
        'Mời anh/chị xem các căn khác đang mở bán. Nhân viên phụ trách cũng sẽ liên hệ để gợi ý căn phù hợp.',
      ],
      action: { label: 'Xem các căn khác', url: `${base}/` },
    }));
    await this.n8nService.notifyStaff({
      assigneeId: v.assignedUserId,
      leadId: v.leadId,
      title: 'Căn đã bán, lịch xem của khách đã huỷ',
      message: `Căn "${property.name}"${when ? `, lịch xem ${when}` : ''}.`,
      note: told
        ? 'Khách đã được gửi thư mời xem căn khác.'
        : `${email ? 'Chưa gửi được thư cho khách' : 'Khách không có email'}, hãy gọi ${v.phone} báo lịch đã huỷ và mời xem căn khác.`,
      fields: [
        { label: 'Khách', value: v.name },
        { label: 'Điện thoại', value: v.phone },
      ],
      actions: [{ label: 'Mở hồ sơ khách', url: `${base}/admin/leads/${v.leadId}` }],
    });
  }

  private async activeContract(em: EntityManager, propertyId: number): Promise<ActiveContract | undefined> {
    const rows: ActiveContract[] = await em.query(
      `SELECT id, status, lead_id, deposit_received_at FROM contracts
        WHERE property_id = $1 AND status IN ('DRAFTING', 'PENDING_APPROVAL', 'SENT', 'SIGNED')
        ORDER BY id DESC LIMIT 1`,
      [propertyId],
    );
    return rows[0];
  }

  // Form luôn gửi đủ tên, địa chỉ, diện tích nên chỉ chặn khi giá trị thật sự khác
  private assertContractText(property: Property, changes: Partial<Property>, contract: ActiveContract | undefined): void {
    if (!contract || !CONTRACT_TEXT_STATUSES.includes(contract.status)) return;
    const differs =
      (changes.name !== undefined && changes.name !== property.name) ||
      (changes.address !== undefined && changes.address !== property.address) ||
      (changes.area !== undefined && Number(changes.area) !== Number(property.area));
    if (differs) {
      throw new ConflictException(
        `Căn này đang có hợp đồng #${contract.id} (${contract.status}), không đổi tên, địa chỉ hoặc diện tích được vì đã ghi trong hợp đồng`,
      );
    }
  }

  // RESERVED do hợp đồng quyết định: còn hợp đồng hiệu lực thì không hiện lại / ẩn được; chỉ bán khi đã ký và đã nhận cọc.
  private assertStatusChange(property: Property, next: string, contract: ActiveContract | undefined): void {
    if (next === 'SOLD') {
      const blocked = sellBlockedReason(property.status, contract);
      if (blocked) throw new BadRequestException(blocked);
      return;
    }
    if (contract) {
      throw new ConflictException(
        `Căn này đang có hợp đồng #${contract.id} (${contract.status}), không đổi trạng thái được`,
      );
    }
  }

  // Trang khách: căn đã ẩn coi như không có. Căn đã bán vẫn xem được (web ghi "Đã bán", không có form đặt lịch).
  async findOnePublic(id: number): Promise<Property> {
    const property = await this.findOne(id);
    if (property.status === 'HIDDEN') throw new NotFoundException(`Property with id ${id} not found`);
    return property;
  }

  async findOne(id: number): Promise<Property> {
    const property = await this.propertyRepository.findOne({
      where: { id },
    });

    if (!property) {
      throw new NotFoundException(`Property with id ${id} not found`);
    }

    return property;
  }
}
