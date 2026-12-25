// Quy tắc cho mật khẩu MỚI (tạo, đặt lại, đổi, tạo tài khoản mẫu). Tài khoản đã có không bị ép đổi.
export const MIN_PASSWORD_LENGTH = 10;
// Giá trị mẫu từng ghi trong repo công khai nên coi như đã lộ
export const LEAKED_SAMPLE_PASSWORD = 'hoanghauQueen';

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Mật khẩu phải từ ${MIN_PASSWORD_LENGTH} ký tự trở lên`;
  // bcrypt chỉ dùng 72 byte đầu
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Mật khẩu quá dài (tối đa 72 byte, chữ có dấu tính 2 đến 3 byte)';
  if (password.toLowerCase() === LEAKED_SAMPLE_PASSWORD.toLowerCase()) return 'Mật khẩu này đã bị lộ công khai, hãy chọn mật khẩu khác';
  return null;
}
