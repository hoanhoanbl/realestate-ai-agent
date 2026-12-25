import { automationBlocksApproval } from './automation-gate';

describe('Khách kẹt PENDING vẫn duyệt được sau 10 phút', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60000;
  it.each([
    ['PENDING vừa đặt thì chặn', 'PENDING', ago(0), true],
    ['PENDING 9 phút 59 giây thì chặn', 'PENDING', ago(10 * MIN - 1000), true],
    ['PENDING đúng 10 phút thì cho duyệt', 'PENDING', ago(10 * MIN), false],
    ['PENDING lâu hơn thì cho duyệt', 'PENDING', ago(24 * 60 * MIN), false],
    ['nhận cả chuỗi ISO', 'PENDING', ago(MIN).toISOString(), true],
    ['không có mốc thời gian thì không chặn', 'PENDING', null, false],
    ['mốc thời gian hỏng thì không chặn', 'PENDING', 'abc', false],
    ['đã chấm xong', 'COMPLETED', ago(0), false],
    ['đã lỗi', 'FAILED', ago(0), false],
    ['không có trạng thái', null, ago(0), false],
  ])('%s', (_name, automationStatus, since, expected) => {
    expect(automationBlocksApproval({ automationStatus, since }, now)).toBe(expected);
  });
});
