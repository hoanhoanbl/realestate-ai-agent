import type { EntityManager } from 'typeorm';
import { ACTIVE_CONTRACT_STATUSES } from '../contracts/entities/contract.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Lead } from '../leads/entities/lead.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { Viewing } from './entities/viewing.entity';

export interface CancelledViewing {
  leadId: number;
  name: string;
  email: string | null;
  phone: string;
  assignedUserId: number | null;
  viewingTime: Date | null;
}

const fmt = (d: Date) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

// Lịch "đang chờ" của căn: buổi NEW của khách còn NEW/CONFIRMED (cùng định nghĩa với booking-rules.ts)
export async function countOpenViewings(em: EntityManager, propertyId: number): Promise<number> {
  const [{ n }]: { n: number }[] = await em.query(
    `SELECT count(*)::int AS n FROM viewings v JOIN leads l ON l.id = v.lead_id
      WHERE v.property_id = $1 AND v.status = 'NEW' AND l.status IN ('NEW', 'CONFIRMED')`,
    [propertyId],
  );
  return n;
}

// Căn đã bán: huỷ mọi buổi chưa diễn ra của khách khác. Chạy trong transaction bán căn, nơi gọi đã khoá căn
// (lockProperty) nên không có lịch mới chen vào; khách được khoá theo thứ tự id. Trả về để báo tin sau khi commit.
export async function cancelViewingsOfSoldProperty(
  em: EntityManager,
  property: { id: number; name: string },
  buyerLeadId: number,
  actor?: { id: number; name: string },
): Promise<CancelledViewing[]> {
  const rows: { lead_id: number }[] = await em.query(
    `SELECT DISTINCT lead_id FROM viewings WHERE property_id = $1 AND status = 'NEW' AND lead_id <> $2 ORDER BY lead_id`,
    [property.id, buyerLeadId],
  );
  const result: CancelledViewing[] = [];
  for (const { lead_id: leadId } of rows) {
    const lead = await em.findOne(Lead, { where: { id: leadId }, lock: { mode: 'pessimistic_write' } });
    if (!lead) continue;
    // Đọc lại sau khi khoá khách: buổi có thể vừa được điểm danh hoặc huỷ
    const views = await em.find(Viewing, { where: { leadId, propertyId: property.id, status: 'NEW' }, lock: { mode: 'pessimistic_write' } });
    for (const view of views) {
      await em.update(Viewing, view.id, { status: 'CANCELLED' });
      if (em.connection.hasMetadata(ViewingRescheduleTask)) {
        await em.update(ViewingRescheduleTask, { viewingId: view.id, status: 'OPEN' }, {
          status: 'CANCELLED', resolvedAt: new Date(), resolvedBy: actor?.name ?? 'Hệ thống', resolutionNote: 'Căn đã bán',
        });
      }
      const when = view.viewingTime ? `, huỷ lịch xem ${fmt(view.viewingTime)}` : '';
      await em.getRepository(LeadEvent).save({ leadId, actorUserId: actor?.id ?? null, type: 'VIEWING_CANCELLED', note: `Căn đã bán: "${property.name}"${when}` });
    }
    // Khách đã đóng hoặc đang làm việc khác thì chỉ dọn buổi xem còn sót, không đổi trạng thái và không gửi thư
    if (views.length === 0 || !['NEW', 'CONFIRMED'].includes(lead.status)) continue;

    // Link duyệt cũ có thể đang trỏ tới buổi vừa huỷ; còn buổi khác thì nút Duyệt tự đi đường gọi luồng 1b
    await em.update(Lead, leadId, { approvalUrl: null });
    const [{ busy }]: { busy: boolean }[] = await em.query(
      `SELECT EXISTS (SELECT 1 FROM viewings WHERE lead_id = $1 AND status = 'NEW')
           OR EXISTS (SELECT 1 FROM contracts WHERE lead_id = $1 AND status = ANY($2)) AS busy`,
      [leadId, ACTIVE_CONTRACT_STATUSES],
    );
    if (!busy) {
      const next = (await em.existsBy(Viewing, { leadId, status: 'ATTENDED' })) ? 'VIEWED' : 'CONSULTING';
      await em.update(Lead, leadId, { status: next });
      await em.getRepository(LeadEvent).save({ leadId, actorUserId: actor?.id ?? null, type: 'STATUS_CHANGED', note: `${lead.status} -> ${next}: Căn đã bán` });
    }
    result.push({
      leadId, name: lead.name, email: lead.email, phone: lead.phone, assignedUserId: lead.assignedUserId,
      viewingTime: views[0].viewingTime ?? null,
    });
  }
  return result;
}
