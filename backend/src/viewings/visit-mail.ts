import type { EntityManager } from 'typeorm';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { buildViewingConfirmationNote } from '../leads/lead.constants';
import type { N8nService } from '../n8n/n8n.service';

export type VisitMailEvent = 'approved' | 'rescheduled' | 'reschedule_requested';
// SENDING: luồng 1b đã nhận việc gửi thư. NO_EMAIL, FAILED: khách không có thư, sale phải gọi báo.
export type VisitMail = 'SENDING' | 'NO_EMAIL' | 'FAILED';

// Lỗi chắc chắn máy chủ thư chưa nhận thư: không kết nối được, sai tài khoản, hoặc bị từ chối bằng mã 4xx/5xx.
const NOT_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EDNS|EAUTH|EENVELOPE|EHOSTUNREACH|ENETUNREACH|getaddrinfo|connect ETIMEDOUT|Connection timeout|Greeting never received|Invalid login|Missing credentials|No recipients defined|recipients were rejected|(?:^|\s)[45]\d\d[ -]/i;
// Đứt kết nối giữa chừng: thư có thể đã được nhận
const UNSURE = /ECONNRESET|EPIPE|socket close|socket hang up/i;

export function mailFailurePhase(error: string): 'BEFORE_SEND' | 'AFTER_SEND' {
  return NOT_SENT.test(error) && !UNSURE.test(error) ? 'BEFORE_SEND' : 'AFTER_SEND';
}

// Ghi vào lịch sử khách là thư chốt lịch / báo giờ mới chưa tới. Luồng 2 chỉ dựa vào VIEWING_CONFIRMATION_SENT
// nên khách vẫn nhận thư nhắc lịch. n8n gọi lại cùng một lỗi trong 10 phút thì không ghi thêm.
export async function recordVisitMailFailure(
  em: EntityManager,
  v: { leadId: number; viewingId: number; viewingTime: Date; reason: string },
): Promise<void> {
  const note = `${buildViewingConfirmationNote(v.viewingId, v.viewingTime)};reason=${v.reason.replace(/\s+/g, ' ').slice(0, 300)}`;
  const recent: unknown[] = await em.query(
    `SELECT 1 FROM lead_events WHERE lead_id = $1 AND type = 'VIEWING_CONFIRMATION_FAILED' AND note = $2
        AND created_at > now() - interval '10 minutes' LIMIT 1`,
    [v.leadId, note],
  );
  if (recent.length > 0) return;
  await em.getRepository(LeadEvent).save({ leadId: v.leadId, type: 'VIEWING_CONFIRMATION_FAILED', note });
}

// Nhờ luồng 1b gửi thư cho khách. Gọi SAU khi lịch đã commit: thư lỗi không làm mất việc chốt lịch.
// Khách không có email vẫn gọi 1b, để luồng báo người phụ trách gọi điện.
export async function sendVisitMail(
  em: EntityManager,
  n8n: Pick<N8nService, 'callWebhook'>,
  v: { event: 'approved' | 'rescheduled'; leadId: number; email: string | null; viewingId: number; viewingTime: Date; by: string },
): Promise<VisitMail> {
  try {
    await n8n.callWebhook('viewing-admin-action', { event: v.event, leadId: v.leadId, viewingId: v.viewingId, by: v.by });
  } catch {
    await recordVisitMailFailure(em, { ...v, reason: 'Không gọi được n8n để gửi thư' });
    return 'FAILED';
  }
  return v.email?.trim() ? 'SENDING' : 'NO_EMAIL';
}
