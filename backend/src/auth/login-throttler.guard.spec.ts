import { LoginThrottlerGuard } from './login-throttler.guard';

describe('LoginThrottlerGuard', () => {
  const track = (req: Record<string, any>) => (LoginThrottlerGuard.prototype as any).getTracker(req);

  it('đăng nhập: đếm theo IP + email, không phân biệt hoa thường', async () => {
    expect(await track({ ip: '1.1.1.1', body: { email: ' A@X.vn ' } })).toBe('1.1.1.1|a@x.vn');
  });

  it('đổi mật khẩu: gửi kèm email lạ không tạo ô đếm mới', async () => {
    const user = { id: 7 };
    expect(await track({ ip: '1.1.1.1', user, body: { email: 'x1@x.vn' } })).toBe('1.1.1.1|7');
    expect(await track({ ip: '1.1.1.1', user, body: { email: 'x2@x.vn' } })).toBe('1.1.1.1|7');
  });
});
