import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { AuthUser } from '../auth/auth.types';
import { StatsService, TEAM_PERIODS, TeamPeriod } from './stats.service';

@Controller('stats')
export class StatsController {
  constructor(private readonly statsService: StatsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  getStats(@Req() req: { user: AuthUser }) {
    return this.statsService.getStats(req.user);
  }

  @Get('tasks')
  @UseGuards(JwtAuthGuard)
  getTasks(@Req() req: { user: AuthUser }) {
    return this.statsService.getTasks(req.user);
  }

  @Get('funnel')
  @UseGuards(JwtAuthGuard)
  getFunnel(@Req() req: { user: AuthUser }) {
    return this.statsService.getFunnel(req.user);
  }

  // Trang Đội sale: khách đang giữ và kết quả theo kỳ của từng người phụ trách (chỉ quản lý)
  @Get('team')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('MANAGER')
  getTeam(@Query('period') period: string = 'now') {
    if (!TEAM_PERIODS.includes(period as TeamPeriod)) {
      throw new BadRequestException(`period phải là một trong: ${TEAM_PERIODS.join(', ')}`);
    }
    return this.statsService.getTeam(period as TeamPeriod);
  }
}
