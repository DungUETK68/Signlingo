import { UnauthorizedException, ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { allEntities, getTypeOrmConfig } from '../config/typeorm.config';
import { JwtStrategy } from './auth/jwt.strategy';
import { AuthController } from './auth/auth.controller';
import { UsersController } from './users/users.controller';
import { DictionaryController } from './dictionary/dictionary.controller';
import { SentencesController } from './sentences/sentences.controller';
import { ProgressController } from './progress/progress.controller';
import { AdaptiveController } from './adaptive/adaptive.controller';
import { ContributionsController } from './contributions/contributions.controller';
import { CommunityController } from './community/community.controller';
import { CreateContributionDto } from './contributions/dto/contribution.dto';
import { CreateCommunityWordDto } from './community/dto/community.dto';
import { LogPracticeDto } from './progress/dto/progress.dto';

describe('TypeORM Config, JwtStrategy, All 8 Controllers & DTO Transforms', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('TC-CFG-01: typeorm.config đăng ký đầy đủ 11 Entities chuẩn và chuyển đổi đúng giữa SQLite & PostgreSQL', () => {
    expect(allEntities).toHaveLength(11);

    process.env.DB_TYPE = 'sqlite';
    process.env.DB_SQLITE_PATH = ':memory:';
    const sqliteCfg: any = getTypeOrmConfig();
    expect(sqliteCfg.type).toBe('sqlite');
    expect(sqliteCfg.database).toBe(':memory:');

    delete process.env.DB_TYPE;
    process.env.DB_HOST = 'db.signlingo.internal';
    process.env.DB_PORT = '5433';
    const pgCfg: any = getTypeOrmConfig();
    expect(pgCfg.type).toBe('postgres');
    expect(pgCfg.host).toBe('db.signlingo.internal');
    expect(pgCfg.port).toBe(5433);
  });

  it('TC-AUTH-09: JwtStrategy.validate trả user hợp lệ và ném UnauthorizedException nếu tài khoản đã bị xóa', async () => {
    const mockUserRepo: any = {
      findOne: jest
        .fn()
        .mockResolvedValueOnce({ id: 'u-1', email: 'a@signlingo.com', role: 'LEARNER' })
        .mockResolvedValueOnce(null),
    };
    const strategy = new JwtStrategy(mockUserRepo);

    const validUser = await strategy.validate({ sub: 'u-1', email: 'a@signlingo.com', role: 'LEARNER' });
    expect(validUser.id).toBe('u-1');

    await expect(
      strategy.validate({ sub: 'deleted-id', email: 'x@signlingo.com', role: 'LEARNER' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('TC-CTRL-01: AuthController & UsersController ủy quyền chính xác và lọc bỏ passwordHash ở getProfile', async () => {
    const authSvc: any = {
      register: jest.fn().mockResolvedValue({ accessToken: 't1' }),
      login: jest.fn().mockResolvedValue({ accessToken: 't2' }),
      getMe: jest.fn().mockResolvedValue({ id: 'u-1' }),
    };
    const authCtrl = new AuthController(authSvc);
    await authCtrl.register({ email: 'a@b.com', password: '123456', fullName: 'A' });
    await authCtrl.login({ email: 'a@b.com', password: '123456' });
    await authCtrl.getMe({ id: 'u-1' } as any);
    expect(authSvc.getMe).toHaveBeenCalledWith('u-1');

    const usersSvc: any = {
      findAllUsers: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue({ id: 'u-1', email: 'a@b.com', passwordHash: 'secret' }),
      updateProfile: jest.fn().mockResolvedValue({ id: 'u-1', fullName: 'Mới' }),
      refillHearts: jest.fn().mockResolvedValue({ hearts: 5 }),
    };
    const usersCtrl = new UsersController(usersSvc);
    await usersCtrl.getAllUsers();
    const profile = await usersCtrl.getProfile({ id: 'u-1' } as any);
    expect((profile as any).passwordHash).toBeUndefined();
    await usersCtrl.updateProfile({ id: 'u-1' } as any, { fullName: 'Mới' });
    expect(await usersCtrl.refillHearts({ id: 'u-1' } as any)).toEqual({ hearts: 5 });
  });

  it('TC-CTRL-02: DictionaryController & SentencesController chuyển tiếp đúng query/param', async () => {
    const dictSvc: any = {
      findAllWords: jest.fn().mockResolvedValue([]),
      findWordBySlug: jest.fn().mockResolvedValue({ slug: 'cam_on' }),
      findAllTopicsWithLessons: jest.fn().mockResolvedValue([]),
      createWord: jest.fn().mockResolvedValue({ id: 'w-1' }),
      deleteWord: jest.fn().mockResolvedValue({ success: true }),
    };
    const dictCtrl = new DictionaryController(dictSvc);
    await dictCtrl.findAllWords('cảm', 'Chào hỏi');
    await dictCtrl.findWordBySlug('cam_on');
    await dictCtrl.findAllTopics();
    await dictCtrl.createWord({ name: 'A', slug: 'a', videoUrl: '/v.mp4' });
    await dictCtrl.deleteWord('w-1');
    expect(dictSvc.deleteWord).toHaveBeenCalledWith('w-1');

    const sentSvc: any = {
      findAllSentences: jest.fn().mockResolvedValue([]),
      findSentenceBySlug: jest.fn().mockResolvedValue({ slug: 's-1' }),
    };
    const sentCtrl = new SentencesController(sentSvc);
    await sentCtrl.findAllSentences('Ẩm thực');
    await sentCtrl.findSentenceBySlug('s-1');
    expect(sentSvc.findSentenceBySlug).toHaveBeenCalledWith('s-1');
  });

  it('TC-CTRL-03: ProgressController & AdaptiveController xử lý cả khách chưa đăng nhập và giới hạn limit', async () => {
    const progSvc: any = {
      logPractice: jest.fn().mockResolvedValue({ xpGained: 0 }),
      completeLesson: jest.fn().mockResolvedValue({ bonusXp: 150 }),
      getUserProgress: jest.fn().mockResolvedValue([]),
      getPracticeHistory: jest.fn().mockResolvedValue([]),
      getLeaderboard: jest.fn().mockResolvedValue([]),
    };
    const progCtrl = new ProgressController(progSvc);

    // Khách vãng lai (user = null)
    await progCtrl.logPractice(null, { wordSlug: 'a', wordName: 'A', score: 80, isPassed: true });
    expect(progSvc.logPractice).toHaveBeenCalledWith(null, expect.any(Object));

    await progCtrl.completeLesson({ id: 'u-1' } as any, { lessonId: 'l-1', score: 90 });
    await progCtrl.getUserProgress({ id: 'u-1' } as any);
    await progCtrl.getPracticeHistory({ id: 'u-1' } as any, undefined);
    expect(progSvc.getPracticeHistory).toHaveBeenLastCalledWith('u-1', 20);
    await progCtrl.getPracticeHistory({ id: 'u-1' } as any, 5);
    expect(progSvc.getPracticeHistory).toHaveBeenLastCalledWith('u-1', 5);
    await progCtrl.getLeaderboard(10);
    expect(progSvc.getLeaderboard).toHaveBeenLastCalledWith(10);

    const adaptSvc: any = {
      getDueReviewItems: jest.fn().mockResolvedValue([]),
      getMemoryOverview: jest.fn().mockResolvedValue({}),
      syncSavedWords: jest.fn().mockResolvedValue({}),
      submitReviewResult: jest.fn().mockResolvedValue({}),
      getAdaptiveRecommendations: jest.fn().mockResolvedValue({}),
    };
    const adaptCtrl = new AdaptiveController(adaptSvc);
    const u = { id: 'u-1' } as any;
    await adaptCtrl.getDueReviewItems(u);
    await adaptCtrl.getMemoryOverview(u);
    await adaptCtrl.syncSavedWords(u, { words: [] });
    await adaptCtrl.submitReviewResult(u, { wordSlug: 'a', wordName: 'A', choice: 'remembered' });
    await adaptCtrl.getAdaptiveRecommendations(u);
    expect(adaptSvc.getAdaptiveRecommendations).toHaveBeenCalledWith('u-1');
  });

  it('TC-CTRL-04: ContributionsController & CommunityController chuyển tiếp đầy đủ các thao tác CRUD, Vote và Duyệt', async () => {
    const cbSvc: any = {
      create: jest.fn(),
      findMy: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      delete: jest.fn(),
    };
    const cbCtrl = new ContributionsController(cbSvc);
    const req = { user: { id: 'u-1' } };
    await cbCtrl.create({ word: 'A' }, req);
    await cbCtrl.findMy(req);
    await cbCtrl.findAll('PENDING', 'a');
    await cbCtrl.findOne('cb-1');
    await cbCtrl.update('cb-1', { word: 'B' });
    await cbCtrl.approve('cb-1', { feedback: 'OK' });
    await cbCtrl.reject('cb-1', { feedback: 'No' });
    await cbCtrl.delete('cb-1');
    expect(cbSvc.delete).toHaveBeenCalledWith('cb-1');

    const commSvc: any = {
      create: jest.fn(),
      findAll: jest.fn(),
      findMy: jest.fn(),
      getEligibleForAdmin: jest.fn(),
      findOne: jest.fn(),
      vote: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      delete: jest.fn(),
    };
    const commCtrl = new CommunityController(commSvc);
    await commCtrl.create({ word: 'A' }, req);
    await commCtrl.findAll('a', 'VOTING', undefined);
    await commCtrl.findMy(req);
    await commCtrl.getEligibleForAdmin('a');
    await commCtrl.findOne('cw-1', req);
    await commCtrl.vote('cw-1', { voteType: 'UP' }, req);
    await commCtrl.approve('cw-1', { feedback: 'OK' });
    await commCtrl.reject('cw-1', { feedback: 'No' });
    await commCtrl.delete('cw-1');
    expect(commSvc.delete).toHaveBeenCalledWith('cw-1');
  });

  it('TC-DTO-01: Kiểm tra @Transform chuẩn hóa videoFront/videoSide và ràng buộc biên điểm số âm (< 0)', async () => {
    const cbDto = plainToInstance(CreateContributionDto, {
      word: 'Phở Cuốn',
      videoFront: { previewUrl: 'blob:local-1' },
      videoSide: { url: '/uploads/side.mp4' },
    });
    expect(cbDto.videoFront).toBe('blob:local-1');
    expect(cbDto.videoSide).toBe('/uploads/side.mp4');

    const commDto = plainToInstance(CreateCommunityWordDto, {
      word: 'Bún Chả',
      videoFront: 12345 as any, // Giá trị sai kiểu object/string -> ép về ''
      videoSide: '/uploads/bun_cha.mp4',
    });
    expect(commDto.videoFront).toBe('');
    expect(commDto.videoSide).toBe('/uploads/bun_cha.mp4');

    const invalidLog = plainToInstance(LogPracticeDto, {
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      score: -10,
      isPassed: false,
    });
    const errors = await validate(invalidLog);
    expect(errors.length).toBeGreaterThan(0);
  });
});
