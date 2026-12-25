// Luồng 1 kẹt quá 10 phút thì nhân viên vẫn duyệt được lịch, không chờ AI chấm điểm nữa.
// since: lúc có yêu cầu xem nhà hiện tại; null (dữ liệu cũ không có mốc) thì không chặn.
const AUTOMATION_WAIT_MS = 10 * 60_000;

export function automationBlocksApproval(
  input: { automationStatus: string | null; since: Date | string | null },
  now: Date,
): boolean {
  if (input.automationStatus !== 'PENDING' || input.since === null) return false;
  return now.getTime() - new Date(input.since).getTime() < AUTOMATION_WAIT_MS;
}
