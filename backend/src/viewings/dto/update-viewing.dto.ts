import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateViewingDto {
  @IsISO8601()
  viewingTime: string;
}

// Nhân viên ghi nhận kết quả buổi xem
export class AttendanceDto {
  @IsIn(['ATTENDED', 'NO_SHOW'])
  outcome: string;

  // Khách không đến: hẹn lại (giữ khách, đổi giờ) hoặc đóng (mất khách, lý do NO_SHOW)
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
