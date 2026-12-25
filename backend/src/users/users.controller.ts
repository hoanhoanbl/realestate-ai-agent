import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { AuthUser } from '../auth/auth.types';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateRoutingDto } from './dto/update-routing.dto';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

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
