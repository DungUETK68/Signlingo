import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { DictionaryService } from './dictionary.service';
import { Word } from './entities/word.entity';
import { Topic } from './entities/topic.entity';
import { Lesson } from './entities/lesson.entity';

describe('DictionaryService', () => {
  let service: DictionaryService;
  let wordRepo: Record<string, jest.Mock>;
  let topicRepo: Record<string, jest.Mock>;
  let lessonRepo: Record<string, jest.Mock>;
  let mockQueryBuilder: Record<string, jest.Mock>;

  beforeEach(async () => {
    mockQueryBuilder = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 'w-1', name: 'Cảm ơn', slug: 'cam_on' }]),
    };

    wordRepo = {
      createQueryBuilder: jest.fn(() => mockQueryBuilder),
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'w-new', ...d })),
      save: jest.fn(async (w) => w),
      remove: jest.fn(async (w) => w),
    };
    topicRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
    };
    lessonRepo = {
      create: jest.fn((d) => ({ id: 'l-new', ...d })),
      save: jest.fn(async (l) => l),
      delete: jest.fn(async () => ({ affected: 1 })),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DictionaryService,
        { provide: getRepositoryToken(Word), useValue: wordRepo },
        { provide: getRepositoryToken(Topic), useValue: topicRepo },
        { provide: getRepositoryToken(Lesson), useValue: lessonRepo },
      ],
    }).compile();

    service = module.get<DictionaryService>(DictionaryService);
  });

  it('TC-DICT-01: findAllWords hỗ trợ tìm kiếm theo từ khóa và lọc theo nhóm chủ đề (bỏ qua "Tất cả")', async () => {
    await service.findAllWords('cảm ơn', 'Tất cả');
    expect(mockQueryBuilder.andWhere).toHaveBeenCalledTimes(1);

    mockQueryBuilder.andWhere.mockClear();
    await service.findAllWords('phở', 'Ẩm thực');
    expect(mockQueryBuilder.andWhere).toHaveBeenCalledTimes(2);
  });

  it('TC-DICT-02: findWordBySlug chuẩn hóa dấu gạch ngang sang gạch dưới và ném NotFoundException nếu không có', async () => {
    wordRepo.findOne.mockResolvedValueOnce({ id: 'w-1', name: 'Cảm ơn', slug: 'cam_on' });
    const word = await service.findWordBySlug('cam-on');
    expect(word.slug).toBe('cam_on');

    wordRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.findWordBySlug('khong-ton-tai')).rejects.toThrow(NotFoundException);
  });

  it('TC-DICT-03: findAllTopicsWithLessons trả danh sách chuyên đề kèm bài học theo thứ tự', async () => {
    topicRepo.find.mockResolvedValue([{ id: 't-1', title: 'Chào hỏi', lessons: [] }]);
    const topics = await service.findAllTopicsWithLessons();
    expect(topics).toHaveLength(1);
    expect(topicRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ relations: ['lessons'] }),
    );
  });

  it('TC-DICT-04: createWord thêm từ mới, tự tạo Lesson khi khớp Topic, và chặn trùng lặp bằng ConflictException', async () => {
    wordRepo.findOne.mockResolvedValueOnce(null);
    topicRepo.findOne.mockResolvedValueOnce({ id: 'topic-food', title: 'Ẩm thực' });

    const saved = await service.createWord({
      name: 'Bún Bò',
      slug: 'bun-bo',
      category: 'Ẩm thực',
      meaning: 'Món bún bò Huế',
      videoUrl: '/vsl400_videos/bun_bo_front.mp4',
    });

    expect(saved.slug).toBe('bun_bo');
    expect(saved.isCustom).toBe(true);
    expect(lessonRepo.save).toHaveBeenCalledTimes(1);

    wordRepo.findOne.mockResolvedValueOnce({ id: 'w-dup', slug: 'bun_bo' });
    await expect(
      service.createWord({
        name: 'Bún Bò',
        slug: 'bun_bo',
        videoUrl: '/vsl400_videos/bun_bo_front.mp4',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('TC-DICT-05: deleteWord xóa từ vựng và xóa đồng bộ bài học cùng slug, báo lỗi nếu từ không tồn tại', async () => {
    wordRepo.findOne.mockResolvedValueOnce({ id: 'w-1', name: 'Bún Bò', slug: 'bun_bo' });
    const res = await service.deleteWord('w-1');
    expect(res.success).toBe(true);
    expect(wordRepo.remove).toHaveBeenCalledTimes(1);
    expect(lessonRepo.delete).toHaveBeenCalledWith({ slug: 'bun_bo' });

    wordRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.deleteWord('missing')).rejects.toThrow(NotFoundException);
  });
});
