import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ContractsService } from './contracts.service';

const SWEEP_MS = 15 * 60_000;

// Luồng 3 tự đóng hợp đồng quá hạn; lần chạy n8n đã chết thì không ai đóng, căn và khách bị khoá mãi.
// Lượt quét này là lưới an toàn cho trường hợp đó.
@Injectable()
export class ContractSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ContractSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly contracts: ContractsService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.run(), SWEEP_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const closed = await this.contracts.expireOverdue();
      if (closed.length > 0) this.logger.log(`Đã đóng hợp đồng quá hạn: ${closed.join(', ')}`);
    } catch (err: any) {
      this.logger.warn(`Quét hợp đồng quá hạn lỗi: ${err?.message ?? err}`);
    } finally {
      this.running = false;
    }
  }
}
