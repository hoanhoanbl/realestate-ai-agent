import { IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { DELIVERY_CHANNELS, DELIVERY_WORKFLOWS, type DeliveryChannel, type DeliveryWorkflow } from './delivery-action.entity';

export class BeginDeliveryActionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  actionKey: string;

  @IsIn(DELIVERY_WORKFLOWS)
  workflow: DeliveryWorkflow;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  actionType: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  entityType: string;

  @IsInt()
  @Min(0)
  entityId: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  leadId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  executionId?: string;

  @IsIn(DELIVERY_CHANNELS)
  channel: DeliveryChannel;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  recipientMasked?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class MarkDeliveryDeliveredDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  receipt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  executionId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class MarkDeliveryFailedDto {
  @IsIn(['BEFORE_SEND', 'AFTER_SEND'])
  phase: 'BEFORE_SEND' | 'AFTER_SEND';

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  executionId?: string;
}

export class ResolveDeliveryActionDto {
  @IsIn(['delivered', 'not-delivered'])
  resolution: 'delivered' | 'not-delivered';

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  receipt?: string;
}
