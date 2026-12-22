import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const RESCHEDULE_TASK_STATUSES = ['OPEN', 'RESOLVED', 'CANCELLED'] as const;
export type RescheduleTaskStatus = (typeof RESCHEDULE_TASK_STATUSES)[number];

// Công việc điều phối khi khách xin đổi giờ xem nhà (harden-core-n8n-workflows 2.5).
// Mỗi buổi xem chỉ có tối đa một việc OPEN; yêu cầu lặp cập nhật cùng việc đó.
@Entity('viewing_reschedule_tasks')
@Index('uq_viewing_reschedule_open', ['viewingId'], { unique: true, where: `status = 'OPEN'` })
export class ViewingRescheduleTask {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ name: 'viewing_id' })
  viewingId: number;

  @Index()
  @Column({ name: 'lead_id' })
  leadId: number;

  @Column({ name: 'requested_viewing_time', type: 'timestamptz' })
  requestedViewingTime: Date;

  @Column({ type: 'varchar', length: 20, default: 'OPEN' })
  status: RescheduleTaskStatus;

  @Column({ name: 'assigned_user_id', type: 'integer', nullable: true })
  assignedUserId: number | null;

  @Column({ name: 'due_at', type: 'timestamptz' })
  dueAt: Date;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ name: 'request_count', type: 'integer', default: 1 })
  requestCount: number;

  @Column({ name: 'last_requested_at', type: 'timestamptz' })
  lastRequestedAt: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'resolved_by', type: 'varchar', length: 120, nullable: true })
  resolvedBy: string | null;

  @Column({ name: 'resolution_note', type: 'text', nullable: true })
  resolutionNote: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
