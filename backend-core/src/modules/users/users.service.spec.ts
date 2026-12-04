import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { UsersService } from './users.service';
import { User, UserRole } from './entities/user.entity';

describe('UsersService', () => {
  let service: UsersService;
  let userRepo: Record<string, jest.Mock>;

  beforeEach(async () => {
    userRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(async (u) => u),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepo },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('TC-USER-01: findById trả về user khi tồn tại và ném NotFoundException khi không tìm thấy', async () => {
    userRepo.findOne.mockResolvedValueOnce({ id: 'u-1', fullName: 'Học viên A' });
    const found = await service.findById('u-1');
    expect(found.fullName).toBe('Học viên A');

    userRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.findById('u-404')).rejects.toThrow(NotFoundException);
  });

  it('TC-USER-02: updateProfile cập nhật đúng các trường được gửi lên và loại bỏ passwordHash', async () => {
    userRepo.findOne.mockResolvedValue({
      id: 'u-1',
      email: 'test@signlingo.com',
      passwordHash: 'hashed_secret',
      fullName: 'Tên Cũ',
      learningLevel: 'beginner',
      dailyGoalMinutes: 15,
      priorityTopic: 'greeting',
    });

    const updated = await service.updateProfile('u-1', {
      fullName: 'Tên Mới',
      learningLevel: 'intermediate',
      dailyGoalMinutes: 30,
      priorityTopic: 'medical',
    });

    expect(updated.fullName).toBe('Tên Mới');
    expect(updated.learningLevel).toBe('intermediate');
    expect(updated.dailyGoalMinutes).toBe(30);
    expect(updated.priorityTopic).toBe('medical');
    expect((updated as any).passwordHash).toBeUndefined();
  });

  it('TC-USER-03: addXp cộng dồn điểm kinh nghiệm XP chính xác', async () => {
    userRepo.findOne.mockResolvedValue({ id: 'u-1', xp: 250 });
    const saved = await service.addXp('u-1', 100);
    expect(saved.xp).toBe(350);
  });

  it('TC-USER-04: consumeHeart trừ 1 tim khi > 0 và không bao giờ trừ âm khi đã về 0', async () => {
    userRepo.findOne.mockResolvedValueOnce({ id: 'u-1', hearts: 3 });
    const res1 = await service.consumeHeart('u-1');
    expect(res1.hearts).toBe(2);
    expect(userRepo.save).toHaveBeenCalledTimes(1);

    userRepo.findOne.mockResolvedValueOnce({ id: 'u-1', hearts: 0 });
    const res2 = await service.consumeHeart('u-1');
    expect(res2.hearts).toBe(0);
    expect(userRepo.save).toHaveBeenCalledTimes(1);
  });

  it('TC-USER-05: refillHearts khôi phục đầy đủ 5 trái tim', async () => {
    userRepo.findOne.mockResolvedValue({ id: 'u-1', hearts: 1 });
    const res = await service.refillHearts('u-1');
    expect(res.hearts).toBe(5);
    expect(userRepo.save).toHaveBeenCalled();
  });

  it('TC-USER-06: findAllUsers trả danh sách toàn bộ người dùng đã ẩn mật khẩu', async () => {
    userRepo.find.mockResolvedValue([
      { id: '1', email: 'admin@signlingo.com', passwordHash: 'h1', role: UserRole.ADMIN },
      { id: '2', email: 'user@signlingo.com', passwordHash: 'h2', role: UserRole.LEARNER },
    ]);
    const list = await service.findAllUsers();
    expect(list).toHaveLength(2);
    expect((list[0] as any).passwordHash).toBeUndefined();
    expect((list[1] as any).passwordHash).toBeUndefined();
  });
});
