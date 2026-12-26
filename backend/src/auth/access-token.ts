import type { JwtService } from '@nestjs/jwt';
import type { User } from '../users/entities/user.entity';
import type { AuthUser } from './auth.types';

// ver = users.token_version lúc cấp; JwtAuthGuard từ chối token mang số cũ
export async function issueSession(jwt: JwtService, user: User): Promise<{ accessToken: string; user: AuthUser }> {
  const authUser: AuthUser = { id: user.id, email: user.email, name: user.name, role: user.role };
  const accessToken = await jwt.signAsync({
    sub: user.id, email: user.email, name: user.name, role: user.role, ver: user.tokenVersion,
  });
  return { accessToken, user: authUser };
}
