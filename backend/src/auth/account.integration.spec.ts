import { INestApplication, ValidationPipe, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { User } from '../users/entities/user.entity';
import { LEAKED_SAMPLE_PASSWORD } from '../users/password';
import { UsersService } from '../users/users.service';
import { AuthModule } from './auth.module';

// Khoá tài khoản, mật khẩu, phiên đăng nhập. Chỉ chạy trên PostgreSQL tạm, giống FE-33.
const url = process.env.FE33_TEST_DATABASE_URL;
const PASS = 'mat-khau-cu-123';
const NEXT = 'mat-khau-moi-456';

(url ? describe : describe.skip)('Tài khoản: khoá, mật khẩu, phiên (PostgreSQL thật)', () => {
  let app: INestApplication;
  let db: DataSource;
  let intake: LeadIntakeService;
  let users: UsersService;
  let passwordHash: string;
  // Email đổi theo từng test để bộ đếm đăng nhập (sống cùng app) không cộng dồn
  let seq = 0;
  let boss: User, boss2: User, an: User, binh: User;
  const saved: Record<string, string | undefined> = {};
  const env = { JWT_SECRET: 'account-test-only', LOGIN_RATE_LIMIT: '4', LOGIN_RATE_TTL_MS: '600000', SEED_USER_PASSWORD: '' };

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test')
      throw new Error('Chỉ dùng DB tạm localhost:55433/fe33_test');
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    passwordHash = await hash(PASS, 10);
    const module = await Test.createTestingModule({
      imports: [TypeOrmModule.forRoot({ type: 'postgres', url, synchronize: true, entities: [User, Lead, LeadEvent] }), AuthModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    db = app.get(DataSource);
    users = module.get(UsersService, { strict: false });
    intake = new LeadIntakeService(db.getRepository(Lead));
  });
  afterAll(async () => {
    await app?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  beforeEach(async () => {
    await db.query('TRUNCATE leads, lead_events, users RESTART IDENTITY CASCADE');
    const add = (name: string, role: 'MANAGER' | 'SALE') =>
      db.getRepository(User).save({ name, email: `${name}${seq}@example.test`, role, passwordHash });
    seq++;
    boss = await add('boss', 'MANAGER');
    boss2 = await add('boss2', 'MANAGER');
    an = await add('an', 'SALE');
    binh = await add('binh', 'SALE');
  });

  const http = () => request(app.getHttpServer());
  const login = (email: string, password = PASS) => http().post('/auth/login').send({ email, password });
  // Ký thẳng cho gọn, khỏi đụng giới hạn đăng nhập
  const tokenFor = (u: User, extra: object = { ver: 0 }) =>
    app.get(JwtService, { strict: false }).sign({ sub: u.id, email: u.email, name: u.name, role: u.role, ...extra });
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const me = (t: string) => http().get('/auth/me').set(bearer(t));
  const lock = (actor: User, id: number, active = false) => http().put(`/users/${id}/active`).set(bearer(tokenFor(actor))).send({ active });
  const phone = (n: number) => ({ name: `Khách ${n}`, phone: `090000000${n}`, source: 'direct' });

  it('khoá: chỉ quản lý, token cũ hết hiệu lực ngay, trả số khách còn mở', async () => {
    await db.getRepository(Lead).save([
      { ...phone(1), assignedUserId: an.id, status: 'CONSULTING' },
      { ...phone(2), assignedUserId: an.id, status: 'DEPOSIT' },
      { ...phone(3), assignedUserId: an.id, status: 'SIGNED' },
      { ...phone(4), assignedUserId: an.id, status: 'LOST' },
    ]);
    const old = tokenFor(an);
    await me(old).expect(200);
    await lock(binh, an.id).expect(403);
    const res = await lock(boss, an.id).expect(200);
    expect(res.body).toEqual({ id: an.id, active: false, acceptingLeads: false, openLeads: 2 });
    await me(old).expect(401);
    await http().put(`/users/${an.id}/routing`).set(bearer(tokenFor(boss))).send({ acceptingLeads: true }).expect(400);
    // Mở khoá không làm token cũ sống lại
    await lock(boss, an.id, true).expect(200);
    await me(old).expect(401);
    expect((await login(an.email).expect(200)).body.user.id).toBe(an.id);
  });

  it('đăng nhập tài khoản khoá: sai mật khẩu báo chung, đúng mật khẩu mới báo bị khoá', async () => {
    await lock(boss, an.id).expect(200);
    expect((await login(an.email, 'sai-mat-khau').expect(401)).body.message).toBe('Email hoặc mật khẩu không đúng');
    expect((await login('khong-co@example.test').expect(401)).body.message).toBe('Email hoặc mật khẩu không đúng');
    expect((await login(an.email).expect(401)).body.message).toBe('Tài khoản đã bị khoá, liên hệ quản lý');
  });

  it('không tự khoá mình, không khoá quản lý cuối cùng', async () => {
    await lock(boss, boss.id).expect(400);
    await lock(boss, boss2.id).expect(200);
    await expect(users.setActive(boss.id, false, { id: boss2.id, name: '', email: '', role: 'MANAGER' })).rejects.toThrow('quản lý cuối cùng');
  });

  it('hai quản lý khoá lẫn nhau cùng lúc: chỉ một lượt thành công', async () => {
    const actor = (u: User) => ({ id: u.id, name: u.name, email: u.email, role: u.role });
    const results = await Promise.allSettled([users.setActive(boss2.id, false, actor(boss)), users.setActive(boss.id, false, actor(boss2))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.getRepository(User).countBy({ role: 'MANAGER', active: true })).toBe(1);
  });

  it('người bị khoá không được chia khách, không chọn tay được; danh sách vẫn giữ tên', async () => {
    await db.getRepository(User).update([an.id, boss.id], { active: false });
    expect((await intake.create(phone(1))).lead.assignedUserId).toBe(binh.id);
    const manager = { id: boss2.id, name: '', email: '', role: 'MANAGER' as const };
    await expect(intake.create({ ...phone(2), assignedUserId: an.id }, manager)).rejects.toThrow('Người phụ trách');
    await db.getRepository(User).update(binh.id, { active: false });
    // Hết sale: rơi về quản lý còn hoạt động, không phải quản lý đã khoá
    expect((await intake.create(phone(3))).lead.assignedUserId).toBe(boss2.id);
    const list = (await http().get('/users/assignees').set(bearer(tokenFor(boss2))).expect(200)).body;
    expect(list.find((u: { id: number }) => u.id === an.id)).toMatchObject({ name: 'an', active: false });
    expect(await users.findNotifyTarget(an.id)).toMatchObject({ email: null, telegramChatId: null });
  });

  it('token cũ không có ver tính là 0; vai trò và tên lấy theo DB', async () => {
    const legacy = tokenFor(an, {});
    await me(legacy).expect(200);
    await db.getRepository(User).update(an.id, { role: 'MANAGER', name: 'An mới' });
    expect((await me(legacy).expect(200)).body).toMatchObject({ role: 'MANAGER', name: 'An mới' });
    await http().get('/users').set(bearer(legacy)).expect(200);
    await db.getRepository(User).update(an.id, { role: 'SALE' });
    await http().get('/users').set(bearer(legacy)).expect(403);
    await db.getRepository(User).delete(an.id);
    await me(legacy).expect(401);
  });

  it('quản lý đặt lại mật khẩu: token cũ và mật khẩu cũ hết hiệu lực', async () => {
    const old = tokenFor(an);
    const reset = (actor: User, id: number, password: string) => http().put(`/users/${id}/password`).set(bearer(tokenFor(actor))).send({ password });
    await reset(binh, an.id, NEXT).expect(403);
    await reset(boss, boss.id, NEXT).expect(400);
    await reset(boss, an.id, 'ngan').expect(400);
    await reset(boss, an.id, LEAKED_SAMPLE_PASSWORD.toUpperCase()).expect(400);
    await reset(boss, an.id, PASS).expect(400);
    await me(old).expect(200);
    await reset(boss, an.id, NEXT).expect(200);
    await me(old).expect(401);
    await login(an.email).expect(401);
    await login(an.email, NEXT).expect(200);
  });

  it('tự đổi mật khẩu: cần mật khẩu hiện tại, trả token mới, token cũ bị từ chối', async () => {
    const old = tokenFor(an);
    const change = (body: object) => http().put('/users/me/password').set(bearer(old)).send(body);
    await change({ currentPassword: 'sai-mat-khau', newPassword: NEXT }).expect(400);
    await change({ currentPassword: PASS, newPassword: PASS }).expect(400);
    await change({ currentPassword: PASS, newPassword: LEAKED_SAMPLE_PASSWORD }).expect(400);
    const res = await change({ currentPassword: PASS, newPassword: NEXT }).expect(200);
    expect(res.body.user).toEqual({ id: an.id, email: an.email, name: an.name, role: 'SALE' });
    await me(old).expect(401);
    await me(res.body.accessToken).expect(200);
  });

  it('tạo tài khoản: mật khẩu từ 10 ký tự, không nhận giá trị đã lộ', async () => {
    const create = (password: string) => http().post('/users').set(bearer(tokenFor(boss))).send({ email: 'moi@example.test', name: 'Mới', role: 'SALE', password });
    await create('123456789').expect(400);
    await create(LEAKED_SAMPLE_PASSWORD).expect(400);
    const res = await create(NEXT).expect(201);
    expect(res.body).not.toHaveProperty('passwordHash');
    expect(res.body).not.toHaveProperty('tokenVersion');
  });

  it('đăng nhập bị giới hạn theo IP + email, email khác cùng IP vẫn vào được', async () => {
    for (let i = 0; i < 4; i++) await login('limit@example.test', 'sai-mat-khau').expect(401);
    const res = await login('LIMIT@example.test', 'sai-mat-khau').expect(429);
    expect(res.body.message).toContain('quá nhiều lần');
    await login(binh.email).expect(200);
  });

  it('seed: từ chối giá trị đã lộ hoặc quá ngắn mà không làm sập; cảnh báo số tài khoản còn dùng giá trị đã lộ', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      for (const bad of [LEAKED_SAMPLE_PASSWORD, 'ngan']) {
        process.env.SEED_USER_PASSWORD = bad;
        await users.onModuleInit();
      }
      expect(await db.getRepository(User).count()).toBe(4);
      expect(error).toHaveBeenCalledTimes(2);
      expect(error.mock.calls.join(' ')).not.toContain(LEAKED_SAMPLE_PASSWORD);

      await db.getRepository(User).save({ name: 'Seed', email: 'nhadn2457+quanly@gmail.com', role: 'MANAGER', passwordHash: await hash(LEAKED_SAMPLE_PASSWORD, 10) });
      warn.mockClear();
      await users.warnLeakedSeedPasswords();
      expect(warn.mock.calls.join(' ')).toContain('1 tài khoản mẫu');
      expect(warn.mock.calls.join(' ')).not.toContain(LEAKED_SAMPLE_PASSWORD);
    } finally {
      process.env.SEED_USER_PASSWORD = '';
      error.mockRestore();
      warn.mockRestore();
    }
  });
});
