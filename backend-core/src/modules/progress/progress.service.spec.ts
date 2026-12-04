import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ProgressService } from './progress.service';
import { PracticeLog } from './entities/practice-log.entity';
import { UserProgress } from './entities/user-progress.entity';
import { User } from '../users/entities/user.entity';
import { Lesson } from '../dictionary/entities/lesson.entity';
import { ReviewItem } from '../adaptive/entities/review-item.entity';

describe('ProgressService', () => {
  let service: ProgressService;
  let logRepo: Record<string, jest.Mock>;
  let progressRepo: Record<string, jest.Mock>;
  let userRepo: Record<string, jest.Mock>;
  let lessonRepo: Record<string, jest.Mock>;
  let reviewRepo: Record<string, jest.Mock>;

  beforeEach(async () => {
    logRepo = {
      create: jest.fn((d) => ({ id: 'log-1', ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn().mockResolvedValue([]),
    };
    progressRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'up-1', ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn().mockResolvedValue([]),
    };
    userRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (u) => u),
      find: jest.fn().mockResolvedValue([]),
    };
    lessonRepo = {
      findOne: jest.fn(),
    };
    reviewRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'rev-1', ...d })),
      save: jest.fn(async (d) => d),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProgressService,
        { provide: getRepositoryToken(PracticeLog), useValue: logRepo },
        { provide: getRepositoryToken(UserProgress), useValue: progressRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Lesson), useValue: lessonRepo },
        { provide: getRepositoryToken(ReviewItem), useValue: reviewRepo },
      ],
    }).compile();

    service = module.get<ProgressService>(ProgressService);
  });

  it('TC-PROG-01: logPractice với khách chưa đăng nhập (userId = null) vẫn lưu log an toàn và xpGained = 0', async () => {
    const res = await service.logPractice(null, {
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      score: 88,
      isPassed: true,
    });

    expect(res.xpGained).toBe(0);
    expect(res.log.wordSlug).toBe('cam_on');
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it('TC-PROG-02: logPractice cộng +100 XP khi đạt, +30 XP khi chưa đạt, cập nhật streak và tự đăng ký từ mới vào SRS 12h', async () => {
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().split('T')[0];
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u-1',
      xp: 200,
      streak: 3,
      lastActiveDate: yesterday,
    });
    reviewRepo.findOne.mockResolvedValueOnce(null);

    const passRes = await service.logPractice('u-1', {
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      score: 92,
      isPassed: true,
      badJoints: [],
    });

    expect(passRes.xpGained).toBe(100);
    expect(passRes.streak).toBe(4);
    expect(reviewRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        wordSlug: 'cam_on',
        memoryLevel: 0,
        intervalHours: 12,
        lapseCount: 0,
      }),
    );

    // Trường hợp chưa đạt trên từ đã có trong SRS -> cộng +30 XP và tăng lapseCount
    const today = new Date().toISOString().split('T')[0];
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u-1',
      xp: 300,
      streak: 4,
      lastActiveDate: today,
    });
    reviewRepo.findOne.mockResolvedValueOnce({
      id: 'rev-1',
      userId: 'u-1',
      wordSlug: 'xin_loi',
      lapseCount: 1,
      lastScore: 85,
    });

    const failRes = await service.logPractice('u-1', {
      wordSlug: 'xin_loi',
      wordName: 'Xin lỗi',
      score: 65,
      isPassed: false,
      badJoints: [5, 6, 7],
    });

    expect(failRes.xpGained).toBe(30);
    expect(reviewRepo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ lapseCount: 2, lastScore: 65 }),
    );
  });

  it('TC-PROG-03: completeLesson lần đầu thưởng +150 XP, tạo UserProgress và đồng bộ từ vựng sang SRS', async () => {
    const lessonUuid = '11111111-1111-1111-1111-111111111111';
    lessonRepo.findOne.mockResolvedValue({
      id: lessonUuid,
      slug: 'cam_on',
      title: 'Cảm ơn',
      level: 'Dễ',
    });
    progressRepo.findOne.mockResolvedValue(null);
    userRepo.findOne.mockResolvedValue({ id: 'u-1', xp: 100 });
    reviewRepo.findOne.mockResolvedValue(null);

    const res = await service.completeLesson('u-1', {
      lessonId: 'cam_on',
      score: 94,
    });

    expect(res.bonusXp).toBe(150);
    expect(res.totalXp).toBe(250);
    expect(res.progress?.completed).toBe(true);
    expect(res.progress?.attempts).toBe(1);
    expect(reviewRepo.save).toHaveBeenCalledTimes(1);
  });

  it('TC-PROG-04: completeLesson lần lặp lại thưởng +50 XP, giữ điểm cao nhất và bỏ qua SRS nếu là bài Ngữ pháp lý thuyết', async () => {
    const lessonUuid = '22222222-2222-2222-2222-222222222222';
    lessonRepo.findOne.mockResolvedValue({
      id: lessonUuid,
      slug: 'ngu-phap-sov',
      title: 'Quy tắc SOV',
      level: 'Lý thuyết',
    });
    progressRepo.findOne.mockResolvedValue({
      id: 'up-existing',
      userId: 'u-1',
      lessonId: lessonUuid,
      completed: true,
      score: 95,
      attempts: 2,
    });
    userRepo.findOne.mockResolvedValue({ id: 'u-1', xp: 400 });

    const res = await service.completeLesson('u-1', {
      lessonId: lessonUuid,
      score: 80,
    });

    expect(res.bonusXp).toBe(50);
    expect(res.totalXp).toBe(450);
    expect(res.progress?.score).toBe(95);
    expect(res.progress?.attempts).toBe(3);
    expect(reviewRepo.findOne).not.toHaveBeenCalled();
  });

  it('TC-PROG-05: getLeaderboard xếp hạng đúng thứ tự XP giảm dần và phân hạng giải đấu Kim Cương / Vàng / Bạc', async () => {
    const mockUsers = Array.from({ length: 12 }, (_, idx) => ({
      id: `u-${idx + 1}`,
      fullName: `Học viên ${idx + 1}`,
      xp: 2000 - idx * 100,
      streak: 5,
      learningLevel: 'beginner',
    }));
    userRepo.find.mockResolvedValue(mockUsers);

    const board = await service.getLeaderboard(12);
    expect(board).toHaveLength(12);
    expect(board[0].rank).toBe(1);
    expect(board[0].league).toBe('Kim Cương');
    expect(board[2].league).toBe('Kim Cương');
    expect(board[3].league).toBe('Vàng');
    expect(board[9].league).toBe('Vàng');
    expect(board[10].league).toBe('Bạc');
  });

  it('TC-PROG-06: Reset streak khi nghỉ quá 1 ngày, hoàn thành học phần ảo không lỗi khóa ngoại và truy vấn my-lessons / my-history', async () => {
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString().split('T')[0];
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u-gap',
      xp: 500,
      streak: 9,
      lastActiveDate: fiveDaysAgo,
    });
    reviewRepo.findOne.mockResolvedValueOnce(null);

    const gapRes = await service.logPractice('u-gap', {
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      score: 85,
      isPassed: true,
    });
    expect(gapRes.streak).toBe(1);

    // Học phần trắc nghiệm ảo ('act-theory-greeting') không phải UUID trong bảng lessons -> vẫn cộng +150 XP an toàn
    lessonRepo.findOne.mockResolvedValueOnce(null);
    userRepo.findOne.mockResolvedValueOnce({ id: 'u-gap', xp: 600 });
    const actRes = await service.completeLesson('u-gap', {
      lessonId: 'act-theory-greeting',
      score: 100,
    });
    expect(actRes.bonusXp).toBe(150);
    expect(actRes.totalXp).toBe(750);

    progressRepo.find.mockResolvedValueOnce([{ id: 'up-1', completed: true }]);
    logRepo.find.mockResolvedValueOnce([{ id: 'log-1', score: 90 }]);
    expect(await service.getUserProgress('u-gap')).toHaveLength(1);
    expect(await service.getPracticeHistory('u-gap', 5)).toHaveLength(1);
  });
});
