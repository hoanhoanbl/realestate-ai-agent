import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const OUTBOX_STATUSES = ['PENDING', 'DISPATCHED', 'COMPLETED', 'REVIEW'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

// Hàng chờ phát sự kiện L5 trong cùng giao dịch tạo phản hồi & feedback_work (harden-core-n8n-workflows mục 5).
@Entity('feedback_outbox_events')
export class FeedbackOutboxEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ name: 'event_id', type: 'varchar', length: 100 })
  eventId: string;

  @Index({ unique: true })
  @Column({ name: 'feedback_id', type: 'integer' })
  feedbackId: number;

  @Index()
  @Column({ name: 'lead_id', type: 'integer' })
  leadId: number;

  @Column({ type: 'jsonb' })
  payload: { eventId: string; feedbackId: number; leadId: number };

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: OutboxStatus;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ name: 'max_attempts', type: 'integer', default: 5 })
  maxAttempts: number;

  @Index()
  @Column({ name: 'next_attempt_at', type: 'timestamptz' })
  nextAttemptAt: Date;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ name: 'last_execution_id', type: 'varchar', length: 120, nullable: true })
  lastExecutionId: string | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
