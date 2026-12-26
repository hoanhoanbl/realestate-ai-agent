import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { LeadViewingsController, ViewingsController } from './viewings.controller';
import { ViewingsService } from './viewings.service';
import { Viewing } from './entities/viewing.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { Lead } from '../leads/entities/lead.entity';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { ChatLogsModule } from '../chat-logs/chat-logs.module';
import { LeadsModule } from '../leads/leads.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Viewing, ViewingRescheduleTask, Lead, Property, User]),
    HttpModule,
    LeadsModule,
    ChatLogsModule,
    // Giới hạn form đặt lịch: mặc định 5 lần / 10 phút / IP (BOOKING_RATE_LIMIT, BOOKING_RATE_TTL_MS)
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'booking',
            ttl: Number(config.get('BOOKING_RATE_TTL_MS')) || 600000,
            limit: Number(config.get('BOOKING_RATE_LIMIT')) || 5,
          },
        ],
        errorMessage: 'Bạn gửi quá nhiều lần, vui lòng thử lại sau ít phút',
      }),
    }),
  ],
  controllers: [ViewingsController, LeadViewingsController],
  providers: [ViewingsService],
})
export class ViewingsModule {}
