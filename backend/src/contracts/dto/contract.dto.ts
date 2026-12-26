import { Transform } from 'class-transformer';
import { Equals, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateBy } from 'class-validator';
import { isDrawablePng } from '../archive/contract-pdf';
import { CONTRACT_SETTLEMENTS, type ContractSettlement } from '../entities/contract.entity';

// 1.000 tỷ đồng: chặn gõ nhầm thừa số 0
const MAX_VND = 1_000_000_000_000;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateContractDto {
  @IsInt()
  @Min(1)
  leadId: number;

  // Số tiền đặt cọc (VND)
  @IsInt()
  @Min(1)
  @Max(MAX_VND)
  depositAmount: number;

  // Giá đã thoả thuận với khách (VND). Bỏ trống thì hợp đồng theo giá niêm yết của căn.
  // Không có API sửa giá sau khi lập: muốn đổi thì huỷ hợp đồng đang soạn rồi lập lại.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_VND)
  agreedPrice?: number;

  // Căn khách muốn cọc. Bỏ trống thì lấy căn của buổi xem đã đến gần nhất.
  // Có giá trị thì khách phải có buổi xem đã đến của đúng căn đó.
  @IsOptional()
  @IsInt()
  @Min(1)
  propertyId?: number;
}

export class RejectContractDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

// Quản lý huỷ hợp đồng đã ký (LH-23). Quy tắc giữa settlement, tiền cọc đã nhận và refundAmount nằm ở service
export class CancelSignedContractDto {
  @IsIn(CONTRACT_SETTLEMENTS, { message: 'Chọn cách xử lý tiền cọc' })
  settlement: ContractSettlement;

  // Số tiền trả lại khách, bắt buộc khi REFUNDED. COMPENSATED do backend tính theo Điều 4
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2 * MAX_VND)
  refundAmount?: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Cần ghi lý do huỷ' })
  @MaxLength(300)
  reason: string;
}

// n8n gửi bản nháp về sau khi soạn xong
export class DraftContractDto {
  @IsString()
  @MaxLength(200)
  title: string;

  @IsString()
  @IsNotEmpty()
  content: string;

  @IsString()
  aiReview: string;

  @IsString()
  @IsNotEmpty()
  resumeUrl: string;
}

export class ExpireContractDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class SignContractDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  signerName: string;

  // Ảnh chữ ký trên canvas (vẽ hoặc gõ tên), dạng data URL PNG
  @IsString()
  @ValidateBy({ name: 'isPngDataUrl', validator: { validate: isDrawablePng, defaultMessage: () => 'signature phải là ảnh PNG dạng data URL' } })
  @MaxLength(90000, { message: 'signature quá lớn' })
  signature: string;

  @Equals(true, { message: 'Phải đồng ý với nội dung hợp đồng' })
  agree: boolean;
}
