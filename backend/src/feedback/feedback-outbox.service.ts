import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { FeedbackOutboxEvent } from './feedback-outbox.entity';
import { Feedback } from './entities/feedback.entity';
import { Lead } from '../leads/entities/lead.entity';
import { Property } from '../properties/entities/property.entity';
import { feedbackViewing } from './feedback-scope';
import { DeliveryAction } from '../delivery/delivery-action.entity';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import { N8nService } from '../n8n/n8n.service';

// Chưa tới được n8n thì cứ thử lại, giãn dần tới 30 phút một lần; không bao giờ bỏ phản hồi của khách
const BACKOFF_MS = [60_000, 120_000, 300_000, 900_000, 1_800_000];
const HANDOFF_RECHECK_MS = 5 * 60_000;

function requiredEmails(feedback: Feedback, lead: Lead) {
  return {
    needsManagerAlert: (feedback.rating ?? 5) <= 2 || feedback.aiSentiment === 'NEGATIVE',
    needsThankYou: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email?.trim() ?? ''),
  };
}

@Injectable()
export class FeedbackOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeedbackOutboxService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DataSource,
    private readonly n8n: N8nService,
    @Optional() private readonly delivery?: DeliveryActionsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.FEEDBACK_OUTBOX_POLL_MS === '0') return;
    const intervalMs = Math.max(5_000, Number(process.env.FEEDBACK_OUTBOX_POLL_MS) || 30_000);
    // Phát lại sự kiện chờ sau khi backend khởi động lại hoặc n8n phục hồi.
    this.timer = setInterval(() => {
      this.processDue().catch((err) => this.logger.warn(`Outbox L5 poller error: ${err?.message ?? err}`));
    }, intervalMs);
    this.timer.unref?.();
    this.processDue().catch(() => undefined);
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // Ghi bản ghi chờ phát trong cùng giao dịch lưu phản hồi và việc feedback_work.
  async enqueue(em: EntityManager, feedback: Feedback): Promise<FeedbackOutboxEvent> {
    const repo = em.getRepository(FeedbackOutboxEvent);
    const existing = await repo.findOneBy({ feedbackId: feedback.id });
    if (existing) return existing;
    const eventId = `feedback-submitted:${feedback.id}`;
    return repo.save(
      repo.create({
        eventId,
        feedbackId: feedback.id,
        leadId: feedback.leadId,
        payload: { eventId, feedbackId: feedback.id, leadId: feedback.leadId },
        status: 'PENDING',
        attempts: 0,
        maxAttempts: 5,
        nextAttemptAt: new Date(),
        acknowledgedAt: null,
        lastExecutionId: null,
        lastError: null,
      }),
    );
  }

  async processDue(now: Date = new Date()): Promise<{ processed: number; dispatched: number; failed: number; review: number }> {
    // Sự kiện cũ bị xếp REVIEW vì n8n tắt lâu: chưa có hành động gửi nào nên phát lại không sợ trùng.
    await this.db.query(
      `UPDATE feedback_outbox_events e SET status='PENDING',next_attempt_at=$1
        WHERE e.status='REVIEW' AND NOT EXISTS (SELECT 1 FROM delivery_actions a WHERE a.entity_type='FEEDBACK' AND a.entity_id=e.feedback_id)`,
      [now],
    );
    const rows = await this.db
      .getRepository(FeedbackOutboxEvent)
      .createQueryBuilder('e')
      .where("e.status IN ('PENDING', 'DISPATCHED')")
      .andWhere('e.next_attempt_at <= :now', { now })
      .orderBy('e.next_attempt_at', 'ASC')
      .addOrderBy('e.id', 'ASC')
      .limit(20)
      .getMany();

    let dispatched = 0;
    let failed = 0;
    let review = 0;
    for (const row of rows) {
      const outcome = await this.dispatchOne(row.id, now);
      if (outcome === 'DISPATCHED') dispatched++;
      else if (outcome === 'FAILED') failed++;
      else if (outcome === 'REVIEW') review++;
    }
    return { processed: rows.length, dispatched, failed, review };
  }

  async dispatchOne(id: number, now: Date = new Date()): Promise<'DISPATCHED' | 'FAILED' | 'REVIEW' | 'SKIPPED'> {
    const claimed = await this.db.transaction(async (em) => {
      const repo = em.getRepository(FeedbackOutboxEvent);
      const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row || row.status === 'COMPLETED' || row.status === 'REVIEW') return null;
      if (row.nextAttemptAt > now) return null;
      // Tạm dời nextAttemptAt để tránh hai poller phát cùng lúc.
      row.nextAttemptAt = new Date(now.getTime() + HANDOFF_RECHECK_MS);
      await repo.save(row);
      return row;
    });
    if (!claimed) return 'SKIPPED';

    try {
      await this.n8n.callWebhook('feedback-submitted', claimed.payload);
      await this.db.transaction(async (em) => {
        const repo = em.getRepository(FeedbackOutboxEvent);
        const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!row || row.status === 'COMPLETED' || row.status === 'REVIEW') return;
        row.attempts += 1;
        row.status = 'DISPATCHED';
        row.lastError = null;
        // Nếu bên nhận chưa ack/complete, kiểm tra lại sau HANDOFF_RECHECK_MS để phục hồi khi mất phản hồi chuyển giao.
        row.nextAttemptAt = new Date(now.getTime() + HANDOFF_RECHECK_MS);
        await repo.save(row);
      });
      return 'DISPATCHED';
    } catch (err: any) {
      const message = String(err?.message ?? 'Không gọi được webhook L5').slice(0, 500);
      return this.db.transaction(async (em) => {
        const repo = em.getRepository(FeedbackOutboxEvent);
        const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!row || row.status === 'COMPLETED' || row.status === 'REVIEW') return 'SKIPPED' as const;
        row.attempts += 1;
        row.lastError = message;
        // Chỉ dừng chờ người đối soát khi có thư chưa rõ đã gửi hay chưa; còn lại phát lại an toàn vì L5 bỏ qua bước đã xong.
        if (row.attempts >= row.maxAttempts && (await this.hasUncertainSend(em, row.feedbackId))) {
          row.status = 'REVIEW';
          await repo.save(row);
          return 'REVIEW' as const;
        }
        const delay = BACKOFF_MS[Math.min(row.attempts - 1, BACKOFF_MS.length - 1)];
        row.status = 'PENDING';
        row.nextAttemptAt = new Date(now.getTime() + delay);
        await repo.save(row);
        return 'FAILED' as const;
      });
    }
  }

  private hasUncertainSend(em: EntityManager, feedbackId: number): Promise<boolean> {
    return em.getRepository(DeliveryAction).exists({
      where: { entityType: 'FEEDBACK', entityId: feedbackId, status: In(['STARTED', 'REVIEW']) },
    });
  }

  // Bên nhận (L5) ghi dấu tiếp nhận bền vững và lấy tiến độ từng hành động độc lập.
  async acknowledge(feedbackId: number, executionId?: string) {
    const f = await this.db.getRepository(Feedback).findOneBy({ id: feedbackId });
    if (!f?.submittedAt) throw new NotFoundException('Chưa có phản hồi');
    const l = await this.db.getRepository(Lead).findOneByOrFail({ id: f.leadId });
    const v = await feedbackViewing(this.db.manager, f);
    const p = v ? await this.db.getRepository(Property).findOneBy({ id: v.propertyId }) : null;

    const outbox = await this.db.transaction(async (em) => {
      const repo = em.getRepository(FeedbackOutboxEvent);
      let row = await repo.findOne({ where: { feedbackId }, lock: { mode: 'pessimistic_write' } });
      if (!row) {
        row = await this.enqueue(em, f);
      }
      if (!row.acknowledgedAt) row.acknowledgedAt = new Date();
      if (executionId) row.lastExecutionId = executionId;
      if (row.status === 'PENDING') row.status = 'DISPATCHED';
      await repo.save(row);
      return row;
    });

    const actions = this.delivery
      ? await this.delivery.findByEntity('FEEDBACK', feedbackId)
      : await this.db.getRepository(DeliveryAction).find({ where: { entityType: 'FEEDBACK', entityId: feedbackId } });
    const statusOf = (key: string) => actions.find((a) => a.actionKey === key)?.status ?? null;

    return {
      eventId: outbox.eventId,
      outboxStatus: outbox.status,
      acknowledgedAt: outbox.acknowledgedAt,
      feedback_id: f.id,
      lead_id: l.id,
      name: l.name,
      email: l.email,
      phone: l.phone,
      level: l.level,
      status: l.status,
      rating: f.rating,
      interest: f.interest,
      comment: f.comment,
      property_name: p?.name ?? null,
      property_address: p?.address ?? null,
      sentiment: f.aiSentiment,
      summary: f.aiSummary,
      nextAction: f.aiNextAction,
      ...requiredEmails(f, l),
      actions: {
        analyze: statusOf(`L5_ANALYZE:${f.id}`),
        managerAlert: statusOf(`L5_MANAGER_ALERT:${f.id}`),
        thankYou: statusOf(`L5_THANK_YOU:${f.id}`),
      },
    };
  }

  // Đóng sự kiện outbox khi tất cả hành động cần thiết đã xong; nếu còn bước REVIEW hoặc lỗi thì giữ trạng thái tương ứng.
  async finalize(feedbackId: number) {
    return this.db.transaction(async (em) => {
      const repo = em.getRepository(FeedbackOutboxEvent);
      const row = await repo.findOne({ where: { feedbackId }, lock: { mode: 'pessimistic_write' } });
      const f = await em.getRepository(Feedback).findOneBy({ id: feedbackId });
      if (!f) throw new NotFoundException('Không có phản hồi');
      const l = await em.getRepository(Lead).findOneByOrFail({ id: f.leadId });

      // L5 has no further external action after confirmed delivery.
      await em.getRepository(DeliveryAction).update(
        { workflow: 'L5', entityType: 'FEEDBACK', entityId: feedbackId, status: 'DELIVERED' },
        { status: 'COMPLETED' },
      );
      const actions = await em.getRepository(DeliveryAction).find({
        where: { entityType: 'FEEDBACK', entityId: feedbackId },
      });
      const byKey = new Map(actions.map((a) => [a.actionKey, a]));
      const analyze = byKey.get(`L5_ANALYZE:${feedbackId}`);
      const managerAlert = byKey.get(`L5_MANAGER_ALERT:${feedbackId}`);
      const thankYou = byKey.get(`L5_THANK_YOU:${feedbackId}`);

      const { needsManagerAlert, needsThankYou } = requiredEmails(f, l);

      const anyReview = [analyze, managerAlert, thankYou].some((a) => a?.status === 'REVIEW');
      const isDone = (a?: DeliveryAction) => a?.status === 'COMPLETED' || a?.status === 'SKIPPED';
      const allComplete =
        isDone(analyze) &&
        (!needsManagerAlert || isDone(managerAlert)) &&
        (!needsThankYou || isDone(thankYou));

      if (!row) return { status: allComplete ? 'COMPLETED' : anyReview ? 'REVIEW' : 'PENDING' };
      if (anyReview) {
        row.status = 'REVIEW';
        row.lastError = 'Có hành động gửi L5 cần đối soát thủ công';
      } else if (allComplete) {
        row.status = 'COMPLETED';
        row.lastError = null;
      } else {
        row.status = 'PENDING';
        row.nextAttemptAt = new Date(Date.now() + BACKOFF_MS[0]);
        row.lastError = 'Còn bước L5 chưa hoàn tất; sẽ tự phát lại phần còn thiếu';
      }
      await repo.save(row);
      return {
        status: row.status,
        actions: {
          analyze: analyze?.status ?? null,
          managerAlert: managerAlert?.status ?? null,
          thankYou: thankYou?.status ?? null,
        },
      };
    });
  }

  listPendingOrReview() {
    return this.db.getRepository(FeedbackOutboxEvent).find({
      order: { updatedAt: 'DESC' },
      take: 100,
    });
  }
}
