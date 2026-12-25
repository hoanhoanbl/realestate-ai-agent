import { FeedbackOutboxEvent } from '../feedback/feedback-outbox.entity';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { DeliveryAction, type DeliveryStatus } from './delivery-action.entity';
import {
  BeginDeliveryActionDto,
  MarkDeliveryDeliveredDto,
  MarkDeliveryFailedDto,
  ResolveDeliveryActionDto,
} from './delivery-actions.dto';
import type { AuthUser } from '../auth/auth.types';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { buildViewingConfirmationNote } from '../leads/lead.constants';

const STALE_STARTED_MS = 30 * 60_000;

export interface BeginDeliveryResult {
  proceed: boolean;
  needsFinalize: boolean;
  state: DeliveryStatus;
  actionId: number;
  actionKey: string;
  receipt: string | null;
  reason: string | null;
}

@Injectable()
export class DeliveryActionsService {
  constructor(private readonly db: DataSource) {}

  async begin(dto: BeginDeliveryActionDto, manager?: EntityManager): Promise<BeginDeliveryResult> {
    const run = async (em: EntityManager): Promise<BeginDeliveryResult> => {
      const repo = em.getRepository(DeliveryAction);
      const now = new Date();
      // Serialize the first insert too: a row lock alone cannot lock a missing key.
      await em.query('SELECT pg_advisory_xact_lock(1004, hashtext($1))', [dto.actionKey]);
      const existing = await repo.findOne({
        where: { actionKey: dto.actionKey },
        lock: { mode: 'pessimistic_write' },
      });

      if (!existing) {
        const created = await repo.save(
          repo.create({
            actionKey: dto.actionKey,
            workflow: dto.workflow,
            actionType: dto.actionType,
            entityType: dto.entityType,
            entityId: dto.entityId,
            leadId: dto.leadId ?? null,
            executionId: dto.executionId ?? null,
            channel: dto.channel,
            recipientMasked: dto.recipientMasked ?? null,
            status: 'STARTED',
            receipt: null,
            reason: null,
            attemptCount: 1,
            metadata: dto.metadata ?? {},
            attemptedAt: now,
          }),
        );
        return {
          proceed: true,
          needsFinalize: false,
          state: 'STARTED',
          actionId: created.id,
          actionKey: created.actionKey,
          receipt: null,
          reason: null,
        };
      }

      if (existing.status === 'COMPLETED' || existing.status === 'SKIPPED') {
        return {
          proceed: false,
          needsFinalize: false,
          state: existing.status,
          actionId: existing.id,
          actionKey: existing.actionKey,
          receipt: existing.receipt,
          reason: existing.reason,
        };
      }

      if (existing.status === 'DELIVERED') {
        return {
          proceed: false,
          needsFinalize: true,
          state: 'DELIVERED',
          actionId: existing.id,
          actionKey: existing.actionKey,
          receipt: existing.receipt,
          reason: null,
        };
      }

      if (existing.status === 'REVIEW') {
        return {
          proceed: false,
          needsFinalize: false,
          state: 'REVIEW',
          actionId: existing.id,
          actionKey: existing.actionKey,
          receipt: existing.receipt,
          reason: existing.reason ?? 'Cần đối soát trước khi gửi lại',
        };
      }

      if (existing.status === 'STARTED') {
        const elapsed = now.getTime() - existing.attemptedAt.getTime();
        if (elapsed >= STALE_STARTED_MS) {
          existing.status = 'REVIEW';
          existing.reason = 'Mất phản hồi sau khi bắt đầu gửi; cần đối soát trước khi thử lại';
          await repo.save(existing);
          return {
            proceed: false,
            needsFinalize: false,
            state: 'REVIEW',
            actionId: existing.id,
            actionKey: existing.actionKey,
            receipt: existing.receipt,
            reason: existing.reason,
          };
        }
        return {
          proceed: false,
          needsFinalize: false,
          state: 'STARTED',
          actionId: existing.id,
          actionKey: existing.actionKey,
          receipt: existing.receipt,
          reason: 'Hành động đang được xử lý ở một lần chạy khác',
        };
      }

      // FAILED_BEFORE_SEND: an toàn để thử lại tự động.
      existing.status = 'STARTED';
      existing.executionId = dto.executionId ?? existing.executionId;
      existing.recipientMasked = dto.recipientMasked ?? existing.recipientMasked;
      existing.attemptCount += 1;
      existing.attemptedAt = now;
      existing.reason = null;
      existing.metadata = { ...existing.metadata, ...dto.metadata };
      await repo.save(existing);
      return {
        proceed: true,
        needsFinalize: false,
        state: 'STARTED',
        actionId: existing.id,
        actionKey: existing.actionKey,
        receipt: existing.receipt,
        reason: null,
      };
    };
    return manager ? run(manager) : this.db.transaction(run);
  }

  async markDelivered(id: number, dto: MarkDeliveryDeliveredDto = {}, manager?: EntityManager) {
    const run = async (em: EntityManager) => {
      const repo = em.getRepository(DeliveryAction);
      const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw new NotFoundException(`Delivery action #${id} not found`);
      if (row.status === 'COMPLETED') return row;
      row.status = 'DELIVERED';
      if (dto.receipt) row.receipt = dto.receipt;
      if (dto.executionId) row.executionId = dto.executionId;
      if (dto.metadata) row.metadata = { ...row.metadata, ...dto.metadata };
      row.reason = null;
      return repo.save(row);
    };
    return manager ? run(manager) : this.db.transaction(run);
  }

