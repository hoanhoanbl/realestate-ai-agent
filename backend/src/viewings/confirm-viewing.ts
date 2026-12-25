import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { assertLeadAccess } from '../leads/lead-access';
import { buildViewingConfirmationNote } from '../leads/lead.constants';
import { Property } from '../properties/entities/property.entity';
import { assertSaleFreeForApproval, lockProperty } from './booking-rules';
import { Viewing } from './entities/viewing.entity';
import { staffLinkRefusal } from './staff-link';

export const REASSIGNED_LINK_MESSAGE =
  'Khách này đã được chuyển cho người khác phụ trách nên liên kết không còn dùng được. Người đang phụ trách duyệt trên trang quản trị.';

// Link cấp trước khi có trường người phụ trách (assigneeId trống) vẫn dùng được tới giờ hẹn.
export function linkReassigned(assigneeId: number | undefined, lead: { assignedUserId: number | null }): boolean {
  return assigneeId !== undefined && assigneeId !== (lead.assignedUserId ?? 0);
}

// Chốt lịch xem (NEW -> CONFIRMED) trong một transaction, không phụ thuộc thư gửi khách có đi được hay không.
// user: duyệt trên web (kiểm quyền). link: duyệt bằng link trong thông báo, không biết ai bấm.
export async function confirmViewing(
  db: EntityManager,
  input: { leadId: number; user: AuthUser } | { leadId: number; link: { viewingId: number; assigneeId?: number } },
): Promise<{ lead: Lead; viewing: Viewing }> {
  const user = 'user' in input ? input.user : null;
  const link = 'link' in input ? input.link : null;
  const { leadId } = input;
  const open = await db.findOne(Viewing, {
    where: link ? { id: link.viewingId, leadId } : { leadId, status: 'NEW' },
    order: { id: 'DESC' },
  });
  return db.transaction(async (em) => {
    if (open) await lockProperty(em, open.propertyId);
    const lead = await em.findOne(Lead, { where: { id: leadId }, lock: { mode: 'pessimistic_write' } });
    if (!lead) throw new NotFoundException(`Lead with id ${leadId} not found`);
    if (user) assertLeadAccess(lead, user);
    if (link && linkReassigned(link.assigneeId, lead)) throw new BadRequestException(REASSIGNED_LINK_MESSAGE);
    if (!open) throw new BadRequestException('Khách chưa có lịch xem đang chờ duyệt. Hãy đặt lịch xem cho khách trước.');
    const viewing = await em.findOneOrFail(Viewing, { where: { id: open.id }, lock: { mode: 'pessimistic_write' } });
    const latest = await em.findOne(Viewing, { where: { leadId }, order: { id: 'DESC' } });
    const property = await em.findOne(Property, { where: { id: viewing.propertyId } });
    const refusal = staffLinkRefusal({
      action: 'approve',
      leadStatus: lead.status,
      automationStatus: lead.automationStatus,
      requestedAt: viewing.createdAt ?? null,
      viewingStatus: viewing.status,
      viewingTime: viewing.viewingTime,
      isOpenViewing: latest?.id === viewing.id,
      propertyStatus: property?.status ?? null,
    });
    if (refusal) throw new BadRequestException(refusal);
    // FE-53: sale phụ trách bận ở căn khác trong 90 phút thì không chốt được, kể cả quản lý duyệt thay
    await assertSaleFreeForApproval(em, leadId);

    lead.status = 'CONFIRMED';
    lead.approvalUrl = null;
    if (!lead.firstResponseAt && (user || lead.assignedUserId)) lead.firstResponseAt = new Date();
    await em.save(lead);
    const key = `(${buildViewingConfirmationNote(viewing.id, viewing.viewingTime)})`;
    const how = user ? `Duyệt lịch từ web admin bởi ${user.name}` : 'Duyệt lịch qua link trong thông báo';
    await em.getRepository(LeadEvent).save([
      { leadId, actorUserId: user?.id ?? null, type: 'STATUS_CHANGED', note: `NEW -> CONFIRMED: ${how}` },
      { leadId, actorUserId: user?.id ?? null, type: 'APPROVED', note: `${how} ${key}` },
    ]);
    return { lead, viewing };
  });
}
