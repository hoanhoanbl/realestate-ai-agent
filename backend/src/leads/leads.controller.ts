import {
  Body,
  Controller,
  Logger,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { LeadsService } from './leads.service';
import { LeadIntakeService } from './lead-intake.service';
import { AssignLeadDto, CreateLeadDto, IntakeLeadDto, LeadNoteDto } from './dto/create-lead.dto';
import { ReopenLeadDto, UpdateLeadDto } from './dto/update-lead.dto';
import { normalizePhone } from './intake-rules';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Lead } from './entities/lead.entity';
import { LeadEvent } from './entities/lead-event.entity';
import { UpdateAiResultDto } from './dto/update-ai-result.dto';
import { UpdateAutomationStatusDto } from './dto/update-automation-status.dto';
import { UpdateLeadStatusDto } from './dto/update-lead-status.dto';
import { CreateLeadEventDto } from './dto/create-lead-event.dto';
import { AdminStatusDto } from './dto/admin-status.dto';
import { ContactAttemptDto } from './dto/contact-attempt.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import { ChatLogsService } from '../chat-logs/chat-logs.service';

@Controller('leads')
export class LeadsController {
  private readonly logger = new Logger(LeadsController.name);

  constructor(
    private readonly leadsService: LeadsService,
    private readonly intake: LeadIntakeService,
    private readonly chatLogs: ChatLogsService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  create(@Body() dto: CreateLeadDto, @Req() req: { user: AuthUser }) {
    return this.intake.create(dto, req.user);
  }

  @Post('intake')
  @UseGuards(WebhookSecretGuard)
  async receive(@Body() dto: IntakeLeadDto) {
    const { chatId, ...lead } = dto;
    const result = await this.intake.create(lead);
    // Gắn lịch sử chat sau khi lead đã commit: lỗi gắn chỉ ghi log, không làm mất lead
    if (chatId) {
      await this.chatLogs.linkChat(chatId, result.lead.id).catch((err: Error) =>
        this.logger.error(`Không gắn được chat vào lead ${result.lead.id}: ${err.message}`),
      );
    }
    // Khách chat gõ số nào cũng được, và AI đọc được kết quả này: chỉ trả lại điều khách vừa viết cùng mã hồ sơ và
    // người phụ trách để báo sale. Không trả tên, email, điểm hay tiến độ của hồ sơ đã có.
    return {
      lead: {
        id: result.lead.id,
        name: dto.name,
        phone: normalizePhone(dto.phone),
        needs: dto.needs ?? null,
        assignedUserId: result.lead.assignedUserId,
      },
      created: result.created,
      reopened: result.reopened,
    };
  }

  // Đặt trước :id để không bị ParseIntPipe coi "lookup" là id.
  @Get('lookup')
  @UseGuards(JwtAuthGuard)
  async lookup(@Query('phone') phone: string, @Req() req: { user: AuthUser }) {
    return { lead: await this.intake.lookup(phone, req.user) };
  }

  @Put(':id/assignee')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  reassign(@Param('id', ParseIntPipe) id: number, @Body() dto: AssignLeadDto, @Req() req: { user: AuthUser }) {
    return this.intake.reassign(id, dto, req.user);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  updateInfo(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateLeadDto, @Req() req: { user: AuthUser }) {
    return this.intake.updateInfo(id, dto, req.user);
  }

  @Post(':id/reopen')
  @UseGuards(JwtAuthGuard)
  reopen(@Param('id', ParseIntPipe) id: number, @Body() dto: ReopenLeadDto, @Req() req: { user: AuthUser }) {
    return this.intake.reopen(id, dto, req.user);
  }

  @Post(':id/notes')
  @UseGuards(JwtAuthGuard)
  note(@Param('id', ParseIntPipe) id: number, @Body() dto: LeadNoteDto, @Req() req: { user: AuthUser }) {
    return this.intake.addNote(id, dto.note, req.user);
  }

  // --- Cho người dùng đăng nhập (web admin, app) ---

  @Post(':id/contacted')
  @UseGuards(JwtAuthGuard)
  contacted(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.leadsService.markContacted(id, req.user);
  }

  @Post(':id/contact-attempts')
  @UseGuards(JwtAuthGuard)
  contactAttempt(@Param('id', ParseIntPipe) id: number, @Body() dto: ContactAttemptDto, @Req() req: { user: AuthUser }) {
    return this.leadsService.recordContactAttempt(id, dto.result, req.user);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Req() req: { user: AuthUser }, @Query('level') level?: string): Promise<Lead[]> {
    return this.leadsService.findAll(req.user, level);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.leadsService.findDetail(id, req.user);
  }

  // Lịch sử chat Telegram của khách (đã che email/số dài), cũ trước
  @Get(':id/chat-logs')
  @UseGuards(JwtAuthGuard)
  async findChatLogs(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    await this.leadsService.findOneFor(id, req.user);
    return this.chatLogs.findByLead(id);
  }

  @Get(':id/events')
  @UseGuards(JwtAuthGuard)
  findEvents(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }): Promise<LeadEvent[]> {
    return this.leadsService.findEvents(id, req.user);
  }

  @Post(':id/approve')
  @UseGuards(JwtAuthGuard)
  approve(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.leadsService.approve(id, req.user);
  }

  @Put(':id/admin-status')
  @UseGuards(JwtAuthGuard)
  adminStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: AdminStatusDto,
    @Req() req: { user: AuthUser },
  ): Promise<Lead> {
    return this.leadsService.adminSetStatus(id, data, req.user);
  }

  // --- Cho n8n (header X-Webhook-Secret) ---

  @Put(':id/ai-result')
  @UseGuards(WebhookSecretGuard)
  updateAiResult(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: UpdateAiResultDto,
  ): Promise<Lead> {
    return this.leadsService.updateAiResult(id, data);
  }

  @Put(':id/automation-status')
  @UseGuards(WebhookSecretGuard)
  updateAutomationStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: UpdateAutomationStatusDto,
  ): Promise<Lead> {
    return this.leadsService.updateAutomationStatus(id, data);
  }

  @Put(':id/status')
  @UseGuards(WebhookSecretGuard)
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: UpdateLeadStatusDto,
  ): Promise<Lead> {
    return this.leadsService.updateStatus(id, data);
  }

  @Post(':id/events')
  @UseGuards(WebhookSecretGuard)
  addEvent(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: CreateLeadEventDto,
  ): Promise<LeadEvent> {
    return this.leadsService.addEvent(id, data);
  }
}
