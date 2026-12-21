import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import type { AuthUser } from '../auth/auth.types';
import { DeliveryActionsService } from './delivery-actions.service';
import {
  BeginDeliveryActionDto,
  MarkDeliveryDeliveredDto,
  MarkDeliveryFailedDto,
  ResolveDeliveryActionDto,
} from './delivery-actions.dto';

@Controller('delivery-actions')
@UseGuards(WebhookSecretGuard)
export class DeliveryActionsController {
  constructor(private readonly service: DeliveryActionsService) {}

  @Post('begin')
  begin(@Body() dto: BeginDeliveryActionDto) {
    return this.service.begin(dto);
  }

  @Post(':id/delivered')
  delivered(@Param('id', ParseIntPipe) id: number, @Body() dto: MarkDeliveryDeliveredDto) {
    return this.service.markDelivered(id, dto);
  }

  @Post(':id/complete')
  complete(@Param('id', ParseIntPipe) id: number, @Body() dto: MarkDeliveryDeliveredDto) {
    return this.service.markCompleted(id, dto);
  }

  @Post(':id/fail')
  fail(@Param('id', ParseIntPipe) id: number, @Body() dto: MarkDeliveryFailedDto) {
    return this.service.markFailed(id, dto);
  }
}

@Controller('delivery-actions/review')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('MANAGER')
export class DeliveryActionsReviewController {
  constructor(private readonly service: DeliveryActionsService) {}

  @Get()
  list() {
    return this.service.listReview();
  }

  @Post(':id/resolve')
  resolve(@Param('id', ParseIntPipe) id: number, @Body() dto: ResolveDeliveryActionDto, @Req() req: { user: AuthUser }) {
    return this.service.resolve(id, dto, req.user);
  }
}
