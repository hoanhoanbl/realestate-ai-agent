import { Body, Controller, Get, HttpCode, Optional, Param, ParseIntPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { FeedbackService } from './feedback.service';
import { FeedbackOutboxService } from './feedback-outbox.service';
import { CreateFeedbackLinkDto, FeedbackAiResultDto, SubmitFeedbackDto } from './dto/feedback.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import type { AuthUser } from '../auth/auth.types';

@Controller('feedback')
export class FeedbackController {
  constructor(
    private readonly feedbackService: FeedbackService,
    @Optional() private readonly outbox?: FeedbackOutboxService,
  ) {}

  // --- Công khai (khách mở link trong email) ---

  @Get(':token')
  getPublic(@Param('token') token: string) {
    return this.feedbackService.getPublic(token);
  }

  @Post(':token')
  submit(@Param('token') token: string, @Body() dto: SubmitFeedbackDto) {
    return this.feedbackService.submit(token, dto);
  }

  // --- Cho n8n ---

  @Post('link/:leadId')
  @UseGuards(WebhookSecretGuard)
  createLink(@Param('leadId', ParseIntPipe) leadId: number, @Body() dto: CreateFeedbackLinkDto) {
    return this.feedbackService.createLink(leadId, dto?.viewingId);
  }

  @Put(':id/ai-result')
  @UseGuards(WebhookSecretGuard)
  saveAiResult(@Param('id', ParseIntPipe) id: number, @Body() dto: FeedbackAiResultDto) {
    return this.feedbackService.saveAiResult(id, dto);
  }

  // Luồng 5 ghi dấu tiếp nhận bền vững và lấy tiến độ 3 hành động độc lập (phân tích, cảnh báo, cảm ơn).
  @Post(':id/l5-ack')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  l5Ack(@Param('id', ParseIntPipe) id: number, @Body() body: { executionId?: string }) {
    return this.outbox!.acknowledge(id, body?.executionId);
  }

  @Post(':id/l5-complete')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  l5Complete(@Param('id', ParseIntPipe) id: number) {
    return this.outbox!.finalize(id);
  }

  @Post('outbox/process')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  processOutbox() {
    return this.outbox!.processDue();
  }

  // --- Cho admin ---

  @Get('lead/:leadId')
  @UseGuards(JwtAuthGuard)
  findByLead(@Param('leadId', ParseIntPipe) leadId: number, @Req() req: { user: AuthUser }) {
    return this.feedbackService.findByLead(leadId, req.user);
  }
}
