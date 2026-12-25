import { automationBlocksApproval } from '../leads/automation-gate';
import { mailFailurePhase } from './visit-mail';
import { assertViewingDue, assertViewingStarted } from './viewing-time';

describe('AI chấm điểm chỉ chặn duyệt trong 10 phút', () => {
  const now = new Date('2026-11-12T03:00:00Z');
  const ago = (min: number) => new Date(now.getTime() - min * 60000);
  it.each([
    ['PENDING', ago(9.9), true],
    ['PENDING', ago(10), false],
    ['PENDING', ago(1).toISOString(), true],
    ['PENDING', null, false],
    ['COMPLETED', ago(1), false],
    ['FAILED', ago(1), false],
    [null, ago(1), false],
  ])('%s, %s -> %s', (automationStatus, since, blocked) => {
    expect(automationBlocksApproval({ automationStatus, since }, now)).toBe(blocked);
  });
});

describe('phân loại lỗi SMTP', () => {
  it.each([
    'connect ECONNREFUSED 127.0.0.1:1025',
    'getaddrinfo ENOTFOUND smtp.gmail.com',
    'connect ETIMEDOUT 74.125.1.1:587',
    'Invalid login: 535-5.7.8 Username and Password not accepted',
    "Can't send mail - all recipients were rejected: 550 5.1.1 No such user",
    'Message failed: 554 5.7.1 Rejected',
    'Message failed: 451 4.3.0 Try again later',
  ])('chắc chắn chưa gửi: %s', (error) => expect(mailFailurePhase(error)).toBe('BEFORE_SEND'));
  it.each(['read ECONNRESET', 'read ECONNRESET 74.125.1.1:587 ', 'Unexpected socket close', 'Timeout', 'Mất phản hồi SMTP khi gửi thư'])(
    'không chắc, cần đối soát: %s',
    (error) => expect(mailFailurePhase(error)).toBe('AFTER_SEND'),
  );
});

describe('mốc điểm danh', () => {
  const at = new Date('2026-11-12T03:00:00Z');
  const run = (minutes: number, check: (t: Date) => void) => {
    jest.useFakeTimers().setSystemTime(new Date(at.getTime() + minutes * 60000));
    try {
      check(at);
      return 'được';
    } catch {
      return 'chặn';
    } finally {
      jest.useRealTimers();
    }
  };
  it('khách đã đến: từ 30 phút trước giờ hẹn', () => {
    expect([run(-31, assertViewingStarted), run(-30, assertViewingStarted), run(5, assertViewingStarted)]).toEqual(['chặn', 'được', 'được']);
  });
  it('khách không đến: từ đúng giờ hẹn', () => {
    expect([run(-30, assertViewingDue), run(-1, assertViewingDue), run(0, assertViewingDue), run(5, assertViewingDue)]).toEqual(['chặn', 'chặn', 'được', 'được']);
  });
});
