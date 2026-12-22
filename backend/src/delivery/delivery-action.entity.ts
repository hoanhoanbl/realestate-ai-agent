import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const DELIVERY_WORKFLOWS = ['L1B', 'L2', 'L3', 'L5', 'L9'] as const;
export type DeliveryWorkflow = (typeof DELIVERY_WORKFLOWS)[number];

export const DELIVERY_CHANNELS = ['EMAIL', 'TELEGRAM', 'AI', 'INTERNAL'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export const DELIVERY_STATUSES = [
  'STARTED',
  'DELIVERED',
  'COMPLETED',
  'FAILED_BEFORE_SEND',
  'REVIEW',
  'SKIPPED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

// Dấu kết quả gửi theo từng hành động (harden-core-n8n-workflows mục 3).
// action_key là khóa chống gửi trùng (vd: L1B_APPROVED:42:2026-12-22T02:00:00.000Z, L5_MANAGER_ALERT:15).
@Entity('delivery_actions')
export class DeliveryAction {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ name: 'action_key', type: 'varchar', length: 200 })
  actionKey: string;

  @Column({ type: 'varchar', length: 20 })
  workflow: DeliveryWorkflow;

  @Column({ name: 'action_type', type: 'varchar', length: 60 })
  actionType: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 40 })
  entityType: string;

  @Index()
  @Column({ name: 'entity_id', type: 'integer' })
  entityId: number;

  @Index()
  @Column({ name: 'lead_id', type: 'integer', nullable: true })
  leadId: number | null;

  @Column({ name: 'execution_id', type: 'varchar', length: 120, nullable: true })
  executionId: string | null;

  @Column({ type: 'varchar', length: 30 })
  channel: DeliveryChannel;

  @Column({ name: 'recipient_masked', type: 'varchar', length: 160, nullable: true })
  recipientMasked: string | null;

  @Index()
  @Column({ type: 'varchar', length: 30, default: 'STARTED' })
  status: DeliveryStatus;

  @Column({ type: 'varchar', length: 255, nullable: true })
  receipt: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'resolution_note', type: 'text', nullable: true })
  resolutionNote: string | null;

  @Column({ name: 'resolved_by', type: 'varchar', length: 120, nullable: true })
  resolvedBy: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'attempt_count', type: 'integer', default: 1 })
  attemptCount: number;

  @Column({ type: 'jsonb', default: {} })
  metadata: Record<string, unknown>;

  @Column({ name: 'attempted_at', type: 'timestamptz' })
  attemptedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
