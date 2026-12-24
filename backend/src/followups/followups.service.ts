import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  FollowupTask,
  LEGACY_MARKETING_FOLLOWUPS,
  SCHEDULED_FOLLOWUPS,
  type DeliveryEvidence,
  type FollowupType,
} from './followup-task.entity';
import { ActionDoneDto, AdminResolveFollowupDto, ClaimFollowupDto, FailFollowupDto, ResolveFollowupDto } from './followup.dto';
import { isFollowupDue, rebookBlock, type FollowupSnapshot } from './followup-policy';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { LeadsService } from '../leads/leads.service';
import { maskEmailAddress } from '../leads/lead.constants';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { FOLLOWUP_SNAPSHOT_SQL } from './followup-sql';
import { closeFeedbackWork } from '../feedback/feedback-work.lifecycle';
import { isLadderType, LadderService } from './ladder.service';
import type { AuthUser } from '../auth/auth.types';

const LEASE_MS = 30 * 60_000;
const RETRY_MS = 6 * 3_600_000;
const EVENTS: Record<FollowupType, string> = {
  REMINDER: 'REMINDER_SENT', FEEDBACK: 'FEEDBACK_ASKED', WARM_NUDGE: 'WARM_NURTURE_STARTED', STAFF_NUDGE: 'RESPONSE_OVERDUE',
  ATTENDANCE_CHECK: 'ATTENDANCE_CHECK_SENT', ATTENDANCE_ESCALATE: 'ATTENDANCE_ESCALATED',
  HOT_NUDGE: 'HOT_NUDGE_SENT', COLD_NURTURE: 'COLD_NURTURE_STARTED', EXPIRE_LEAD: 'LEAD_EXPIRED_NOTIFIED',
  LADDER_REACH: 'LADDER_STEP_SENT', LADDER_QUIET: 'LADDER_STEP_SENT', LADDER_EMAIL: 'LADDER_STEP_SENT',
  LADDER_STALE: 'LEAD_STALE_CLOSED', REBOOK_INVITE: 'REBOOK_INVITE_SENT',
};

@Injectable()
export class FollowupsService {
  private readonly logger = new Logger(FollowupsService.name);
  constructor(private readonly db: DataSource, private readonly leads: LeadsService, @Optional() private readonly ladder?: LadderService) {}

  private async snapshot(m: EntityManager, leadId: number, type: FollowupType, viewingId: number): Promise<(FollowupSnapshot & { viewing_id: number }) | undefined> {
    const rows = await m.query(FOLLOWUP_SNAPSHOT_SQL, [leadId, type + ':%', viewingId]);
    return rows[0];
  }

  // Dùng cùng khóa lead và task với claim/start. CANCELLED không được phục hồi như thư đã gửi.
  private async skipRebooking(m: EntityManager, task: FollowupTask, reason: string) {
    task.state = 'CANCELLED';
    task.error = reason;
    task.leaseUntil = new Date(0);
    task.availableAt = new Date(0);
    await m.getRepository(FollowupTask).save(task);
    await m.getRepository(LeadEvent).save({
      leadId: task.leadId, type: 'REBOOK_INVITE_SKIPPED', note: `L2 ${task.taskKey} - ${reason}`,
    });
  }

