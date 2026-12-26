import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtService } from '@nestjs/jwt';
import { issueSession } from '../auth/access-token';
import { ChangePasswordDto, ResetPasswordDto, SetActiveDto } from './dto/account.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { AuthUser } from '../auth/auth.types';
import { LoginThrottlerGuard } from '../auth/login-throttler.guard';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateRoutingDto } from './dto/update-routing.dto';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  // Đặt trước :id/password. Trả token mới để tab đang dùng không bị đăng xuất.
  @Put('me/password')
  @UseGuards(LoginThrottlerGuard)
  async changeMyPassword(@Body() dto: ChangePasswordDto, @Req() req: { user: AuthUser }) {
    const user = await this.usersService.changePassword(req.user.id, dto.currentPassword, dto.newPassword);
    return issueSession(this.jwtService, user);
  }

  @Put(':id/active')
  @UseGuards(RolesGuard)
  @Roles('MANAGER')
  setActive(@Param('id', ParseIntPipe) id: number, @Body() dto: SetActiveDto, @Req() req: { user: AuthUser }) {
    return this.usersService.setActive(id, dto.active, req.user);
  }

  @Put(':id/password')
  @UseGuards(RolesGuard)
  @Roles('MANAGER')
  resetPassword(@Param('id', ParseIntPipe) id: number, @Body() dto: ResetPasswordDto, @Req() req: { user: AuthUser }) {
    return this.usersService.resetPassword(id, dto.password, req.user);
  }

  @Get('me/routing')
  myRouting(@Req() req: { user: AuthUser }) {
    return this.usersService.findRoutingById(req.user.id);
  }

  @Get('assignees')
  findAssignees() {
    return this.usersService.findAssignees();
  }

  @Put(':id/routing')
  updateRouting(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRoutingDto, @Req() req: { user: AuthUser }) {
    return this.usersService.updateRouting(id, dto, req.user);
  }

  // Quản lý xem danh sách tất cả tài khoản và phân quyền
  @Get()
  @UseGuards(RolesGuard)
  @Roles('MANAGER')
  findAll() {
    return this.usersService.findAll();
  }

  // Quản lý tạo thêm tài khoản nhân sự mới
  @Post()
  @UseGuards(RolesGuard)
  @Roles('MANAGER')
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }
}
