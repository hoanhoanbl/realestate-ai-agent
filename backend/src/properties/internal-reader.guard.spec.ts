import { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import { InternalReaderGuard } from './internal-reader.guard';

describe('InternalReaderGuard: ai đọc được căn đã ẩn', () => {
  const previous = process.env.WEBHOOK_SECRET;
  const guard = new InternalReaderGuard(new WebhookSecretGuard(), {
    canActivate: async (ctx: ExecutionContext) => {
      if (ctx.switchToHttp().getRequest().headers.authorization !== 'Bearer tot') throw new Error('sai token');
      return true;
    },
  } as unknown as JwtAuthGuard);
  const check = async (headers: Record<string, string>) => {
    const req: any = { headers, internal: 'giá trị giả từ ngoài' };
    const allowed = await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
    return [allowed, req.internal];
  };
  beforeAll(() => { process.env.WEBHOOK_SECRET = 'bi-mat'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = previous;
  });

  it('khách, token sai, secret sai: vẫn cho qua nhưng không phải nội bộ', async () => {
    expect(await check({})).toEqual([true, false]);
    expect(await check({ authorization: 'Bearer sai' })).toEqual([true, false]);
    expect(await check({ 'x-webhook-secret': 'sai' })).toEqual([true, false]);
  });

  it('n8n có secret hoặc nhân viên đăng nhập: nội bộ', async () => {
    expect(await check({ 'x-webhook-secret': 'bi-mat' })).toEqual([true, true]);
    expect(await check({ authorization: 'Bearer tot' })).toEqual([true, true]);
  });
});
