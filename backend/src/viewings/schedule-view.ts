import type { AuthUser } from '../auth/auth.types';
import { canAccessLead } from '../leads/lead-access';

export interface ScheduleRow {
  id: number;
  viewingTime: Date;
  viewingStatus: string;
  leadId: number | null;
  leadName: string | null;
  leadPhone: string | null;
  leadLevel: string | null;
  leadStatus: string | null;
  assignedUserId: number | null;
  assignedUserName: string | null;
  propertyId: number;
  propertyName: string;
  propertyAddress: string;
  propertyStatus: string;
}

// canOpen: người xem mở được hồ sơ khách này
export type VisibleScheduleRow = ScheduleRow & { canOpen: boolean };

// Lịch theo quyền của người xem. Buổi của khách người khác bỏ hết thông tin khách, chỉ giữ giờ, căn và tên sale.
export function scheduleFor(rows: ScheduleRow[], user: AuthUser): VisibleScheduleRow[] {
  return rows.flatMap<VisibleScheduleRow>((row) => {
    if (canAccessLead(row, user)) return [{ ...row, canOpen: true }];
    const off = row.viewingStatus === 'CANCELLED' || (row.viewingStatus === 'NEW' && row.leadStatus === 'LOST');
    if (off) return [];
    return [
      {
        ...row,
        canOpen: false,
        leadId: null,
        leadName: null,
        leadPhone: null,
        leadLevel: null,
        // Chỉ để phân biệt "chờ duyệt" với "đã chốt"; tiến độ khác của khách không trả
        leadStatus: row.leadStatus === 'NEW' || row.leadStatus === 'CONFIRMED' ? row.leadStatus : null,
      },
    ];
  });
}
