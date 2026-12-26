import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { UsersService } from '../users/users.service';
import type { AuthUser } from './auth.types';
import { issueSession } from './access-token';

@Injectable()
export class AuthService {
  // Email không tồn tại vẫn so với một hash giả để thời gian trả lời như sai mật khẩu
  private readonly dummyHash = hash(randomUUID(), 10);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async login(email: string, password: string): Promise<{ accessToken: string; user: AuthUser }> {
    const user = await this.usersService.findForLogin(email);
    const matches = await compare(password, user?.passwordHash ?? (await this.dummyHash));
    // Cùng một thông báo cho "sai email" và "sai mật khẩu" để không lộ email nào tồn tại
    if (!user || !matches) throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    // Chỉ người biết đúng mật khẩu mới được biết tài khoản đang bị khoá
    if (!user.active) throw new UnauthorizedException('Tài khoản đã bị khoá, liên hệ quản lý');
    return issueSession(this.jwtService, user);
  }
}
