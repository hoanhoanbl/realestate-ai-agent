import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { WebhookSecretGuard } from './webhook-secret.guard';

// Global để module nào cũng dùng được JwtAuthGuard / RolesGuard / WebhookSecretGuard mà không phải import lại
@Global()
@Module({
  imports: [
    UsersModule,
    // Đăng nhập: mặc định 10 lần / 10 phút cho mỗi IP + email (LOGIN_RATE_LIMIT, LOGIN_RATE_TTL_MS)
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'login',
            ttl: Number(config.get('LOGIN_RATE_TTL_MS')) || 600000,
            limit: Number(config.get('LOGIN_RATE_LIMIT')) || 10,
          },
        ],
        errorMessage: 'Bạn thử đăng nhập quá nhiều lần, vui lòng đợi vài phút rồi thử lại',
      }),
    }),
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret) throw new Error('Thiếu biến môi trường JWT_SECRET');
        return { secret, signOptions: { expiresIn: '8h' } };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, RolesGuard, WebhookSecretGuard],
  exports: [JwtModule, JwtAuthGuard, RolesGuard, WebhookSecretGuard, UsersModule],
})
export class AuthModule {}
