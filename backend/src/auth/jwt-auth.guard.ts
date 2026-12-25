import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AuthUser } from './auth.types';
import { UsersService } from '../users/users.service';

// Cho người dùng đã đăng nhập (web admin, app). n8n không dùng guard này mà dùng WebhookSecretGuard.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Thiếu token đăng nhập');
    let payload: { sub?: unknown; ver?: unknown };
    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }
    // Đọc tài khoản mỗi lần: khoá, đổi mật khẩu, đổi vai trò có hiệu lực ngay. Lỗi DB không bị coi là 401.
    const account = Number.isInteger(payload.sub) ? await this.usersService.findForAuth(payload.sub as number) : null;
    // Token cấp trước bản này không có ver, tính là 0
    if (!account || !account.active || (payload.ver ?? 0) !== account.tokenVersion) {
      throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực, hãy đăng nhập lại');
    }
    const user: AuthUser = { id: account.id, email: account.email, name: account.name, role: account.role };
    req.user = user;
    return true;
  }
}
