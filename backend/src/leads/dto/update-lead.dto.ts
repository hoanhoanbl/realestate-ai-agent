import { Transform } from 'class-transformer';
import { IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Ô tuỳ chọn xoá được bằng null hoặc chuỗi rỗng
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
// Khác IsOptional: chỉ bỏ qua khi không gửi trường, còn null vẫn bị từ chối
const IfSent = () => ValidateIf((_, value) => value !== undefined);

// Chỉ các trường gửi lên mới được sửa. Người gửi, trạng thái, người phụ trách không nhận từ đây.
export class UpdateLeadDto {
  @IfSent()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @IfSent()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  budget?: number | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(5000)
  needs?: string | null;
}

export class ReopenLeadDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;

  // Chỉ quản lý: giao luôn cho người này; bỏ trống thì giữ người cũ, hoặc chia theo lượt khi người cũ không nhận khách
  @IsOptional()
  @IsInt()
  @Min(1)
  assignedUserId?: number;
}
