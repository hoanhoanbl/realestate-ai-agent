import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Ip,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ContractsService } from './contracts.service';
import { ARCHIVE_BROKEN_MESSAGE, ContractArchiveService } from './archive/contract-archive.service';
import {
  CancelSignedContractDto,
  CreateContractDto,
  DraftContractDto,
  ExpireContractDto,
  RejectContractDto,
  SignContractDto,
} from './dto/contract.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { WebhookSecretGuard } from '../auth/webhook-secret.guard';
import type { AuthUser } from '../auth/auth.types';

@Controller('contracts')
export class ContractsController {
  constructor(
    private readonly contractsService: ContractsService,
    private readonly archiveService: ContractArchiveService,
  ) {}

  // --- Nhân viên, quản lý (đã đăng nhập) ---

  @Post()
  @UseGuards(JwtAuthGuard)
  create(@Body() dto: CreateContractDto, @Req() req: { user: AuthUser }) {
    return this.contractsService.create(dto, req.user);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Req() req: { user: AuthUser }) {
    return this.contractsService.findAll(req.user);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.findDetail(id, req.user);
  }

  // Tải bản đã ký (PDF). Kiểm lại SHA-256 khi tải; kết quả ở header X-Archive-Verified.
  @Get(':id/signed-file')
  @UseGuards(JwtAuthGuard)
  async signedFile(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: AuthUser },
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.contractsService.assertAccess(id, req.user);
    const file = await this.archiveService.read(id);
    if (!file) throw new NotFoundException('Hợp đồng này chưa có bản lưu trữ');
    if (!file.buffer) throw new NotFoundException(ARCHIVE_BROKEN_MESSAGE);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'X-Archive-Verified': String(file.verified),
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file.buffer);
  }

  // Hợp đồng kẹt ở bước soạn (n8n lỗi): nhân viên soạn lại hoặc huỷ
  @Post(':id/redraft')
  @UseGuards(JwtAuthGuard)
  redraft(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.retryDraft(id, req.user);
  }

  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard)
  cancel(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.cancelDraft(id, req.user);
  }

  // --- Chỉ quản lý ---

  @Post(':id/approve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  approve(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.approve(id, req.user);
  }

  // Chờ duyệt: từ chối. Đã gửi khách mà chưa ký: rút lại
  @Post(':id/reject')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  reject(@Param('id', ParseIntPipe) id: number, @Body() dto: RejectContractDto, @Req() req: { user: AuthUser }) {
    return this.contractsService.reject(id, dto.reason, req.user);
  }

  // Huỷ hợp đồng đã ký (khách bỏ cọc, hoàn cọc, bên bán đổi ý): căn mở bán lại, bản đã ký vẫn giữ
  @Post(':id/cancel-signed')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  cancelSigned(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelSignedContractDto, @Req() req: { user: AuthUser }) {
    return this.contractsService.cancelSigned(id, dto, req.user);
  }

  @Post(':id/deposit-received')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  depositReceived(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.markDepositReceived(id, req.user);
  }

  // Lưu lại bản đã ký: lần đầu (hợp đồng ký trước khi có FE-49, hoặc luồng 3 lưu lỗi) hoặc phục hồi
  // bản lưu mất/bị sửa. File lệch được giữ lại làm chứng cứ, lịch sử ghi tên người phục hồi.
  @Post(':id/archive-retry')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  archiveRetry(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }) {
    return this.contractsService.archiveSigned(id, 'restore', req.user);
  }

  // --- Cho n8n (X-Webhook-Secret) ---

  // Luồng 3 gọi ngay sau khi khách ký. Gọi lại khi bản lưu nguyên vẹn thì không ghi gì; bản lưu hỏng thì 409.
  @Post(':id/archive')
  @UseGuards(WebhookSecretGuard)
  archive(@Param('id', ParseIntPipe) id: number) {
    return this.contractsService.archiveSigned(id, 'auto');
  }

  @Put(':id/draft')
  @UseGuards(WebhookSecretGuard)
  saveDraft(@Param('id', ParseIntPipe) id: number, @Body() dto: DraftContractDto) {
    return this.contractsService.saveDraft(id, dto);
  }

  @Get(':id/l3-state')
  @UseGuards(WebhookSecretGuard)
  l3State(@Param('id', ParseIntPipe) id: number) {
    return this.contractsService.getL3State(id);
  }

  @Post(':id/issue-token')
  @UseGuards(WebhookSecretGuard)
  issueToken(@Param('id', ParseIntPipe) id: number) {
    return this.contractsService.issueToken(id);
  }

  @Put(':id/rejected')
  @UseGuards(WebhookSecretGuard)
  markRejected(@Param('id', ParseIntPipe) id: number, @Body() dto: RejectContractDto) {
    return this.contractsService.markRejected(id, dto.reason);
  }

  @Put(':id/expired')
  @UseGuards(WebhookSecretGuard)
  markExpired(@Param('id', ParseIntPipe) id: number, @Body() dto: ExpireContractDto) {
    return this.contractsService.markExpired(id, dto.reason);
  }
}

// Công khai: khách mở link trong email để xem và ký
@Controller('sign')
export class SignController {
  constructor(private readonly contractsService: ContractsService) {}

  @Get(':token')
  getPublic(@Param('token') token: string) {
    return this.contractsService.getPublic(token);
  }

  @Post(':token')
  sign(@Param('token') token: string, @Body() dto: SignContractDto, @Ip() ip: string) {
    return this.contractsService.sign(token, dto, ip ?? '');
  }
}
