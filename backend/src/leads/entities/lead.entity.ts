import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('leads')
export class Lead {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column()
  phone: string;

  // Không unique: dữ liệu cũ có thể trùng, việc gộp khách phải được duyệt riêng.
  @Index('idx_leads_phone_normalized')
  @Column({ name: 'phone_normalized', type: 'varchar', length: 20, nullable: true })
  phoneNormalized: string | null;

  @Index('idx_leads_assigned_user')
  @Column({ name: 'assigned_user_id', type: 'integer', nullable: true })
  assignedUserId: number | null;

  @Column({ name: 'assigned_at', type: 'timestamptz', nullable: true })
  assignedAt: Date | null;

  @Column({ name: 'response_due_at', type: 'timestamptz', nullable: true })
  responseDueAt: Date | null;

  @Column({ name: 'first_response_at', type: 'timestamptz', nullable: true })
  firstResponseAt: Date | null;

  // Lần đầu liên hệ được với khách (FE-43; ghi bởi FE-44). Khác first_response_at: đó là lúc sale phản hồi,
  // đây là lúc nói chuyện được với khách. Null nghĩa là chưa liên hệ được.
  @Column({ name: 'contacted_at', type: 'timestamptz', nullable: true })
  contactedAt: Date | null;

  @Column({ name: 'interested_property_ids', type: 'integer', array: true, nullable: true })
  interestedPropertyIds: number[] | null;

  @Column({ type: 'bigint', nullable: true })
  budget: number | null;

  @Column({ type: 'text', nullable: true })
  needs: string | null;

  @Column({ type: 'integer', nullable: true })
  score: number | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  level: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'ai_reply', type: 'text', nullable: true })
  aiReply: string | null;

  @Column({ name: 'email_sent', type: 'boolean', nullable: true })
  emailSent: boolean | null;

  @Column({ name: 'staff_notified', type: 'boolean', nullable: true })
  staffNotified: boolean | null;

  @Column({ name: 'automation_status', type: 'varchar', length: 20, default: 'PENDING' })
  automationStatus: string;

  @Column({ name: 'automation_error', type: 'text', nullable: true })
  automationError: string | null;

  @Column({ name: 'event_id', type: 'varchar', length: 100, nullable: true })
  eventId: string | null;

  @Column({ type: 'varchar', length: 50, default: 'NEW' })
  status: string;

  // Lý do khi status = LOST (xem LOST_REASONS). Khách mất trước khi có cột này thì để trống.
  @Column({ name: 'lost_reason', type: 'varchar', length: 30, nullable: true })
  lostReason: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  source: string | null;

  @Column({ name: 'mautic_contact_id', type: 'integer', nullable: true })
  mauticContactId: number | null;

  @Column({ name: 'mautic_points', type: 'integer', default: 0 })
  mauticPoints: number;

  @Column({ name: 'consent_marketing', type: 'boolean', default: false })
  consentMarketing: boolean;

  // Quyền nhận email chăm sóc hồ sơ của L9 (tách biệt hoàn toàn với consent_marketing lịch sử).
  @Column({ name: 'care_email_consent', type: 'boolean', default: false })
  careEmailConsent: boolean;

  @Column({ name: 'care_email_consent_email', type: 'varchar', length: 254, nullable: true })
  careEmailConsentEmail: string | null;

  @Column({ name: 'care_email_consent_at', type: 'timestamptz', nullable: true })
  careEmailConsentAt: Date | null;

  @Column({ name: 'care_email_consent_source', type: 'varchar', length: 50, nullable: true })
  careEmailConsentSource: string | null;

  @Column({ name: 'care_email_consent_version', type: 'varchar', length: 30, nullable: true })
  careEmailConsentVersion: string | null;

  @Column({ name: 'care_email_revoked_at', type: 'timestamptz', nullable: true })
  careEmailRevokedAt: Date | null;

  @Column({ name: 'approval_url', type: 'text', nullable: true, select: false })
  approvalUrl: string | null;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
  })
  createdAt: Date;
}