  async markCompleted(id: number, dto: MarkDeliveryDeliveredDto = {}, manager?: EntityManager) {
    const run = async (em: EntityManager) => {
      const repo = em.getRepository(DeliveryAction);
      const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw new NotFoundException(`Delivery action #${id} not found`);
      if (row.status === 'COMPLETED') return row;
      row.status = 'COMPLETED';
      if (dto.receipt) row.receipt = dto.receipt;
      if (dto.executionId) row.executionId = dto.executionId;
      if (dto.metadata) row.metadata = { ...row.metadata, ...dto.metadata };
      row.reason = null;
      return repo.save(row);
    };
    return manager ? run(manager) : this.db.transaction(run);
  }

  async markFailed(id: number, dto: MarkDeliveryFailedDto, manager?: EntityManager) {
    const run = async (em: EntityManager) => {
      const repo = em.getRepository(DeliveryAction);
      const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw new NotFoundException(`Delivery action #${id} not found`);
      if (row.status === 'COMPLETED' || row.status === 'DELIVERED') return row;
      row.status = dto.phase === 'BEFORE_SEND' ? 'FAILED_BEFORE_SEND' : 'REVIEW';
      row.reason = dto.reason;
      if (dto.executionId) row.executionId = dto.executionId;
      return repo.save(row);
    };
    return manager ? run(manager) : this.db.transaction(run);
  }

  async markSkipped(actionKey: string, defaults: Omit<BeginDeliveryActionDto, 'actionKey'>, reason: string) {
    return this.db.transaction(async (em) => {
      const repo = em.getRepository(DeliveryAction);
      await em.query('SELECT pg_advisory_xact_lock(1004, hashtext($1))', [actionKey]);
      let row = await repo.findOne({ where: { actionKey }, lock: { mode: 'pessimistic_write' } });
      if (row && ['COMPLETED', 'DELIVERED'].includes(row.status)) return row;
      row ??= repo.create({
        actionKey,
        workflow: defaults.workflow,
        actionType: defaults.actionType,
        entityType: defaults.entityType,
        entityId: defaults.entityId,
        leadId: defaults.leadId ?? null,
        executionId: defaults.executionId ?? null,
        channel: defaults.channel,
        recipientMasked: defaults.recipientMasked ?? null,
        attemptCount: 1,
        attemptedAt: new Date(),
        metadata: defaults.metadata ?? {},
      });
      row.status = 'SKIPPED';
      row.reason = reason;
      return repo.save(row);
    });
  }

  findByKey(actionKey: string) {
    return this.db.getRepository(DeliveryAction).findOneBy({ actionKey });
  }

  findByEntity(entityType: string, entityId: number) {
    return this.db.getRepository(DeliveryAction).find({
      where: { entityType, entityId },
      order: { id: 'ASC' },
    });
  }

  async listReview() {
    const rows = await this.db
      .getRepository(DeliveryAction)
      .createQueryBuilder('d')
      .where("d.status = 'REVIEW' OR (d.status = 'STARTED' AND d.attempted_at <= now() - interval '30 minutes')")
      .orderBy('d.updated_at', 'DESC')
      .limit(200)
      .getMany();
    const ids = [...new Set(rows.flatMap((r) => r.leadId ?? []))];
    const leads = ids.length ? await this.db.getRepository(Lead).find({ select: { id: true, name: true }, where: { id: In(ids) } }) : [];
    const names = new Map(leads.map((l) => [l.id, l.name]));
    return rows.map((r) => ({ ...r, leadName: (r.leadId && names.get(r.leadId)) || null }));
  }

  async resolve(id: number, dto: ResolveDeliveryActionDto, user: AuthUser) {
    if (!dto.note?.trim()) {
      throw new BadRequestException('Cần ghi kết quả đối soát và căn cứ');
    }
    return this.db.transaction(async (em) => {
      const repo = em.getRepository(DeliveryAction);
      const row = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw new NotFoundException(`Delivery action #${id} not found`);
      const isStaleStarted =
        row.status === 'STARTED' && Date.now() - row.attemptedAt.getTime() >= STALE_STARTED_MS;
      if (row.status !== 'REVIEW' && !isStaleStarted) {
        throw new ConflictException('Hành động này không ở trạng thái cần đối soát');
      }
      row.resolutionNote = dto.note.trim();
      row.resolvedBy = user.name;
      row.resolvedAt = new Date();
      if (dto.receipt) row.receipt = dto.receipt;
      if (dto.resolution === 'delivered') {
        row.status = 'DELIVERED';
        row.reason = null;
      } else {
        row.status = 'FAILED_BEFORE_SEND';
      }
      const viewingTime = row.metadata?.viewingTime;
      if (row.workflow === 'L1B' && dto.resolution === 'delivered' && row.leadId && typeof viewingTime === 'string') {
        // Lịch đã chốt trước khi gửi thư, chỉ còn thiếu dấu "đã gửi" để luồng 2 không nhắc thừa. Ghi theo lúc gửi thật.
        row.status = 'COMPLETED';
        if (row.actionType !== 'RESCHEDULE_REQUESTED') {
          await em.getRepository(LeadEvent).save({
            leadId: row.leadId,
            type: 'VIEWING_CONFIRMATION_SENT',
            note: buildViewingConfirmationNote(row.entityId, viewingTime),
            createdAt: row.attemptedAt,
          });
        }
      }
      if (row.workflow === 'L5' && row.entityType === 'FEEDBACK') {
        // L5's completion step only records delivery. The receipt has now been verified.
        if (dto.resolution === 'delivered') row.status = 'COMPLETED';
        const outbox = em.getRepository(FeedbackOutboxEvent);
        await outbox.createQueryBuilder().update()
          .set({ status: 'PENDING', nextAttemptAt: new Date(), lastError: null })
          .where('feedback_id = :id AND status <> :closed', { id: row.entityId, closed: 'COMPLETED' })
          .execute();
      }
      return repo.save(row);
    });
  }
}
