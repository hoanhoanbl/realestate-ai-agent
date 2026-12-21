import { IsISO8601, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { FOLLOWUP_TYPES, type FollowupType } from './followup-task.entity';

export class ClaimFollowupDto {
  @IsInt() @Min(1) leadId: number;
  @IsInt() @Min(0) viewingId: number;
  @IsISO8601() viewingTime: string;
  @IsIn(FOLLOWUP_TYPES) type: FollowupType;
  @IsString() @MinLength(1) @MaxLength(120) owner: string;
  @IsOptional() @IsInt() @IsIn([1,3,7]) step?: number;
  @IsOptional() @IsInt() @Min(1) ladderTaskId?: number;
}
export class TaskTokenDto {
  @IsString() @MinLength(32) @MaxLength(64) token: string;
  @IsOptional() @IsString() @MaxLength(120) executionId?: string;
}
export class ActionDoneDto extends TaskTokenDto {
  @IsOptional() @IsString() @MaxLength(255) receipt?: string;
  @IsOptional() @IsString() @MaxLength(30) channel?: string;
  @IsOptional() @IsString() @MaxLength(160) recipientMasked?: string;
}
export class FailFollowupDto extends TaskTokenDto {
  @IsString() @MaxLength(500) error: string;
  @IsOptional() @IsIn(['BEFORE_SEND', 'AFTER_SEND']) phase?: 'BEFORE_SEND' | 'AFTER_SEND';
}
export class ResolveFollowupDto extends TaskTokenDto {
  @IsIn(['delivered', 'not-delivered']) resolution: 'delivered' | 'not-delivered';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsString() @MaxLength(255) receipt?: string;
  @IsOptional() @IsString() @MaxLength(120) resolvedBy?: string;
}
export class AdminResolveFollowupDto {
  @IsIn(['delivered', 'not-delivered']) resolution: 'delivered' | 'not-delivered';
  @IsString() @MinLength(1) @MaxLength(500) note: string;
  @IsOptional() @IsString() @MaxLength(255) receipt?: string;
}
