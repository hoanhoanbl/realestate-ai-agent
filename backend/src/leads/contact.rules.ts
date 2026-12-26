import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { MANUAL_LOST_REASONS } from './lead.constants';

// FE-44: evaluated from a fresh snapshot inside the locked lead transaction.
export const CONTACT_ATTEMPT_RESULTS = ['NO_ANSWER', 'BUSY', 'CALL_BACK', 'WRONG_NUMBER'] as const;
export type ContactAttemptResult = (typeof CONTACT_ATTEMPT_RESULTS)[number];
export const CONTACT_ATTEMPT_LABELS: Record<ContactAttemptResult, string> = {
  NO_ANSWER: 'Không nghe máy',
  BUSY: 'Máy bận',
  CALL_BACK: 'Hẹn gọi lại',
  WRONG_NUMBER: 'Sai số điện thoại',
};

// Liên hệ chỉ có giá trị trong phiên phụ trách hiện tại (từ assigned_at): đổi sale hoặc mở lại khách thì người nhận
// phải liên hệ lại. leads.contacted_at giữ lần đầu tiên để xem lịch sử. Buổi xem có đến cũng là đã liên hệ được.
// Biểu thức SQL dùng trong câu truy vấn có bảng leads mang bí danh l.
export const SESSION_CONTACT_SQL = `(SELECT max(c.at) FROM (
 SELECT l.contacted_at AS at
 UNION ALL SELECT ce.created_at FROM lead_events ce WHERE ce.lead_id=l.id AND ce.type='CONTACTED'
 UNION ALL SELECT cv.viewing_time FROM viewings cv WHERE cv.lead_id=l.id AND cv.status='ATTENDED'
 ) c WHERE l.assigned_at IS NULL OR c.at>=l.assigned_at)`;

export async function sessionContactedAt(m: Pick<EntityManager, 'query'>, leadId: number): Promise<Date | null> {
  const [row] = await m.query<{ at: Date | null }[]>(`SELECT ${SESSION_CONTACT_SQL} AS at FROM leads l WHERE l.id=$1`, [leadId]);
  return row?.at ?? null;
}

export interface ContactSnapshot {
  status: string;
  assignedUserId: number | null;
  contactedAt: Date | null;
  // Lần liên hệ được trong phiên phụ trách hiện tại; null = người đang phụ trách chưa liên hệ được
  sessionContactedAt: Date | null;
  firstResponseAt: Date | null;
}

export function manualLostReason(reason?: string): string {
  const value = reason ?? 'OTHER';
  if (!MANUAL_LOST_REASONS.includes(value)) {
    throw new BadRequestException('Chọn lý do không mua hợp lệ; lý do hệ thống và mã cũ không được chọn tay');
  }
  return value;
}

export interface ContactPlan {
  patch: { contactedAt?: Date; firstResponseAt?: Date };
  event: { type: 'CONTACTED' | 'CONTACT_ATTEMPTED'; actorUserId: number; note: string } | null;
}

function authorize(lead: ContactSnapshot, actor: AuthUser) {
  if (actor.role !== 'MANAGER' && !(actor.role === 'SALE' && actor.id === lead.assignedUserId)) {
    throw new ForbiddenException('Chỉ người phụ trách hoặc quản lý được ghi nhận liên hệ');
  }
  if (['LOST', 'SIGNED'].includes(lead.status)) {
    throw new BadRequestException('Khách đã đóng hoặc đã ký, không ghi nhận liên hệ mới');
  }
}

// These functions never mutate the snapshot. Callers must reload it under the lead lock,
// then save the patch and event in ONE transaction, including first_response_at.
export function planContactMark(lead: ContactSnapshot, actor: AuthUser, now: Date): ContactPlan {
  authorize(lead, actor);
  return {
    patch: {
      ...(!lead.contactedAt ? { contactedAt: now } : {}),
      ...(!lead.firstResponseAt ? { firstResponseAt: now } : {}),
    },
    event: lead.sessionContactedAt ? null : {
      type: 'CONTACTED', actorUserId: actor.id, note: 'Nhân viên ghi nhận đã liên hệ được với khách',
    },
  };
}

export function planContactAttempt(
  lead: ContactSnapshot, actor: AuthUser, result: unknown, now: Date,
): ContactPlan {
  authorize(lead, actor);
  if (!CONTACT_ATTEMPT_RESULTS.includes(result as ContactAttemptResult)) {
    throw new BadRequestException('Kết quả liên hệ không hợp lệ');
  }
  const key = result as ContactAttemptResult;
  return {
    patch: !lead.firstResponseAt ? { firstResponseAt: now } : {},
    event: { type: 'CONTACT_ATTEMPTED', actorUserId: actor.id, note: `${key}: ${CONTACT_ATTEMPT_LABELS[key]}` },
  };
}
