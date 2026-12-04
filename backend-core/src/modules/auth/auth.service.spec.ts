import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import {
  ConflictException,
  UnauthorizedException,
  NotFoundException,
  ForbiddenException,
  ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { User, UserRole } from '../users/entities/user.entity';
import { RolesGuard } from './guards/roles.guard';
import { OptionalJwtAuthGuard } from './guards/jwt-auth.guard';

describe('AuthService & RBAC Guards', () => {
  let service: AuthService;
  let userRepo: Record<string, jest.Mock>;
  let jwtService: { sign: jest.Mock };

  beforeEach(async () => {
    userRepo = {
      findOne: jest.fn(),
      create: jest.fn((data) => ({ id: 'u-1', ...data })),
      save: jest.fn(async (entity) => ({ id: entity.id || 'u-1', ...entity })),
    };
    jwtService = {
      sign: jest.fn(() => 'mock.jwt.token'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('register()', () => {
    it('TC-AUTH-01: Đăng ký tài khoản mới thành công, chuẩn hóa email, mã hóa mật khẩu và ẩn passwordHash', async () => {
      userRepo.findOne.mockResolvedValue(null);

      const res = await service.register({
        email: '  MinhAnh@SignLingo.VN  ',
        password: 'password123',
        fullName: '  Nguyễn Minh Anh  ',
        learningLevel: 'elementary',
      });

      expect(userRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'minhanh@signlingo.vn' },
      });
      expect(res.message).toBe('Đăng ký tài khoản thành công');
      expect(res.accessToken).toBe('mock.jwt.token');
      expect(res.user.email).toBe('minhanh@signlingo.vn');
      expect(res.user.fullName).toBe('Nguyễn Minh Anh');
      expect(res.user.role).toBe(UserRole.LEARNER);
      expect(res.user.learningLevel).toBe('elementary');
      expect(res.user.xp).toBe(0);
      expect(res.user.streak).toBe(1);
      expect(res.user.hearts).toBe(5);
      expect(res.user.gems).toBe(100);
      expect((res.user as any).passwordHash).toBeUndefined();
      expect(jwtService.sign).toHaveBeenCalledWith({
        sub: 'u-1',
        email: 'minhanh@signlingo.vn',
        role: UserRole.LEARNER,
      });
    });

    it('TC-AUTH-02: Đăng ký fallback fullName và learningLevel mặc định khi thiếu thông tin phụ', async () => {
      userRepo.findOne.mockResolvedValue(null);

      const res = await service.register({
        email: 'newuser@signlingo.com',
        password: 'password123',
        fullName: '   ',
      });

      expect(res.user.fullName).toBe('Học viên Signlingo');
      expect(res.user.learningLevel).toBe('beginner');
    });

    it('TC-AUTH-03: Ném lỗi ConflictException khi email đã tồn tại trong hệ thống', async () => {
      userRepo.findOne.mockResolvedValue({ id: 'existing-id', email: 'dup@signlingo.com' });

      await expect(
        service.register({
          email: 'DUP@signlingo.com',
          password: 'password123',
          fullName: 'Trùng Email',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('login()', () => {
    it('TC-AUTH-04: Đăng nhập thành công trong cùng ngày, giữ nguyên streak và trả JWT', async () => {
      const today = new Date().toISOString().split('T')[0];
      const hash = await bcrypt.hash('123456', 4);
      userRepo.findOne.mockResolvedValue({
        id: 'u-login',
        email: 'learner@signlingo.com',
        passwordHash: hash,
        fullName: 'Nguyễn Văn Học',
        role: UserRole.LEARNER,
        streak: 5,
        lastActiveDate: today,
      });

      const res = await service.login({
        email: 'LEARNER@signlingo.com ',
        password: '123456',
      });

      expect(res.message).toBe('Đăng nhập thành công');
      expect(res.user.streak).toBe(5);
      expect(res.accessToken).toBe('mock.jwt.token');
      expect((res.user as any).passwordHash).toBeUndefined();
      expect(userRepo.save).not.toHaveBeenCalled();
    });

    it('TC-AUTH-05: Ném UnauthorizedException khi email không tồn tại hoặc sai mật khẩu', async () => {
      userRepo.findOne.mockResolvedValue(null);
      await expect(
        service.login({ email: 'ghost@signlingo.com', password: '123456' }),
      ).rejects.toThrow(UnauthorizedException);

      const hash = await bcrypt.hash('correct_pass', 4);
      userRepo.findOne.mockResolvedValue({
        id: 'u-2',
        email: 'learner@signlingo.com',
        passwordHash: hash,
      });
      await expect(
        service.login({ email: 'learner@signlingo.com', password: 'wrong_pass' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('TC-AUTH-06: Tự động tăng streak (+1) khi đăng nhập ngày kế tiếp và reset về 1 khi đứt quãng > 1 ngày', async () => {
      const hash = await bcrypt.hash('123456', 4);
      const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().split('T')[0];
      userRepo.findOne.mockResolvedValueOnce({
        id: 'u-streak-inc',
        email: 'a@signlingo.com',
        passwordHash: hash,
        role: UserRole.LEARNER,
        streak: 7,
        lastActiveDate: yesterday,
      });

      const resConsecutive = await service.login({ email: 'a@signlingo.com', password: '123456' });
      expect(resConsecutive.user.streak).toBe(8);
      expect(userRepo.save).toHaveBeenCalledTimes(1);

      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString().split('T')[0];
      userRepo.findOne.mockResolvedValueOnce({
        id: 'u-streak-reset',
        email: 'b@signlingo.com',
        passwordHash: hash,
        role: UserRole.LEARNER,
        streak: 10,
        lastActiveDate: threeDaysAgo,
      });

      const resBroken = await service.login({ email: 'b@signlingo.com', password: '123456' });
      expect(resBroken.user.streak).toBe(1);
    });
  });

  describe('getMe()', () => {
    it('TC-AUTH-07: Trả thông tin người dùng hiện tại không lộ passwordHash và báo lỗi nếu không tồn tại', async () => {
      userRepo.findOne.mockResolvedValueOnce({
        id: 'u-me',
        email: 'me@signlingo.com',
        passwordHash: 'secret_hash',
        fullName: 'Người Dùng',
      });
      const me = await service.getMe('u-me');
      expect(me.email).toBe('me@signlingo.com');
      expect((me as any).passwordHash).toBeUndefined();

      userRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.getMe('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('RolesGuard & OptionalJwtAuthGuard (RBAC)', () => {
    const createMockContext = (user: any): ExecutionContext =>
      ({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      }) as unknown as ExecutionContext;

    it('TC-AUTH-08: RolesGuard cho phép ADMIN, chặn LEARNER bằng ForbiddenException, và cho qua route không gắn @Roles', () => {
      const reflector = {
        getAllAndOverride: jest.fn(),
      } as unknown as Reflector;
      const guard = new RolesGuard(reflector);

      // Không yêu cầu role -> cho phép
      (reflector.getAllAndOverride as jest.Mock).mockReturnValueOnce(undefined);
      expect(guard.canActivate(createMockContext(null))).toBe(true);

      // Yêu cầu ADMIN -> ADMIN được phép
      (reflector.getAllAndOverride as jest.Mock).mockReturnValue([UserRole.ADMIN]);
      expect(guard.canActivate(createMockContext({ id: '1', role: UserRole.ADMIN }))).toBe(true);

      // Yêu cầu ADMIN -> LEARNER hoặc chưa đăng nhập bị chặn
      expect(() =>
        guard.canActivate(createMockContext({ id: '2', role: UserRole.LEARNER })),
      ).toThrow(ForbiddenException);
      expect(() => guard.canActivate(createMockContext(null))).toThrow(ForbiddenException);

      // OptionalJwtAuthGuard trả về null an toàn nếu khách chưa đăng nhập
      const optionalGuard = new OptionalJwtAuthGuard();
      expect(optionalGuard.handleRequest(null, undefined)).toBeNull();
      expect(optionalGuard.handleRequest(null, { id: 'u-1' })).toEqual({ id: 'u-1' });
    });
  });
});
