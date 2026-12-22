import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import type { AuthUser } from '../auth/auth.types';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import { FollowupsService } from './followups.service';
import { ActionDoneDto, AdminResolveFollowupDto, ClaimFollowupDto, FailFollowupDto, TaskTokenDto, ResolveFollowupDto } from './followup.dto';

@Controller('followups')
@UseGuards(WebhookSecretGuard)
export class FollowupsController {
  constructor(private readonly service: FollowupsService) {}

  @Post('claim')
  claim(@Body() dto: ClaimFollowupDto) { return this.service.claim(dto); }

  @Post(':id/start')
  start(@Param('id', ParseIntPipe) id: number, @Body() dto: TaskTokenDto) {
    return this.service.start(id, dto.token, dto.executionId);
  }

  @Post(':id/action-done')
  done(@Param('id', ParseIntPipe) id: number, @Body() dto: ActionDoneDto) { return this.service.actionDone(id, dto); }

  @Post(':id/complete')
  complete(@Param('id', ParseIntPipe) id: number, @Body() dto: TaskTokenDto) { return this.service.complete(id, dto.token); }

  @Post(':id/fail')
  fail(@Param('id', ParseIntPipe) id: number, @Body() dto: FailFollowupDto) { return this.service.fail(id, dto); }

  @Post(':id/resolve')
  resolve(@Param('id', ParseIntPipe) id: number, @Body() dto: ResolveFollowupDto) { return this.service.resolve(id, dto); }
}

// Tách controller quản trị đối soát khỏi controller dùng X-Webhook-Secret.
@Controller('followups/review')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('MANAGER')
export class FollowupsReviewController {
  constructor(private readonly service: FollowupsService) {}

  @Get()
  listReview() { return this.service.listReviewTasks(); }

  @Post(':id/resolve')
  adminResolve(@Param('id', ParseIntPipe) id: number, @Body() dto: AdminResolveFollowupDto, @Req() req: { user: AuthUser }) {
    return this.service.adminResolve(id, dto, req.user);
  }
}
