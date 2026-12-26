import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';

// Cho API công khai có phần riêng cho nội bộ: luôn cho qua, nhưng đánh dấu req.internal khi người gọi có secret của n8n
// hoặc phiên đăng nhập hợp lệ. Dùng lại hai guard sẵn có để không lệch quy tắc xác thực.
@Injectable()
export class InternalReaderGuard implements CanActivate {
  constructor(
    private readonly webhookGuard: WebhookSecretGuard,
    private readonly jwtGuard: JwtAuthGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    req.internal = false;
    for (const guard of [this.webhookGuard, this.jwtGuard]) {
      try {
        if (await guard.canActivate(context)) {
          req.internal = true;
          break;
        }
      } catch {
        // không có hoặc sai: coi như khách
      }
    }
    return true;
  }
}
