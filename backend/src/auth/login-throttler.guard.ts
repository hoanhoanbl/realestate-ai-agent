import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

// Giới hạn số lần thử đăng nhập theo IP + email: dò mật khẩu một tài khoản bị chặn,
// còn đồng nghiệp chung IP văn phòng vẫn đăng nhập được.
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    // Đổi mật khẩu (đã đăng nhập) giới hạn theo tài khoản
    // Đã đăng nhập thì theo tài khoản: trường email gửi kèm không được tạo ô đếm mới
    return `${req.ip}|${req.user?.id || email}`;
  }
}
