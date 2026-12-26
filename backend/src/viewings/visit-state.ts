import type { EntityManager } from 'typeorm';
import { automationBlocksApproval } from '../leads/automation-gate';
import type { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { buildViewingConfirmationNote } from '../leads/lead.constants';
import type { Viewing } from './entities/viewing.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';

export interface VisitState {
  // Nút Duyệt còn phải chờ AI chấm điểm (hết hiệu lực sau 10 phút)
  approvalBlocked: boolean;
  // Thư chốt lịch / báo giờ mới cho giờ hẹn hiện tại. null: chưa có kết quả
  confirmationMail: 'SENT' | 'FAILED' | null;
  // Khách đang xin đổi giờ mà chưa ai xử lý
  rescheduleRequest: { note: string | null; dueAt: Date; requestedAt: Date } | null;
}

// Phần của buổi xem đang mở mà trang chi tiết khách cần để hiện đúng việc phải làm
export async function visitState(em: EntityManager, lead: Lead, viewing: Viewing | null): Promise<VisitState> {
  const none: VisitState = { approvalBlocked: false, confirmationMail: null, rescheduleRequest: null };
  if (!viewing || viewing.status !== 'NEW' || !viewing.viewingTime) return none;
  const key = buildViewingConfirmationNote(viewing.id, viewing.viewingTime);
  const last = await em
    .getRepository(LeadEvent)
    .createQueryBuilder('e')
    .where('e.lead_id = :leadId', { leadId: lead.id })
    .andWhere(
      `((e.type = 'VIEWING_CONFIRMATION_SENT' AND e.note = :key) OR (e.type = 'VIEWING_CONFIRMATION_FAILED' AND e.note LIKE :failed))`,
      { key, failed: `${key};%` },
    )
    .orderBy('e.id', 'DESC')
    .getOne();
  const task = em.connection.hasMetadata(ViewingRescheduleTask)
    ? await em.getRepository(ViewingRescheduleTask).findOneBy({ viewingId: viewing.id, status: 'OPEN' })
    : null;
  return {
    approvalBlocked: automationBlocksApproval({ automationStatus: lead.automationStatus, since: viewing.createdAt ?? null }, new Date()),
    confirmationMail: !last ? null : last.type === 'VIEWING_CONFIRMATION_SENT' ? 'SENT' : 'FAILED',
    rescheduleRequest: task && { note: task.note, dueAt: task.dueAt, requestedAt: task.lastRequestedAt },
  };
}
