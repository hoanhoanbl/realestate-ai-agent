import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';

// Quyền xem và xử lý khách: quản lý với mọi khách, sale chỉ với khách mình đang phụ trách.
// Khách chưa có người phụ trách thì chỉ quản lý thấy. Dùng chung cho khách, lịch xem, hợp đồng và số liệu.

export const LEAD_FORBIDDEN_MESSAGE = 'Khách này do người khác phụ trách, bạn không xem hoặc xử lý được';

// null = không giới hạn (quản lý); còn lại là id sale dùng để lọc theo assigned_user_id
export function ownerScope(user: AuthUser): number | null {
  return user.role === 'MANAGER' ? null : user.id;
}

export function canAccessLead(lead: { assignedUserId?: number | null }, user: AuthUser): boolean {
  const scope = ownerScope(user);
  return scope === null || lead.assignedUserId === scope;
}

export function assertLeadAccess(lead: { assignedUserId?: number | null }, user: AuthUser): void {
  if (!canAccessLead(lead, user)) throw new ForbiddenException(LEAD_FORBIDDEN_MESSAGE);
}
