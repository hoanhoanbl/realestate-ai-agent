import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type UserRole = 'MANAGER' | 'SALE';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  email: string;

  @Column()
  name: string;

  @Column({ name: 'password_hash', select: false })
  passwordHash: string;

  @Column({ type: 'varchar', length: 20 })
  role: UserRole;

  // false = quản lý đã khoá: không đăng nhập được, token cũ hết hiệu lực, không được chia khách
  @Column({ default: true })
  active: boolean;

  // Tăng khi đổi/đặt lại mật khẩu hoặc khoá tài khoản; token mang số cũ bị từ chối
  @Column({ name: 'token_version', type: 'int', default: 0, select: false })
  tokenVersion: number;

  @Column({ name: 'telegram_chat_id', type: 'varchar', length: 40, nullable: true })
  telegramChatId: string | null;

  @Column({ name: 'accepting_leads', default: true })
  acceptingLeads: boolean;

  @Column({ name: 'last_assigned_at', type: 'timestamptz', nullable: true })
  lastAssignedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
