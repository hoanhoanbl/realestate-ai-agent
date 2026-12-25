import { passwordProblem } from './password';

describe('passwordProblem', () => {
  it('chặn ngắn hơn 10 ký tự, dài hơn 72 byte và giá trị đã lộ (không phân biệt hoa thường)', () => {
    expect(passwordProblem('123456789')).toContain('10 ký tự');
    expect(passwordProblem('a'.repeat(73))).toContain('72 byte');
    expect(passwordProblem('ậ'.repeat(25))).toContain('72 byte');
    expect(passwordProblem('HOANGHAUQUEEN')).toContain('đã bị lộ');
    expect(passwordProblem('a'.repeat(72))).toBeNull();
    expect(passwordProblem('mat khau du dai')).toBeNull();
  });
});
