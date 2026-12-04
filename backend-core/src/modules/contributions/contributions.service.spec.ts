import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { ContributionsService } from './contributions.service';
import { WordContribution, ContributionStatus } from './entities/word-contribution.entity';
import { Word } from '../dictionary/entities/word.entity';
import { Topic } from '../dictionary/entities/topic.entity';
import { Lesson } from '../dictionary/entities/lesson.entity';

describe('ContributionsService', () => {
  let service: ContributionsService;
  let contribRepo: Record<string, jest.Mock>;
  let wordRepo: Record<string, jest.Mock>;
  let topicRepo: Record<string, jest.Mock>;
  let lessonRepo: Record<string, jest.Mock>;
  let mockQb: Record<string, jest.Mock>;

  beforeEach(async () => {
    mockQb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    contribRepo = {
      create: jest.fn((d) => ({ id: 'cb-1', ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      remove: jest.fn(async (d) => d),
      createQueryBuilder: jest.fn(() => mockQb),
    };
    wordRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'w-synced', ...d })),
      save: jest.fn(async (d) => d),
    };
    topicRepo = {
      findOne: jest.fn(),
    };
    lessonRepo = {
      create: jest.fn((d) => ({ id: 'l-synced', ...d })),
      save: jest.fn(async (d) => d),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContributionsService,
        { provide: getRepositoryToken(WordContribution), useValue: contribRepo },
        { provide: getRepositoryToken(Word), useValue: wordRepo },
        { provide: getRepositoryToken(Topic), useValue: topicRepo },
        { provide: getRepositoryToken(Lesson), useValue: lessonRepo },
      ],
    }).compile();

    service = module.get<ContributionsService>(ContributionsService);
  });

  it('TC-CONT-01: create tự sinh slug chuẩn không dấu tiếng Việt và gắn trạng thái PENDING', async () => {
    const created = await service.create(
      {
        word: 'Đường Phố Đông Đúc',
        topic: 'travel',
        topicLabel: 'Giao thông',
        dialect: 'Miền Bắc',
        description: 'Mô tả đường phố',
      },
      { id: 'u-1', fullName: 'Trần Thu Hà', email: 'ha@signlingo.com' },
    );

    expect(created.slug).toBe('duong_pho_dong_duc');
    expect(created.status).toBe(ContributionStatus.PENDING);
    expect(created.contributorName).toBe('Trần Thu Hà');
  });

  it('TC-CONT-02: findMy, findAll, update và kiểm tra NotFoundException trên findOne', async () => {
    expect(await service.findMy('')).toEqual([]);
    await service.findAll('PENDING', 'cà phê');
    expect(mockQb.andWhere).toHaveBeenCalledTimes(2);

    contribRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.findOne('cb-404')).rejects.toThrow(NotFoundException);

    contribRepo.findOne.mockResolvedValueOnce({
      id: 'cb-1',
      word: 'Cũ',
      slug: 'cu',
      status: ContributionStatus.PENDING,
    });
    const updated = await service.update('cb-1', { word: 'Bánh Mì Nóng' });
    expect(updated.slug).toBe('banh_mi_nong');
  });

  it('TC-CONT-03: approve chuyển trạng thái APPROVED và tự động đồng bộ vào bảng Word + Lesson chính thức', async () => {
    contribRepo.findOne.mockResolvedValue({
      id: 'cb-1',
      word: 'Cà Phê Sữa',
      slug: 'ca_phe_sua',
      topic: 'food',
      topicLabel: 'Ẩm thực',
      dialect: 'Miền Nam',
      difficulty: 'Dễ',
      videoFront: '/uploads/ca_phe_front.mp4',
      status: ContributionStatus.PENDING,
    });
    wordRepo.findOne.mockResolvedValue(null);
    topicRepo.findOne.mockResolvedValue({ id: 't-food', title: 'Ẩm thực' });

    const res = await service.approve('cb-1', { feedback: 'Rất rõ nét!' });
    expect(res.success).toBe(true);
    expect(res.contribution.status).toBe(ContributionStatus.APPROVED);
    expect(res.word?.slug).toBe('ca_phe_sua');
    expect(lessonRepo.save).toHaveBeenCalledTimes(1);
  });

  it('TC-CONT-04: reject gắn trạng thái REJECTED kèm phản hồi và delete xóa bản ghi đóng góp', async () => {
    contribRepo.findOne.mockResolvedValueOnce({
      id: 'cb-2',
      word: 'Từ Lỗi',
      status: ContributionStatus.PENDING,
    });
    const rejected = await service.reject('cb-2', { feedback: 'Video bị ngược sáng' });
    expect(rejected.status).toBe(ContributionStatus.REJECTED);
    expect(rejected.adminFeedback).toBe('Video bị ngược sáng');

    contribRepo.findOne.mockResolvedValueOnce({ id: 'cb-2', word: 'Từ Lỗi' });
    const deleted = await service.delete('cb-2');
    expect(deleted.success).toBe(true);
    expect(contribRepo.remove).toHaveBeenCalledTimes(1);
  });
});