  async claim(dto: ClaimFollowupDto) {
    if (isLadderType(dto.type)) {
      if (!this.ladder) throw new BadRequestException('Ladder chưa được cấu hình');
      return this.ladder.claim(dto);
    }
    if (LEGACY_MARKETING_FOLLOWUPS.includes(dto.type)) {
      return { claimed: false, reason: 'Tác vụ marketing đã ngừng hoạt động' };
    }
    if (dto.type !== 'STAFF_NUDGE' && dto.viewingId === 0) throw new BadRequestException('viewingId=0 chỉ dùng cho hạn phản hồi theo phiên nhận khách');
    const result = await this.db.transaction(async m => {
      // Every operation locks the lead before the task: two executions cannot acquire the same work.
      await m.query('SELECT id FROM leads WHERE id=$1 FOR UPDATE', [dto.leadId]);
      if (dto.type === 'EXPIRE_LEAD') await m.query('SELECT id FROM viewings WHERE id=$1 FOR UPDATE', [dto.viewingId]);
      const s = await this.snapshot(m, dto.leadId, dto.type, dto.viewingId);
      const now = new Date();
      // Checkpoint STAFF_NUDGE cũ (3 ngày, có viewing) chỉ được hoàn tất dữ liệu, không gửi lại.
      const key = dto.type === 'STAFF_NUDGE' && dto.viewingId > 0 ? `STAFF_NUDGE:${dto.leadId}` : SCHEDULED_FOLLOWUPS.includes(dto.type)
        ? `${dto.type}:${dto.leadId}:${dto.viewingId}:${new Date(dto.viewingTime).toISOString()}`
        : `${dto.type}:${dto.leadId}`;
      const repo = m.getRepository(FollowupTask);
      let task = await repo.findOne({ where: { taskKey: key }, lock: { mode: 'pessimistic_write' } });
      if (!task && dto.type === 'FEEDBACK') {
        const legacy = await repo.findOne({ where: { taskKey: `FEEDBACK:${dto.leadId}` }, lock: { mode: 'pessimistic_write' } });
        if (legacy?.viewingId === dto.viewingId && legacy.viewingTime.getTime() === new Date(dto.viewingTime).getTime()) task = legacy;
      }
      if (task?.state === 'COMPLETED' || task?.state === 'REVIEW' || task?.state === 'CANCELLED') return { claimed: false, reason: task.state };
      if (task && task.owner !== dto.owner && task.leaseUntil > now) return { claimed: false, reason: 'Tác vụ đang được execution khác xử lý' };
      if (task?.state === 'ACTION_STARTED') {
        task.state = 'REVIEW'; task.error = 'Không xác định dịch vụ ngoài đã nhận tác vụ hay chưa; không tự gửi lại';
        await repo.save(task);
        await m.getRepository(LeadEvent).save({ leadId: task.leadId, type: 'FOLLOWUP_FAILED', note: `${task.type}: REVIEW: ${task.error}` });
        return { claimed: false, reason: 'REVIEW' };
      }
      if (task && task.availableAt > now) return { claimed: false, reason: 'Đang chờ thử lại' };
      if (task?.state !== 'ACTION_DONE' && (!s || s.viewing_id !== dto.viewingId || new Date(s.viewing_time).getTime() !== new Date(dto.viewingTime).getTime()))
        return { claimed: false, reason: 'Lịch đã thay đổi hoặc không tồn tại' };
      // ACTION_DONE resumes only database finalization, even if the lead has progressed meanwhile.
      if (dto.type === 'REBOOK_INVITE' && task?.state !== 'ACTION_DONE' && s) {
        if (s.viewing_status !== 'NO_SHOW' || !s.no_show_at || new Date(s.no_show_at) > now || s.rebook_sent)
          return { claimed: false, reason: 'Không có buổi vắng cần mời lại' };
        const reason = rebookBlock(s, now);
        if (reason) {
          task ??= repo.create({ taskKey: key, type: dto.type, leadId: dto.leadId, viewingId: dto.viewingId,
            viewingTime: new Date(dto.viewingTime), owner: dto.owner, token: randomUUID(), result: {} });
          await this.skipRebooking(m, task, reason);
          return { claimed: false, reason };
        }
      }
      if (task?.state !== 'ACTION_DONE' && (!s || !isFollowupDue(s, dto.type, now))) return { claimed: false, reason: 'Không còn đủ điều kiện' };
      let statusChanged = false;
      if (dto.type === 'EXPIRE_LEAD' && s?.status === 'NEW' && task?.state !== 'ACTION_DONE') {
        const changed = await m.getRepository(Lead).update({ id: dto.leadId, status: 'NEW' }, {
          status: 'LOST', lostReason: 'EXPIRED', approvalUrl: null,
        });
        if (changed.affected !== 1) return { claimed: false, reason: 'Lead đã được xử lý' };
        await closeFeedbackWork(m, dto.leadId, 'Lịch chưa duyệt đã quá hạn, khách đã đóng');
        const viewing = await m.getRepository(Viewing).update({ id: dto.viewingId, status: 'NEW' }, { status: 'CANCELLED' });
        if (viewing.affected !== 1) throw new ConflictException('Lịch đã thay đổi, không đóng lịch cũ');
        if (m.connection?.hasMetadata?.(ViewingRescheduleTask)) {
          await m.getRepository(ViewingRescheduleTask).update(
            { viewingId: dto.viewingId, status: 'OPEN' },
            { status: 'CANCELLED', resolvedAt: now, resolvedBy: 'Hệ thống (L2)', resolutionNote: 'Lịch quá hạn không duyệt' },
          );
        }
        await m.getRepository(LeadEvent).save({ leadId: dto.leadId, type: 'LEAD_EXPIRED', note: `L2 ${key}` });
        await m.getRepository(LeadEvent).save({ leadId: dto.leadId, type: 'STATUS_CHANGED', note: 'NEW -> LOST: EXPIRED - Quá hạn không xử lý' });
        statusChanged = true;
      }
      task ??= repo.create({ taskKey: key, leadId: dto.leadId, viewingId: dto.viewingId,
        viewingTime: new Date(dto.viewingTime), type: dto.type, result: {} });
      if (task.owner !== dto.owner || task.state === 'FAILED' || !task.token) task.token = randomUUID();
      task.owner = dto.owner;
      if (task.state !== 'ACTION_DONE') task.state = 'CLAIMED';
      task.leaseUntil = new Date(now.getTime() + LEASE_MS); task.availableAt = now; task.error = null;
      await repo.save(task);
      return { claimed: true, taskId: task.id, token: task.token, resume: task.state === 'ACTION_DONE', statusChanged };
    });
    if (result.statusChanged) this.leads.notifyFollowupStatusChanged(dto.leadId).catch(err => this.logger.warn(String(err)));
    return result;
  }

