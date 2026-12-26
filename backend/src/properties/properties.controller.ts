import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PropertiesService, type AdminProperty, type PropertyListItem, type UpdatedProperty } from './properties.service';
import { InternalReaderGuard } from './internal-reader.guard';
import { Property } from './entities/property.entity';
import { CreatePropertyDto, UpdatePropertyDto } from './dto/create-property.dto';
import { SearchPropertyDto } from './dto/search-property.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { AuthUser } from '../auth/auth.types';

@Controller('properties')
export class PropertiesController {
  constructor(private readonly propertiesService: PropertiesService) {}

  // Công khai: chỉ các căn không bị ẩn. Lọc tuỳ chọn: ?q=&minPrice=&maxPrice=&minArea=&type=&limit=
  @Get()
  findAll(@Query() filter: SearchPropertyDto): Promise<PropertyListItem[]> {
    return this.propertiesService.findAll(filter);
  }

  // Cho admin: gồm cả căn đã ẩn (phải khai báo trước ':id')
  @Get('admin/all')
  @UseGuards(JwtAuthGuard)
  findAllAdmin(): Promise<AdminProperty[]> {
    return this.propertiesService.findAllAdmin();
  }

  // Công khai: căn đã ẩn trả 404. Nhân viên đăng nhập và n8n (secret) vẫn đọc được, vì ẩn căn không huỷ lịch đã đặt.
  @Get(':id')
  @UseGuards(InternalReaderGuard)
  findOne(@Param('id', ParseIntPipe) id: number, @Req() req: { internal?: boolean }): Promise<Property> {
    return req.internal ? this.propertiesService.findOne(id) : this.propertiesService.findOnePublic(id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  create(@Body() dto: CreatePropertyDto): Promise<Property> {
    return this.propertiesService.create(dto);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePropertyDto,
    @Req() req: { user: AuthUser },
  ): Promise<UpdatedProperty> {
    return this.propertiesService.update(id, dto, req.user);
  }

  // Xoá mềm: chuyển sang HIDDEN, không mất lịch sử các lịch xem đã đặt
  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  hide(@Param('id', ParseIntPipe) id: number, @Req() req: { user: AuthUser }): Promise<UpdatedProperty> {
    return this.propertiesService.update(id, { status: 'HIDDEN' }, req.user);
  }
}
