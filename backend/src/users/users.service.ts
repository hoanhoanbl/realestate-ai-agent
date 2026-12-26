import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { compare, hash } from 'bcryptjs';
import { LEAKED_SAMPLE_PASSWORD, passwordProblem } from './password';
import { User, UserRole } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateRoutingDto } from './dto/update-routing.dto';
import type { AuthUser } from '../auth/auth.types';
import { ASSIGNMENT_LOCK_SQL } from '../leads/intake-rules';

// Tài khoản mẫu, tạo ở mọi môi trường có biến SEED_USER_PASSWORD (cả server): chỉ tạo email còn thiếu,
// không đổi mật khẩu hay thông tin tài khoản đã có. Mật khẩu chung lấy từ biến đó, không ghi trong code.
// Mọi email là bí danh "+" của cùng hộp thư nhadn2457@gmail.com, nên thông báo của mọi sale về một chỗ khi demo.
const SEED_USERS: { email: string; name: string; role: UserRole }[] = [
  { email: 'nhadn2457+quanly@gmail.com', name: 'Quản lý', role: 'MANAGER' },
  { email: 'nhadn2457+nhanvien@gmail.com', name: 'Nhân viên sale', role: 'SALE' },
  // 10 sale demo để thử chia khách lần lượt (FE-41)
  { email: 'nhadn2457+nhanvien01@gmail.com', name: 'Nguyễn Minh Khang', role: 'SALE' },
  { email: 'nhadn2457+nhanvien02@gmail.com', name: 'Trần Thu Hà', role: 'SALE' },
  { email: 'nhadn2457+nhanvien03@gmail.com', name: 'Lê Quốc Bảo', role: 'SALE' },
  { email: 'nhadn2457+nhanvien04@gmail.com', name: 'Phạm Ngọc Anh', role: 'SALE' },
  { email: 'nhadn2457+nhanvien05@gmail.com', name: 'Võ Hoàng Long', role: 'SALE' },
  { email: 'nhadn2457+nhanvien06@gmail.com', name: 'Đặng Thị Mai', role: 'SALE' },
  { email: 'nhadn2457+nhanvien07@gmail.com', name: 'Bùi Văn Phúc', role: 'SALE' },
  { email: 'nhadn2457+nhanvien08@gmail.com', name: 'Hồ Thanh Tâm', role: 'SALE' },
  { email: 'nhadn2457+nhanvien09@gmail.com', name: 'Dương Gia Huy', role: 'SALE' },
  { email: 'nhadn2457+nhanvien10@gmail.com', name: 'Ngô Bảo Châu', role: 'SALE' },
];

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async onModuleInit() {
    // Chạy nền: 12 lần so bcrypt không được làm chậm khởi động
    void this.warnLeakedSeedPasswords().catch((e: Error) => this.logger.warn(`Không kiểm được mật khẩu tài khoản mẫu: ${e.message}`));
    const password = process.env.SEED_USER_PASSWORD;
    if (!password) {
      this.logger.warn('SEED_USER_PASSWORD chưa đặt: bỏ qua tạo tài khoản mẫu');
      return;
    }
    const problem = passwordProblem(password);
    for (const seed of SEED_USERS) {
      const exists = await this.userRepository.exists({ where: { email: seed.email } });
      if (exists) continue;
      if (problem) {
        this.logger.error(`Không tạo tài khoản mẫu: ${problem}. Đặt SEED_USER_PASSWORD mới (từ 10 ký tự, không dùng giá trị mẫu cũ) rồi khởi động lại backend.`);
        return;
      }
      await this.userRepository.save(
        this.userRepository.create({ ...seed, passwordHash: await hash(password, 10) }),
      );
      this.logger.log(`Đã tạo tài khoản mẫu ${seed.role}: ${seed.email}`);
    }
  }

  async warnLeakedSeedPasswords(): Promise<void> {
    const users = await this.userRepository.find({
      where: { email: In(SEED_USERS.map((s) => s.email)) },
      select: { id: true, passwordHash: true },
    });
    let leaked = 0;
    for (const u of users) if (await compare(LEAKED_SAMPLE_PASSWORD, u.passwordHash)) leaked++;
    if (leaked) this.logger.warn(`${leaked} tài khoản mẫu còn dùng mật khẩu đã lộ công khai. Quản lý hãy đặt lại mật khẩu ở trang Tài khoản.`);
  }

  // passwordHash, tokenVersion có select:false nên phải lấy riêng khi đăng nhập
  findForLogin(email: string): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('u')
      .addSelect(['u.passwordHash', 'u.tokenVersion'])
      .where('u.email = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  // Cho JwtAuthGuard: một lần đọc theo khoá chính
  findForAuth(id: number): Promise<User | null> {
    return this.userRepository.findOne({
      where: { id },
      select: { id: true, email: true, name: true, role: true, active: true, tokenVersion: true },
    });
  }

  // Khoá / mở khoá tài khoản. Dùng chung khoá chia khách để không chia khách cho người đang bị khoá,
  // và để hai quản lý không khoá lẫn nhau cùng lúc.
  setActive(id: number, active: boolean, actor: AuthUser) {
    if (!active && id === actor.id) throw new BadRequestException('Không thể tự khoá tài khoản của mình');
    return this.userRepository.manager.transaction(async em => {
      await em.query(ASSIGNMENT_LOCK_SQL);
      const repo = em.getRepository(User);
      const user = await repo.findOneBy({ id });
      if (!user) throw new NotFoundException('Không tìm thấy nhân viên');
      if (!active && user.role === 'MANAGER' && user.active && (await repo.countBy({ role: 'MANAGER', active: true })) <= 1) {
        throw new BadRequestException('Không thể khoá quản lý cuối cùng đang hoạt động');
      }
      // Người bấm có thể vừa bị khoá trong lúc chờ khoá giao dịch
      if (!(await repo.existsBy({ id: actor.id, active: true, role: 'MANAGER' }))) throw new ForbiddenException('Không đủ quyền');
      if (user.active !== active) {
        // Quản lý không có công tắc nhận khách trên web nên mở khoá thì bật lại; sale phải bật tay
        await repo.update(id, active
          ? { active, ...(user.role === 'MANAGER' ? { acceptingLeads: true } : {}) }
          : { active, acceptingLeads: false, tokenVersion: () => 'token_version + 1' });
      }
      const after = await repo.findOneByOrFail({ id });
      return { id, active: after.active, acceptingLeads: after.acceptingLeads, openLeads: await this.countOpenLeads(em, id) };
    });
  }

  private async countOpenLeads(em: EntityManager, id: number): Promise<number> {
    const [row] = await em.query(
      `SELECT count(*)::int AS n FROM leads WHERE assigned_user_id = $1 AND status NOT IN ('LOST', 'SIGNED')`, [id]);
    return row.n;
  }

  async resetPassword(id: number, password: string, actor: AuthUser): Promise<{ id: number }> {
    if (id === actor.id) throw new BadRequestException('Mật khẩu của chính bạn hãy đổi bằng nút "Đổi mật khẩu"');
    await this.replacePassword(id, password);
    return { id };
  }

  changePassword(id: number, currentPassword: string, newPassword: string): Promise<User> {
    return this.replacePassword(id, newPassword, currentPassword);
  }

  // Sai mật khẩu hiện tại trả 400 (không phải 401) để web không coi là hết phiên
  private replacePassword(id: number, password: string, currentPassword?: string): Promise<User> {
    const problem = passwordProblem(password);
    if (problem) throw new BadRequestException(problem);
    return this.userRepository.manager.transaction(async em => {
      const repo = em.getRepository(User);
      const user = await repo.createQueryBuilder('u')
        .addSelect(['u.passwordHash', 'u.tokenVersion'])
        .where('u.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!user) throw new NotFoundException('Không tìm thấy nhân viên');
      if (currentPassword !== undefined && !(await compare(currentPassword, user.passwordHash))) {
        throw new BadRequestException('Mật khẩu hiện tại không đúng');
      }
      if (await compare(password, user.passwordHash)) throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
      user.passwordHash = await hash(password, 10);
      user.tokenVersion += 1;
      await repo.update(id, { passwordHash: user.passwordHash, tokenVersion: user.tokenVersion });
      return user;
    });
  }

  findById(id: number): Promise<User | null> {
    return this.userRepository.findOne({ where: { id } });
  }

  async findRoutingById(id: number) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('Không tìm thấy nhân viên');
    const { name, email, role, telegramChatId, acceptingLeads } = user;
    return { id, name, email, role, telegramChatId, acceptingLeads };
  }

  findAll(): Promise<User[]> {
    return this.userRepository.find({
      order: { id: 'ASC' },
    });
  }

  // Dùng cho bộ chọn người phụ trách; không trả email, chat id Telegram hay thông tin đăng nhập.
  async findAssignees() {
    const users = await this.userRepository.find({
      select: { id: true, name: true, role: true, acceptingLeads: true, active: true }, order: { id: 'ASC' },
    });
    return users.map(({ id, name, role, acceptingLeads, active }) => ({ id, name, role, acceptingLeads, active }));
  }

  // Cho n8n (thong-bao-nhan-vien) biết gửi thông báo cho người phụ trách bằng kênh nào. Không bao giờ trả passwordHash.
  async findNotifyTarget(id: number) {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('Không tìm thấy nhân viên');
    const { name, email, role, telegramChatId, active } = user;
    // Người đã bị khoá không nhận thông tin khách nữa: thiếu kênh thì luồng thông báo tự chuyển cho quản lý
    return active ? { id, name, email, role, telegramChatId } : { id, name, email: null, role, telegramChatId: null };
  }

  async updateRouting(id: number, dto: UpdateRoutingDto, actor: AuthUser): Promise<User> {
    if (actor.role !== 'MANAGER' && actor.id !== id) throw new ForbiddenException('Chỉ được sửa cấu hình nhận khách của mình');
    return this.userRepository.manager.transaction(async em => {
      await em.query(ASSIGNMENT_LOCK_SQL);
      const repo = em.getRepository(User);
      const user = await repo.findOneBy({ id });
      if (!user) throw new NotFoundException('Không tìm thấy nhân viên');
      if (dto.acceptingLeads === true && !user.active) throw new BadRequestException('Tài khoản đang bị khoá, mở khoá trước khi cho nhận khách');
      // Không truyền null vào cột boolean (IsOptional chấp nhận null).
      if (typeof dto.acceptingLeads === 'boolean') user.acceptingLeads = dto.acceptingLeads;
      if (dto.telegramChatId !== undefined) user.telegramChatId = dto.telegramChatId;
      return repo.save(user);
    });
  }

  async create(dto: CreateUserDto): Promise<User> {
    const email = dto.email.trim().toLowerCase();
    const exists = await this.userRepository.exists({ where: { email } });
    if (exists) {
      throw new ConflictException(`Email ${email} đã được sử dụng trong hệ thống`);
    }

    const problem = passwordProblem(dto.password);
    if (problem) throw new BadRequestException(problem);
    const passwordHash = await hash(dto.password, 10);
    const user = this.userRepository.create({
      email,
      name: dto.name.trim(),
      role: dto.role,
      passwordHash,
    });

    const saved = await this.userRepository.save(user);
    // Ẩn passwordHash khỏi kết quả trả về
    delete (saved as any).passwordHash;
    delete (saved as any).tokenVersion;
    return saved;
  }
}