  private async locked(m: EntityManager, id: number, token?: string): Promise<FollowupTask> {
    const repo = m.getRepository(FollowupTask);
    const initial = await repo.findOne({ where: { id } });
    if (!initial) throw new NotFoundException('Tác vụ không tồn tại');
    await m.query('SELECT id FROM leads WHERE id=$1 FOR UPDATE', [initial.leadId]);
    const task = await repo.findOneOrFail({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (token !== undefined && task.token !== token) throw new ConflictException('Execution không còn sở hữu tác vụ');
    return task;
  }

  async start(id: number, token: string, executionId?: string) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.start(id, token, executionId);
    return this.db.transaction(async m => {
      const task = await this.locked(m, id, token);
      if (LEGACY_MARKETING_FOLLOWUPS.includes(task.type)) {
        return { allowed: false, reason: 'Tác vụ marketing đã ngừng hoạt động' };
      }
      if (task.state !== 'CLAIMED' || task.leaseUntil <= new Date()) return { allowed: false, reason: task.state };
      const s = await this.snapshot(m, task.leadId, task.type, task.viewingId);
      const now = new Date();
      const sameVisit = s && s.viewing_id === task.viewingId && new Date(s.viewing_time).getTime() === task.viewingTime.getTime();
      if (task.type === 'REBOOK_INVITE') {
        const reason = sameVisit ? rebookBlock(s, now) : 'Lịch đã thay đổi';
        if (reason) {
          await this.skipRebooking(m, task, reason);
          return { allowed: false, skipped: true, reason };
        }
      }
      if (!sameVisit || !isFollowupDue(s, task.type, now))
        return { allowed: false, reason: 'Khách hoặc lịch không còn đủ điều kiện' };
      const emailTask = ['REMINDER', 'FEEDBACK', 'REBOOK_INVITE'].includes(task.type);
      const prevDelivery: DeliveryEvidence = task.result?.delivery ?? {};
      task.result = {
        ...task.result,
        delivery: {
          ...prevDelivery,
          executionId: executionId ?? prevDelivery.executionId ?? task.owner,
          channel: emailTask ? 'EMAIL' : 'INTERNAL',
          recipientMasked: emailTask ? maskEmailAddress(s.email) : `user:${s.assigned_user_id ?? 'manager'}`,
          attemptedAt: new Date().toISOString(),
        },
      };
      task.state = 'ACTION_STARTED';
      task.leaseUntil = new Date(Date.now() + LEASE_MS);
      await m.getRepository(FollowupTask).save(task);
      return task.type === 'REBOOK_INVITE' ? { allowed: true, email: s.email!.trim() } : { allowed: true };
    });
  }

  async actionDone(id: number, dto: ActionDoneDto) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.actionDone(id, dto);
    return this.db.transaction(async m => {
      const task = await this.locked(m, id, dto.token);
      if (task.state === 'ACTION_DONE' || task.state === 'COMPLETED') return { ok: true };
      if (task.state !== 'ACTION_STARTED') throw new ConflictException('Tác vụ chưa bắt đầu gửi');
      const prevDelivery: DeliveryEvidence = task.result?.delivery ?? {};
      task.result = {
        ...task.result,
        delivery: {
          ...prevDelivery,
          ...(dto.executionId ? { executionId: dto.executionId } : {}),
          ...(dto.channel ? { channel: dto.channel } : {}),
          ...(dto.recipientMasked ? { recipientMasked: dto.recipientMasked } : {}),
          ...(dto.receipt ? { receipt: dto.receipt } : {}),
        },
      };
      task.state = 'ACTION_DONE';
      await m.getRepository(FollowupTask).save(task);
      return { ok: true };
    });
  }

