import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';

export class SetActiveDto {
  @IsBoolean()
  active: boolean;
}

// Độ dài, giá trị đã lộ kiểm ở service (users/password.ts)
export class ResetPasswordDto {
  @IsString()
  password: string;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty({ message: 'Hãy nhập mật khẩu hiện tại' })
  currentPassword: string;

  @IsString()
  newPassword: string;
}
