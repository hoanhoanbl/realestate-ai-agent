import {
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// Một khách có thể có nhiều buổi. Đổi giờ trực tiếp giữ nguyên mã buổi.
// NEW (chờ xem) -> ATTENDED (khách có đến) | NO_SHOW (khách không đến, đã đóng) | CANCELLED (huỷ)
export const VIEWING_STATUSES = ['NEW', 'ATTENDED', 'NO_SHOW', 'CANCELLED'];

@Entity('viewings')
export class Viewing {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'property_id' })
  propertyId: number;

  @Column({ name: 'lead_id' })
  leadId: number;

  @Column({ name: 'viewing_time', type: 'timestamptz', nullable: true })
  viewingTime: Date;

  // Chỉ ghi khi điểm danh vắng và không hẹn lại ngay. Lịch sử cũ không suy đoán từ giờ hẹn.
  @Column({ name: 'no_show_at', type: 'timestamptz', nullable: true })
  noShowAt?: Date | null;

  @Column({ default: 'NEW' })
  status: string;

  // Lúc tạo buổi xem. Buổi có trước cột này để trống. Dùng để biết luồng 1 đã chấm điểm quá lâu chưa.
  @Column({ name: 'created_at', type: 'timestamptz', nullable: true, default: () => 'now()' })
  createdAt?: Date | null;

  // Link cho khách tự huỷ / xin đổi lịch (/lich/<token>). Lịch cũ trước khi có cột này thì để trống.
  @Index({ unique: true })
  @Column({ name: 'manage_token', type: 'varchar', length: 64, nullable: true })
  manageToken: string | null;
}
