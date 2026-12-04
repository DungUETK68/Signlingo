import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SeedService } from './seed.service';
import { User, UserRole } from '../users/entities/user.entity';
import { Topic } from '../dictionary/entities/topic.entity';
import { Lesson } from '../dictionary/entities/lesson.entity';
import { Word } from '../dictionary/entities/word.entity';
import { Sentence } from '../sentences/entities/sentence.entity';
import { PracticeLog } from '../progress/entities/practice-log.entity';
import { UserProgress } from '../progress/entities/user-progress.entity';
import { ReviewItem } from '../adaptive/entities/review-item.entity';

describe('SeedService (Bootstrap Idempotency & Cleanup)', () => {
  let service: SeedService;
  let userRepo: Record<string, jest.Mock>;
  let topicRepo: Record<string, jest.Mock>;
  let lessonRepo: Record<string, jest.Mock>;
  let wordRepo: Record<string, jest.Mock>;
  let sentenceRepo: Record<string, jest.Mock>;
  let logRepo: Record<string, jest.Mock>;
  let progressRepo: Record<string, jest.Mock>;
  let reviewRepo: Record<string, jest.Mock>;

  beforeEach(async () => {
    const deleteQb = {
      delete: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    };

    userRepo = {
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        if (where?.email === 'baongoc@signlingo.com') {
          return { id: 'old-demo-1', email: 'baongoc@signlingo.com' };
        }
        return null;
      }),
      create: jest.fn((d) => ({ id: `u-${d.email}`, ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({}),
    };
    topicRepo = {
      count: jest.fn().mockResolvedValue(12),
      findOne: jest.fn().mockResolvedValue(null),
      createQueryBuilder: jest.fn(() => deleteQb),
    };
    lessonRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({}),
      createQueryBuilder: jest.fn(() => deleteQb),
    };
    wordRepo = {
      count: jest.fn().mockResolvedValue(400),
      delete: jest.fn().mockResolvedValue({}),
    };
    sentenceRepo = {
      count: jest.fn().mockResolvedValue(100),
      findOne: jest.fn().mockResolvedValue({ id: 's-existing' }),
      create: jest.fn((d) => d),
      save: jest.fn(async (d) => d),
    };
    logRepo = {
      count: jest.fn().mockResolvedValue(5),
      delete: jest.fn().mockResolvedValue({}),
    };
    progressRepo = {
      delete: jest.fn().mockResolvedValue({}),
      createQueryBuilder: jest.fn(() => deleteQb),
    };
    reviewRepo = {
      delete: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SeedService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Topic), useValue: topicRepo },
        { provide: getRepositoryToken(Lesson), useValue: lessonRepo },
        { provide: getRepositoryToken(Word), useValue: wordRepo },
        { provide: getRepositoryToken(Sentence), useValue: sentenceRepo },
        { provide: getRepositoryToken(PracticeLog), useValue: logRepo },
        { provide: getRepositoryToken(UserProgress), useValue: progressRepo },
        { provide: getRepositoryToken(ReviewItem), useValue: reviewRepo },
      ],
    }).compile();

    service = module.get<SeedService>(SeedService);
  });

  it('TC-SEED-01: onApplicationBootstrap tạo Admin + Learner mặc định, dọn sạch tài khoản mẫu cũ và không nạp trùng khi đã đủ 12 Topic & 400 Từ', async () => {
    await service.onApplicationBootstrap();

    // Đã xóa từ mẫu lỗi 'chao'
    expect(wordRepo.delete).toHaveBeenCalledWith({ slug: 'chao' });
    // Đã dọn dẹp tài khoản demo cũ 'baongoc@signlingo.com'
    expect(userRepo.delete).toHaveBeenCalledWith({ id: 'old-demo-1' });
    // Đã khởi tạo cả Admin và Learner tiêu chuẩn
    expect(userRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'admin@signlingo.com', role: UserRole.ADMIN }),
    );
    expect(userRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'learner@signlingo.com', role: UserRole.LEARNER }),
    );
    // Đã đủ 12 Topic & 400 từ -> không xóa/ghi đè lại bảng topics
    expect(topicRepo.createQueryBuilder).not.toHaveBeenCalled();
  });
});
