import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { buildFunnelMetrics, COHORT_WINDOW_DAYS, type FunnelMetricsInput } from './funnel-metrics';

@Injectable()
export class FunnelMetricsService {
  constructor(private readonly db: DataSource) {}

  async get(periodStart: string, periodEnd: string) {
    const from = new Date(periodStart);
    const to = new Date(periodEnd);
    if (!Number.isFinite(+from) || !Number.isFinite(+to) || from >= to || +to - +from > 93 * 86_400_000) {
      throw new BadRequestException('Kỳ báo cáo phải tăng dần và không quá 93 ngày');
    }
    return this.db.transaction('REPEATABLE READ', async (em) => {
      const [{ now }] = await em.query<{ now: Date }[]>('SELECT transaction_timestamp() AS now');
      if (from > now || to > now) {
        throw new BadRequestException('Kỳ báo cáo không được nằm trong tương lai');
      }
      const windowEnd = new Date(Math.min(now.getTime(), to.getTime() + COHORT_WINDOW_DAYS * 86_400_000));

      const leads = await em.query<FunnelMetricsInput['leads']>(
        `SELECT id, created_at AS "createdAt" FROM leads WHERE created_at >= $1 AND created_at < $2`,
        [from, to],
      );
      const events = await em.query<FunnelMetricsInput['events']>(
        `SELECT lead_id AS "leadId", type, note, created_at AS "createdAt"
           FROM lead_events
          WHERE type IN ('APPROVED', 'STATUS_CHANGED')
            AND created_at >= $1 AND created_at <= $2`,
        [from, windowEnd],
      );
      const viewings = await em.query<FunnelMetricsInput['viewings']>(
        `SELECT id, lead_id AS "leadId", status, viewing_time AS "viewingTime"
           FROM viewings
          WHERE status = 'ATTENDED' AND viewing_time >= $1 AND viewing_time <= $2`,
        [from, windowEnd],
      );
      const contracts = await em.query<FunnelMetricsInput['contracts']>(
        `SELECT id, lead_id AS "leadId", status, deposit_amount AS "depositAmount",
                created_at AS "createdAt", signed_at AS "signedAt", deposit_received_at AS "depositReceivedAt"
           FROM contracts
          WHERE (created_at >= $1 AND created_at <= $2)
             OR (signed_at >= $1 AND signed_at <= $2)
             OR (deposit_received_at >= $1 AND deposit_received_at <= $2)`,
        [from, windowEnd],
      );

      return buildFunnelMetrics({ leads, events, viewings, contracts }, from, to, now);
    });
  }
}
