import { Body, Controller, Get, Headers, HttpCode, Logger, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import {
  AttendanceDto,
  BookForLeadDto,
  L1bFailDto,
  L1bFinalizeDto,
  L1bPrepareDto,
  RescheduleRequestDto,
  ResolveRescheduleTaskDto,
  UpdateCareEmailConsentDto,
  UpdateViewingDto,
} from './dto/update-viewing.dto';
import type { AuthUser } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ViewingsService } from './viewings.service';
import { CreateViewingDto } from './dto/create-viewing.dto';
import { Viewing } from './entities/viewing.entity';
import { BookingThrottlerGuard } from './booking-throttler.guard';
import { ChatLogsService } from '../chat-logs/chat-logs.service';

@Controller('viewings')
export class ViewingsController {
  private readonly logger = new Logger(ViewingsController.name);

  constructor(
    private readonly viewingsService: ViewingsService,
    private readonly chatLogs: ChatLogsService,
  ) {}

  @Post()
  @UseGuards(BookingThrottlerGuard)
  async create(
    @Body() createViewingDto: CreateViewingDto,
    @Headers('x-webhook-secret') secret?: string,
  ): Promise<{ viewing: { id: number; viewingTime: Date }; lead: { id: number } }> {
    const { chatId, ...booking } = createViewingDto;
    const result = await this.viewingsService.create(booking);
    // Endpoint công khai: chỉ n8n (có secret) mới được gắn chat; khách ngoài gửi chatId thì bỏ qua
    const expected = process.env.WEBHOOK_SECRET;
    if (chatId && expected && secret === expected) {
      await this.chatLogs.linkChat(chatId, result.lead.id).catch((err: Error) =>
        this.logger.error(`Không gắn được chat vào lead ${result.lead.id}: ${err.message}`),
      );
    }
    // Chỉ trả mã: số điện thoại gõ vào có thể là của người khác, không được trả hồ sơ đã lưu của họ
    return {
      viewing: { id: result.viewing.id, viewingTime: result.viewing.viewingTime },
      lead: { id: result.lead.id },
    };
  }

  // Công khai: danh sách khung giờ của một căn để form đặt lịch hiện khung đã kín
  @Get('slots')
  getSlots(@Query('propertyId', ParseIntPipe) propertyId: number) {
    return this.viewingsService.getSlots(propertyId);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Req() req: { user: AuthUser }): Promise<Viewing[]> {
    return this.viewingsService.findAll(req.user);
  }

  @Get('schedule')
  @UseGuards(JwtAuthGuard)
  findSchedule(@Req() req: { user: AuthUser }) {
    return this.viewingsService.findSchedule(req.user);
  }

  // --- Khách tự quản lý lịch qua link trong email (không đăng nhập) ---

  @Get('manage/:token')
  getManageInfo(@Param('token') token: string) {
    return this.viewingsService.getManageInfo(token);
  }

  @Post('manage/:token/cancel')
  customerCancel(@Param('token') token: string) {
    return this.viewingsService.customerCancel(token);
  }

  @Post('manage/:token/reschedule-request')
  customerRescheduleRequest(@Param('token') token: string, @Body() dto: RescheduleRequestDto) {
    return this.viewingsService.customerRescheduleRequest(token, dto.note);
  }

  @Post('manage/:token/care-email-consent')
  @HttpCode(200)
  updateCustomerCareEmailConsent(@Param('token') token: string, @Body() dto: UpdateCareEmailConsentDto) {
    return this.viewingsService.updateCustomerCareEmailConsent(token, dto.consent);
  }

  @Get('reschedule-tasks')
  @UseGuards(JwtAuthGuard)
  listRescheduleTasks(@Req() req: { user: AuthUser }) {
    return this.viewingsService.listRescheduleTasks(req.user);
  }

  @Post(':id/reschedule-task/resolve')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  resolveRescheduleTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResolveRescheduleTaskDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.viewingsService.resolveRescheduleTask(id, dto, req.user);
  }

  // --- Nhân viên bấm Duyệt / Đổi giờ từ thông báo (không đăng nhập, token có chữ ký) ---

  @Get('staff-links/:token')
  previewStaffLink(@Param('token') token: string) {
    return this.viewingsService.previewStaffLink(token);
  }

  @Post('staff-links/:token/confirm')
  @HttpCode(200)
  confirmStaffLink(@Param('token') token: string) {
    return this.viewingsService.confirmStaffLink(token);
  }

  // n8n (luồng 1) xin link để gắn vào thông báo
  @Post(':id/staff-links')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  issueStaffLinks(@Param('id', ParseIntPipe) id: number) {
    return this.viewingsService.issueStaffLinks(id);
  }

  // n8n (luồng 1b): kiểm tra phiên bản buổi xem + bắt đầu dấu gửi chống trùng / phát hiện ca cần bù trạng thái
  @Post(':id/l1b-prepare')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  l1bPrepare(@Param('id', ParseIntPipe) id: number, @Body() dto: L1bPrepareDto) {
    return this.viewingsService.l1bPrepare(id, dto);
  }

  // n8n (luồng 1b): thư không gửi được; ghi lại và trả nội dung để luồng báo người phụ trách gọi khách
  @Post(':id/l1b-fail')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  l1bFail(@Param('id', ParseIntPipe) id: number, @Body() dto: L1bFailDto) {
    return this.viewingsService.l1bFail(id, dto);
  }

  // n8n (luồng 1b): lưu biên nhận và ghi VIEWING_CONFIRMATION_SENT sau khi SMTP đã nhận
  @Post(':id/l1b-finalize')
  @HttpCode(200)
  @UseGuards(WebhookSecretGuard)
  l1bFinalize(@Param('id', ParseIntPipe) id: number, @Body() dto: L1bFinalizeDto) {
    return this.viewingsService.l1bFinalize(id, dto);
  }

  // --- Nhân viên ---

  @Put(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateViewingDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.viewingsService.update(id, dto, req.user);
  }

  @Put(':id/attendance')
  @UseGuards(JwtAuthGuard)
  recordAttendance(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AttendanceDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.viewingsService.recordAttendance(id, dto, req.user);
  }
}

// Đặt lịch xem hộ khách, nằm dưới /leads vì làm từ hồ sơ khách
@Controller('leads')
export class LeadViewingsController {
  constructor(private readonly viewingsService: ViewingsService) {}

  @Post(':id/viewings')
  @UseGuards(JwtAuthGuard)
  book(@Param('id', ParseIntPipe) id: number, @Body() dto: BookForLeadDto, @Req() req: { user: AuthUser }) {
    return this.viewingsService.bookForLead(id, dto, req.user);
  }
}