  async complete(id: number, token: string) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.complete(id, token);
    const result = await this.db.transaction(async m => {
      const task = await this.locked(m, id, token);
      if (task.state === 'COMPLETED') return { ok: true, leadId: task.leadId, statusChanged: false };
      if (task.state !== 'ACTION_DONE') throw new ConflictException('Chưa xác nhận gửi thành công');
      const receipt = task.result?.delivery?.receipt;
      await m.getRepository(LeadEvent).save({
        leadId: task.leadId,
        type: task.type === 'STAFF_NUDGE' && task.viewingId > 0 ? 'STAFF_NUDGE_SENT' : EVENTS[task.type],
        note: `L2 ${task.taskKey}${receipt ? ` [receipt=${receipt}]` : ''}`,
      });
      task.state = 'COMPLETED'; task.error = null;
      await m.getRepository(FollowupTask).save(task);
      return { ok: true, leadId: task.leadId, statusChanged: false };
    });
    if (result.statusChanged) this.leads.notifyFollowupStatusChanged(result.leadId).catch(err => this.logger.warn(String(err)));
    return result;
  }

  async fail(id: number, dto: FailFollowupDto) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.fail(id, dto);
    return this.db.transaction(async m => {
      const task = await this.locked(m, id, dto.token);
      if (task.state === 'COMPLETED' || task.state === 'CANCELLED') return { state: task.state };
      const forceBeforeSend = dto.phase === 'BEFORE_SEND' && task.state !== 'ACTION_STARTED' && task.state !== 'REVIEW';
      task.state = forceBeforeSend
        ? 'FAILED'
        : task.state === 'ACTION_STARTED' || task.state === 'REVIEW' || dto.phase === 'AFTER_SEND'
          ? 'REVIEW'
          : task.state === 'ACTION_DONE'
            ? 'ACTION_DONE'
            : 'FAILED';
      task.error = dto.error;
      // Lần quét kế tiếp có thể thử lại lỗi trước gửi trong cửa sổ 2 giờ. REVIEW vẫn bị chặn.
      task.availableAt = new Date(Date.now() + (task.type === 'REBOOK_INVITE' ? 0 : RETRY_MS)); task.leaseUntil = new Date(0);
      await m.getRepository(FollowupTask).save(task);
      await m.getRepository(LeadEvent).save({ leadId: task.leadId, type: 'FOLLOWUP_FAILED', note: `${task.type}: ${task.state}: ${dto.error}` });
      return { state: task.state };
    });
  }

  // Operator uses this only after checking the external provider's delivery history.
  async resolve(id: number, dto: ResolveFollowupDto) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.resolve(id, dto);
    await this.db.transaction(async m => {
      const task = await this.locked(m, id, dto.token);
      if (task.state !== 'REVIEW') throw new ConflictException('Chỉ xử lý thủ công tác vụ REVIEW');
      const prevDelivery: DeliveryEvidence = task.result?.delivery ?? {};
      task.result = {
        ...task.result,
        delivery: {
          ...prevDelivery,
          ...(dto.receipt ? { receipt: dto.receipt } : {}),
          ...(dto.note ? { resolutionNote: dto.note.trim() } : {}),
          ...(dto.resolvedBy ? { resolvedBy: dto.resolvedBy } : {}),
          resolvedAt: new Date().toISOString(),
        },
      };
      if (dto.resolution === 'delivered') {
        task.state = 'ACTION_DONE'; task.availableAt = new Date(0);
      } else {
        // Tác vụ marketing cũ không được chạy lại: đóng lịch sử sau khi đối soát không gửi.
        task.state = LEGACY_MARKETING_FOLLOWUPS.includes(task.type) ? 'COMPLETED' : 'FAILED';
        task.availableAt = new Date(Date.now() + (task.type === 'REBOOK_INVITE' ? 0 : RETRY_MS));
      }
      task.leaseUntil = new Date(0);
      await m.getRepository(FollowupTask).save(task);
    });
    return dto.resolution === 'delivered' ? this.complete(id, dto.token) : { ok: true };
  }

  async listReviewTasks() {
    const tasks = await this.db.getRepository(FollowupTask)
      .createQueryBuilder('t')
      .where("t.state = 'REVIEW' OR (t.state = 'ACTION_STARTED' AND t.lease_until <= now())")
      .orderBy('t.updated_at', 'DESC')
      .limit(200)
      .getMany();
    return tasks.map(({ token: _hidden, ...rest }) => rest);
  }

  async adminResolve(id: number, dto: AdminResolveFollowupDto, user: AuthUser) {
    if (this.ladder && await this.ladder.owns(id)) return this.ladder.adminResolve(id, dto, user);
    if (!dto.note?.trim()) throw new BadRequestException('Cần ghi kết quả và căn cứ đối soát');
    const info = await this.db.transaction(async m => {
      const task = await this.locked(m, id);
      if (task.state !== 'REVIEW' && !(task.state === 'ACTION_STARTED' && task.leaseUntil <= new Date())) {
        throw new ConflictException('Tác vụ chưa ở trạng thái cần đối soát');
      }
      const prevDelivery: DeliveryEvidence = task.result?.delivery ?? {};
      task.result = {
        ...task.result,
        delivery: {
          ...prevDelivery,
          ...(dto.receipt ? { receipt: dto.receipt } : {}),
          resolutionNote: dto.note.trim(),
          resolvedBy: user.name,
          resolvedAt: new Date().toISOString(),
        },
      };
      if (dto.resolution === 'delivered') {
        task.state = 'ACTION_DONE';
        task.availableAt = new Date(0);
      } else {
        task.state = LEGACY_MARKETING_FOLLOWUPS.includes(task.type) ? 'COMPLETED' : 'FAILED';
        task.availableAt = new Date(0);
      }
      task.leaseUntil = new Date(0);
      await m.getRepository(FollowupTask).save(task);
      return { token: task.token, shouldComplete: dto.resolution === 'delivered' };
    });
    return info.shouldComplete ? this.complete(id, info.token) : { ok: true };
  }
}
