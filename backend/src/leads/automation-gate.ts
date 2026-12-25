// Luồng 1 thường chấm xong trong vài chục giây. Quá 10 phút mà vẫn PENDING là luồng đã hỏng giữa chừng,
// khi đó không chặn duyệt nữa để khách không bị kẹt.
const AUTOMATION_WAIT_MS = 10 * 60000;

export function automationBlocksApproval(
  input: { automationStatus: string | null; since: Date | string | null },
  now: Date,
): boolean {
  if (input.automationStatus !== 'PENDING' || !input.since) return false;
  return now.getTime() - new Date(input.since).getTime() < AUTOMATION_WAIT_MS;
}
