import type { FollowupType } from './followup-task.entity';

export interface FollowupSnapshot {
  status: string; level: string | null; consent_marketing?: boolean;
  created_at: string | Date; viewing_time: string | Date; viewing_status: string;
  property_status?: string | null;
  no_show_at?: string | Date | null;
  has_open_viewing?: boolean;
  rebook_sent?: boolean;
  reminder_sent: boolean; confirmation_covers_reminder?: boolean; has_open_reschedule_request?: boolean;
  feedback_asked: boolean; feedback_asked_at: string | Date | null;
  has_feedback: boolean; nurture_started?: boolean; staff_nudged: boolean; cooling_down: boolean;
  attendance_check_sent: boolean; attendance_check_at: string | Date | null; attendance_escalated: boolean;
  hot_nudged?: boolean; cold_nurture_started?: boolean;
  lost_reason?: string | null; expired_for_schedule?: boolean;
  email?: string | null;
  assigned_user_id?: number | null;
  assigned_at?: string | Date | null; response_due_at?: string | Date | null; first_response_at?: string | Date | null;
}
// Bậc nhắc của luồng 9 (design D4). Ngày 0 là STAFF_NUDGE có sẵn (FE-38), nên bậc bắt đầu từ ngày 1.
export const LADDER_REACH_DAYS = [1, 3, 7];
export const LADDER_QUIET_DAYS = 7;
export const LADDER_STALE_DAYS = 14;
// Chỉ đóng STALE khi đã nhắc sale (REACH/QUIET) sau hoạt động cuối và sale có đủ chừng này ngày để xử lý
export const LADDER_STALE_AFTER_REMINDER_DAYS = 7;
export { isLadderDue } from './ladder-policy';

// Mốc 2 giờ tính từ thao tác của sale, không phải từ giờ hẹn. Không dùng quyền email L9.
export function rebookBlock(s: FollowupSnapshot, now: Date): string | null {
  const marked = s.no_show_at ? new Date(s.no_show_at).getTime() : NaN;
  if (s.viewing_status !== 'NO_SHOW' || !Number.isFinite(marked) || marked > now.getTime())
    return 'Chưa có điểm danh vắng hợp lệ';
  if (s.rebook_sent) return 'Đã gửi thư cho buổi xem này';
  if (now.getTime() - marked > 2 * 3_600_000) return 'Đã quá 2 giờ từ lúc điểm danh vắng';
  if (['LOST', 'DEPOSIT', 'SIGNED'].includes(s.status)) return `Trạng thái khách: ${s.status}`;
  if (s.property_status !== 'AVAILABLE') return 'Căn nhà không còn mở bán';
  if (s.has_open_viewing) return 'Khách đã có lịch xem khác';
  if (!s.email?.trim()) return 'Khách không có email';
  return null;
}

export function isFollowupDue(s: FollowupSnapshot, type: FollowupType, now: Date): boolean {
  if (type === 'STAFF_NUDGE') return !s.cooling_down && ['CONSULTING','NEW','CONFIRMED','VIEWED'].includes(s.status) &&
    !!s.assigned_at && !!s.response_due_at && !s.first_response_at && !s.staff_nudged &&
    new Date(s.response_due_at).getTime() <= now.getTime();
  const elapsed = now.getTime() - new Date(s.viewing_time).getTime();
  if (['REMINDER','FEEDBACK'].includes(type) && !s.email?.trim()) return false;
  const hour = 3_600_000;
  if (!s.viewing_time || !Number.isFinite(elapsed) || s.cooling_down) return false;
  switch (type) {
    case 'REMINDER': return s.status === 'CONFIRMED' && s.viewing_status === 'NEW'
      && s.property_status !== 'SOLD'
      && elapsed <= 0 && elapsed >= -24 * hour
      && !s.reminder_sent && !s.confirmation_covers_reminder && !s.has_open_reschedule_request;
    case 'FEEDBACK': return !s.feedback_asked && !s.has_feedback &&
      s.status === 'VIEWED' && s.viewing_status === 'ATTENDED' && elapsed > 2 * hour;
    // Các nhánh marketing/nuôi dưỡng cũ đã ngừng hoàn toàn (harden-core-n8n-workflows).
    case 'WARM_NUDGE': case 'HOT_NUDGE': case 'COLD_NURTURE': return false;
    case 'EXPIRE_LEAD': return elapsed > 0 && (
      (s.status === 'NEW' && s.viewing_status === 'NEW') ||
      // Đã đóng bởi chính tác vụ của giờ hẹn này: chỉ còn thông báo quản lý.
      (s.status === 'LOST' && s.lost_reason === 'EXPIRED' && s.viewing_status === 'CANCELLED' && s.expired_for_schedule === true));
    case 'ATTENDANCE_CHECK': return s.status === 'CONFIRMED' && s.viewing_status === 'NEW' &&
      elapsed > 2 * hour && !s.attendance_check_sent;
    case 'ATTENDANCE_ESCALATE': return s.status === 'CONFIRMED' && s.viewing_status === 'NEW' &&
      !s.attendance_escalated && s.attendance_check_at !== null &&
      now.getTime() - new Date(s.attendance_check_at).getTime() > 24 * hour;
    case 'REBOOK_INVITE': return !rebookBlock(s, now);
    case 'LADDER_REACH': case 'LADDER_QUIET': case 'LADDER_STALE': case 'LADDER_EMAIL': return false;
  }
}
