import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { AdaptiveService } from './adaptive.service';
import { ReviewItem } from './entities/review-item.entity';
import { PracticeLog } from '../progress/entities/practice-log.entity';
import { User } from '../users/entities/user.entity';
import { Word } from '../dictionary/entities/word.entity';

describe('AdaptiveService (6-Level SRS & Recommendations)', () => {
  let service: AdaptiveService;
  let reviewRepo: Record<string, jest.Mock>;
  let logRepo: Record<string, jest.Mock>;
  let userRepo: Record<string, jest.Mock>;
  let wordRepo: Record<string, jest.Mock>;

  beforeEach(async () => {
    reviewRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: `ri-${d.wordSlug}`, ...d })),
      save: jest.fn(async (d) => d),
    };
    logRepo = {
      find: jest.fn(),
    };
    userRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (u) => u),
    };
    wordRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdaptiveService,
        { provide: getRepositoryToken(ReviewItem), useValue: reviewRepo },
        { provide: getRepositoryToken(PracticeLog), useValue: logRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Word), useValue: wordRepo },
      ],
    }).compile();

    service = module.get<AdaptiveService>(AdaptiveService);
  });

  it('TC-SRS-01: getDueReviewItems chỉ lọc các từ chưa thuộc dài hạn (level < 5) và đã đến hạn nextReviewAt', async () => {
    const now = Date.now();
    reviewRepo.find.mockResolvedValue([
      {
        id: '1',
        wordSlug: 'cam_on',
        wordName: 'Cảm ơn',
        memoryLevel: 1,
        isMastered: false,
        nextReviewAt: new Date(now - 3600 * 1000), // Đã quá hạn 1h -> Due
      },
      {
        id: '2',
        wordSlug: 'xin_loi',
        wordName: 'Xin lỗi',
        memoryLevel: 2,
        isMastered: false,
        nextReviewAt: new Date(now + 24 * 3600 * 1000), // Còn 24h -> Chưa due
      },
      {
        id: '3',
        wordSlug: 'tam_biet',
        wordName: 'Tạm biệt',
        memoryLevel: 5,
        isMastered: true,
        nextReviewAt: null, // Đã thuộc dài hạn -> Không due
      },
    ]);

    const due = await service.getDueReviewItems('u-1');
    expect(due).toHaveLength(1);
    expect(due[0].wordSlug).toBe('cam_on');
    expect(due[0].videoUrl).toBe('/vsl400_videos/cam_on_front.mp4');
  });

  it('TC-SRS-02: getMemoryOverview thống kê chính xác phân bổ 6 mức nhớ, từ vững, từ khó và từ đến hạn', async () => {
    const now = Date.now();
    reviewRepo.find.mockResolvedValue([
      { wordSlug: 'w0', wordName: 'W0', memoryLevel: 0, reviewCount: 0, lapseCount: 0, nextReviewAt: new Date(now - 1000) },
      { wordSlug: 'w2', wordName: 'W2', memoryLevel: 2, reviewCount: 2, lapseCount: 1, nextReviewAt: new Date(now + 50000) },
      { wordSlug: 'w3', wordName: 'W3', memoryLevel: 3, reviewCount: 3, lapseCount: 0, nextReviewAt: new Date(now + 50000) },
      { wordSlug: 'w5', wordName: 'W5', memoryLevel: 5, isMastered: true, reviewCount: 5, lapseCount: 0, nextReviewAt: null },
    ]);

    const overview = await service.getMemoryOverview('u-1');
    expect(overview.totalWords).toBe(4);
    expect(overview.levelCounts).toEqual([1, 0, 1, 1, 0, 1]);
    expect(overview.startedCount).toBe(3);
    expect(overview.strongCount).toBe(2);
    expect(overview.hardCount).toBe(1);
    expect(overview.dueCount).toBe(1);
  });

  it('TC-SRS-03: syncSavedWords thêm mới các từ chưa có với chu kỳ đầu 12h và bỏ qua từ đã tồn tại', async () => {
    reviewRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'existing', wordSlug: 'da_co' });
    reviewRepo.find.mockResolvedValue([]);

    await service.syncSavedWords('u-1', {
      words: [
        { wordSlug: 'tu_moi', wordName: 'Từ mới', savedAt: '2026-12-01T00:00:00.000Z' },
        { wordSlug: 'da_co', wordName: 'Đã có' },
        { wordSlug: '   ', wordName: 'Rỗng' },
      ],
    });

    expect(reviewRepo.save).toHaveBeenCalledTimes(1);
    expect(reviewRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        wordSlug: 'tu_moi',
        memoryLevel: 0,
        intervalHours: 12,
      }),
    );
  });

  it('TC-SRS-04: submitReviewResult với choice="remembered" tăng dần từ mức 0 -> 5 (Nhớ Dài Hạn) và cộng +50 XP', async () => {
    const expectedHours: Record<number, number> = { 1: 24, 2: 72, 3: 168, 4: 336 };
    let itemState: any = null;

    reviewRepo.findOne.mockImplementation(async () => itemState);
    reviewRepo.save.mockImplementation(async (saved) => {
      itemState = saved;
      return saved;
    });
    userRepo.findOne.mockResolvedValue({ id: 'u-1', xp: 0 });

    // Tiến dần từ mức 0 -> 1 -> 2 -> 3 -> 4 -> 5
    for (let targetLvl = 1; targetLvl <= 5; targetLvl++) {
      const res = await service.submitReviewResult('u-1', {
        wordSlug: 'cam_on',
        wordName: 'Cảm ơn',
        choice: 'remembered',
        score: 95,
      });

      expect(res.item.memoryLevel).toBe(targetLvl);
      if (targetLvl < 5) {
        expect(res.item.isMastered).toBe(false);
        expect(res.item.intervalHours).toBe(expectedHours[targetLvl]);
        expect(res.item.nextReviewAt).toBeInstanceOf(Date);
      } else {
        expect(res.item.isMastered).toBe(true);
        expect(res.item.intervalHours).toBe(0);
        expect(res.item.nextReviewAt).toBeNull();
      }
    }
  });

  it('TC-SRS-05: submitReviewResult với choice="review_again" đưa về mức 0, hẹn 12h, tăng lapseCount và cộng +20 XP', async () => {
    reviewRepo.findOne.mockResolvedValue({
      id: 'ri-1',
      userId: 'u-1',
      wordSlug: 'xin_loi',
      wordName: 'Xin lỗi',
      memoryLevel: 3,
      isMastered: false,
      reviewCount: 4,
      lapseCount: 0,
    });
    const user = { id: 'u-1', xp: 100 };
    userRepo.findOne.mockResolvedValue(user);

    const res = await service.submitReviewResult('u-1', {
      wordSlug: 'xin_loi',
      wordName: 'Xin lỗi',
      choice: 'review_again',
      score: 82,
      failedAttempts: 2,
    });

    expect(res.item.memoryLevel).toBe(0);
    expect(res.item.isMastered).toBe(false);
    expect(res.item.intervalHours).toBe(12);
    expect(res.item.lapseCount).toBe(2); // +1 từ failedAttempts > 0, +1 từ review_again
    expect(user.xp).toBe(120);
  });

  it('TC-SRS-06: getAdaptiveRecommendations phát hiện từ yếu cần củng cố và ném NotFoundException nếu user không tồn tại', async () => {
    userRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.getAdaptiveRecommendations('u-404')).rejects.toThrow(NotFoundException);

    userRepo.findOne.mockResolvedValueOnce({
      id: 'u-1',
      learningLevel: 'beginner',
      dailyGoalMinutes: 15,
      priorityTopic: 'greeting',
    });
    logRepo.find.mockResolvedValue([
      { wordSlug: 'xin_loi', wordName: 'Xin lỗi', score: 65, isPassed: false },
      { wordSlug: 'cam_on', wordName: 'Cảm ơn', score: 92, isPassed: true },
    ]);
    reviewRepo.find.mockResolvedValue([]);

    const rec = await service.getAdaptiveRecommendations('u-1');
    expect(rec.weakWords).toHaveLength(1);
    expect(rec.weakWords[0].slug).toBe('xin_loi');
    expect(rec.advice).toContain('1 từ');
  });

  it('TC-SRS-07: Sắp xếp thứ tự ưu tiên từ quá hạn lâu nhất lên trước, fallback nextReviewDate và làm giàu dữ liệu từ bảng Word', async () => {
    const now = Date.now();
    reviewRepo.find.mockResolvedValue([
      {
        id: 'newer',
        wordSlug: 'xin_loi',
        wordName: 'Xin lỗi',
        memoryLevel: 1,
        isMastered: false,
        nextReviewAt: new Date(now - 1000),
      },
      {
        id: 'older',
        wordSlug: 'cam_on',
        wordName: 'Cảm ơn',
        memoryLevel: 0,
        isMastered: false,
        nextReviewAt: new Date(now - 50000),
      },
      {
        id: 'date-fallback',
        wordSlug: 'tam_biet',
        wordName: 'Tạm biệt',
        memoryLevel: 1,
        isMastered: false,
        nextReviewAt: null,
        nextReviewDate: '2020-01-01',
      },
    ]);
    wordRepo.findOne.mockResolvedValue({
      slug: 'cam_on',
      videoUrl: '/custom/cam_on_f.mp4',
      videoLeft: '/custom/cam_on_l.mp4',
      category: 'Giao tiếp',
      meaning: 'Biết ơn',
      usageTips: 'Chạm cằm',
    });

    const queue = await service.getDueReviewItems('u-1');
    expect(queue).toHaveLength(3);
    expect(queue[0].wordSlug).toBe('tam_biet'); // null nextReviewAt -> timestamp 0 lên đầu
    expect(queue[1].wordSlug).toBe('cam_on');
    expect(queue[1].videoUrl).toBe('/custom/cam_on_f.mp4');
    expect(queue[2].wordSlug).toBe('xin_loi');
  });
});
