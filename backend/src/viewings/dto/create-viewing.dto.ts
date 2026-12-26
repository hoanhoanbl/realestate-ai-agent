import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateViewingDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEmail()
  email: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  // Chỉ lọc ký tự lạ; số chữ số do normalizePhone kiểm (cho phép cách viết "+84 0905 123 456")
  @Matches(/^[0-9+\s.()-]{8,25}$/, { message: 'phone không hợp lệ (8 đến 15 chữ số)' })
  phone: string;

  @IsInt()
  @Min(0)
  budget: number;

  @IsOptional()
  @IsString()
  needs?: string;

  @IsInt()
  @Min(1)
  propertyId: number;

  @IsISO8601()
  viewingTime: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  source?: string;

  @IsOptional()
  @IsBoolean()
  careEmailConsent?: boolean;

  // Id cuộc chat Telegram (FE-36): chỉ được dùng khi request mang X-Webhook-Secret, còn lại bị bỏ qua
  @IsOptional()
  @IsString()
  @MaxLength(40)
  chatId?: string;

  // Ô ẩn bẫy bot: người thật không thấy nên luôn để trống
  @IsOptional()
  @IsString()
  website?: string;
}
