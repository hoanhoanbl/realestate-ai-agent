import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';

export class UpdateViewingDto {
  @IsISO8601()
  viewingTime: string;
}

// Nhân viên đặt lịch xem hộ khách. Không kèm múi giờ thì hiểu là giờ Việt Nam
export class BookForLeadDto {
  @IsInt()
  @Min(1)
  propertyId: number;

  @IsISO8601()
  viewingTime: string;
}

// Nhân viên ghi nhận kết quả buổi xem
export class AttendanceDto {
  @IsIn(['ATTENDED', 'NO_SHOW'])
  outcome: string;

  // CLOSE chỉ kết thúc buổi xem. RESCHEDULE đổi giờ ngay, không mời hẹn lại.
  @ValidateIf((o: AttendanceDto) => o.outcome === 'NO_SHOW')
  @IsIn(['RESCHEDULE', 'CLOSE'])
  next?: string;

  @ValidateIf((o: AttendanceDto) => o.outcome === 'NO_SHOW' && o.next === 'RESCHEDULE')
  @IsISO8601()
  viewingTime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Khách xin đổi lịch qua link trong email
export class RescheduleRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Khách tự cấp hoặc rút quyền nhận email chăm sóc L9 qua link quản lý lịch
export class UpdateCareEmailConsentDto {
  @IsBoolean()
  consent: boolean;
}

// Nhân viên đóng yêu cầu đổi giờ (ví dụ khách đồng ý giữ giờ cũ sau khi trao đổi)
export class ResolveRescheduleTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class L1bPrepareDto {
  @IsIn(['approved', 'rescheduled', 'reschedule_requested'])
  event: 'approved' | 'rescheduled' | 'reschedule_requested';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  by?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  executionId?: string;

  // Giờ hẹn mà lần chạy đã đọc để soạn thư; khác giờ hiện tại thì không gửi
  @IsOptional()
  @IsISO8601()
  viewingTime?: string;
}

export class L1bFailDto {
  @IsIn(['approved', 'rescheduled', 'reschedule_requested'])
  event: 'approved' | 'rescheduled' | 'reschedule_requested';

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  error: string;

  // Không có khi luồng chưa thử gửi (khách không có email)
  @IsOptional()
  @IsInt()
  actionId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  executionId?: string;
}

export class L1bFinalizeDto {
  @IsIn(['approved', 'rescheduled', 'reschedule_requested'])
  event: 'approved' | 'rescheduled' | 'reschedule_requested';

  @IsISO8601()
  viewingTime: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  by?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  receipt?: string;

  @IsOptional()
  actionId?: number;
}
