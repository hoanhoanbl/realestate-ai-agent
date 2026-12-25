import { BadRequestException } from '@nestjs/common';

// Đầu số quốc gia Việt Nam: +84, 0084, hoặc 84 khi phần sau đủ dài thành một số Việt Nam (9–10 chữ số), để không
// đụng số bắt đầu bằng 84 mà không phải mã quốc gia. Kèm cả số 0 thừa trong cách viết "+84 0905…".
// Cú pháp chung của JavaScript và PostgreSQL. Bản chép tay trong fe-33-intake.sql, ra-soat-v050.sql và luồng 6
// phải giống hệt (có test so sánh).
export const VN_PREFIX_PATTERN = '^(?:\\+84|0084|84(?=0?[1-9][0-9]{8,9}$))0?';
const VN_PREFIX = new RegExp(VN_PREFIX_PATTERN);

// Khoá so sánh của một số đã lưu, không kiểm hợp lệ (dữ liệu cũ có thể hỏng)
export function phoneKey(value: string): string {
  return value.replace(/[\s.()-]/g, '').replace(VN_PREFIX, '0');
}

// Dùng chung cho API, truy vấn dữ liệu cũ và migration, không nhận email làm khoá khách.
export function normalizePhone(value: string): string {
  if (typeof value !== 'string' || !/^[+\d\s.()-]+$/.test(value)) {
    throw new BadRequestException('Số điện thoại không hợp lệ');
  }
  const phone = phoneKey(value);
  if (!/^\d{8,15}$/.test(phone))
    throw new BadRequestException('Số điện thoại phải có 8–15 chữ số');
  return phone;
}

// Cộng giờ làm việc: Việt Nam UTC+7, mỗi ngày 08:00–21:00, kể cả cuối tuần. Không phụ thuộc TZ của máy chủ.
export function addWorkingHours(from: Date, hours: number): Date {
  const local = new Date(from.getTime() + 7 * 3600000);
  let remaining = hours * 3600000;
  while (remaining > 0) {
    const start = new Date(local);
    start.setUTCHours(8, 0, 0, 0);
    const end = new Date(local);
    end.setUTCHours(21, 0, 0, 0);
    if (local < start) local.setTime(start.getTime());
    if (local >= end) {
      local.setUTCDate(local.getUTCDate() + 1);
      local.setUTCHours(8, 0, 0, 0);
      continue;
    }
    const used = Math.min(remaining, end.getTime() - local.getTime());
    local.setTime(local.getTime() + used);
    remaining -= used;
  }
  return new Date(local.getTime() - 7 * 3600000);
}

// Hạn phản hồi đầu tiên của sale: 2 giờ làm việc.
export function responseDeadline(from: Date): Date {
  return addWorkingHours(from, 2);
}

export const INTAKE_LOCK_NAMESPACE = 1002;
// Toàn bộ intake/chuyển sale/công tắc nhận khách dùng cùng khoá giao dịch để lượt chia không bị tranh chấp.
export const ASSIGNMENT_LOCK_SQL = 'SELECT pg_advisory_xact_lock(1002, 0)';
// Chuẩn hoá luôn cả cột đã lưu: số lưu theo quy tắc cũ (84905…) vẫn khớp khi chưa chạy lại SQL nâng cấp.
// Dữ liệu cũ trùng số thì nơi gọi chọn id nhỏ nhất, không tự gộp/xoá.
export const NORMALIZED_PHONE_SQL = `regexp_replace(
  regexp_replace(COALESCE(l.phone_normalized, l.phone), '[[:space:].()\\-]', '', 'g'), '${VN_PREFIX_PATTERN}', '0')`;
