import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CommunityService } from './community.service';
import { CommunityWord, CommunityWordStatus } from './entities/community-word.entity';
import { CommunityVote, VoteType } from './entities/community-vote.entity';
import { Word } from '../dictionary/entities/word.entity';
import { Lesson } from '../dictionary/entities/lesson.entity';
import { Topic } from '../dictionary/entities/topic.entity';

describe('CommunityService (Crowd Voting & 80% Approval Flow)', () => {
  let service: CommunityService;
  let cwRepo: Record<string, jest.Mock>;
  let voteRepo: Record<string, jest.Mock>;
  let wordRepo: Record<string, jest.Mock>;
  let lessonRepo: Record<string, jest.Mock>;
  let topicRepo: Record<string, jest.Mock>;
  let mockQb: Record<string, jest.Mock>;

  beforeEach(async () => {
    mockQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    cwRepo = {
      create: jest.fn((d) => ({ id: 'cw-1', ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      remove: jest.fn(async (d) => d),
      createQueryBuilder: jest.fn(() => mockQb),
    };
    voteRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'v-1', ...d })),
      save: jest.fn(async (d) => d),
      remove: jest.fn(async (d) => d),
      count: jest.fn(),
      delete: jest.fn(async () => ({ affected: 1 })),
      createQueryBuilder: jest.fn(() => mockQb),
    };
    wordRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ id: 'w-comm', ...d })),
      save: jest.fn(async (d) => d),
    };
    lessonRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ id: 'l-comm', ...d })),
      save: jest.fn(async (d) => d),
    };
    topicRepo = {
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommunityService,
        { provide: getRepositoryToken(CommunityWord), useValue: cwRepo },
        { provide: getRepositoryToken(CommunityVote), useValue: voteRepo },
        { provide: getRepositoryToken(Word), useValue: wordRepo },
        { provide: getRepositoryToken(Lesson), useValue: lessonRepo },
        { provide: getRepositoryToken(Topic), useValue: topicRepo },
      ],
    }).compile();

    service = module.get<CommunityService>(CommunityService);
  });

  it('TC-COMM-01: create tạo từ cộng đồng mới ở trạng thái VOTING và từ chối tên rỗng bằng BadRequestException', async () => {
    await expect(service.create({ word: '   ' })).rejects.toThrow(BadRequestException);

    const created = await service.create(
      { word: 'Trà Sữa Trân Châu', dialect: 'Toàn quốc' },
      { id: 'u-1', fullName: 'Học Viên Trẻ' },
    );
    expect(created.slug).toBe('tra-sua-tran-chau');
    expect(created.status).toBe(CommunityWordStatus.VOTING);
    expect(created.supportRate).toBe(0);
  });

  it('TC-COMM-02: vote xử lý trọn vẹn thêm mới, hủy vote khi bấm trùng (toggle), đổi chiều UP <-> DOWN và tính đúng supportRate (%)', async () => {
    const wordEntity = {
      id: 'cw-1',
      word: 'Trà Sữa',
      upvotes: 0,
      downvotes: 0,
      totalVotes: 0,
      supportRate: 0,
    };
    cwRepo.findOne.mockResolvedValue(wordEntity);

    // 1. Vote UP mới (4 UP, 1 DOWN -> 80%)
    voteRepo.findOne.mockResolvedValueOnce(null);
    voteRepo.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    const r1 = await service.vote('cw-1', { voteType: 'UP' }, { id: 'u-1' });
    expect(r1.userVote).toBe(VoteType.UP);
    expect(r1.supportRate).toBe(80);

    // 2. Bấm lại cùng UP -> Hủy vote (toggle)
    voteRepo.findOne.mockResolvedValueOnce({ id: 'v-1', voteType: VoteType.UP });
    voteRepo.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    const r2 = await service.vote('cw-1', { voteType: 'UP' }, { id: 'u-1' });
    expect(r2.userVote).toBeNull();
    expect(voteRepo.remove).toHaveBeenCalledTimes(1);
    expect(r2.supportRate).toBe(75);

    // 3. Đổi từ UP sang DOWN
    voteRepo.findOne.mockResolvedValueOnce({ id: 'v-1', voteType: VoteType.UP });
    voteRepo.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2);
    const r3 = await service.vote('cw-1', { voteType: 'DOWN' }, { id: 'u-1' });
    expect(r3.userVote).toBe(VoteType.DOWN);
    expect(r3.supportRate).toBe(60);
  });

  it('TC-COMM-03: getEligibleForAdmin lọc đúng các từ đạt >= 10 người bỏ phiếu, >= 80% ủng hộ và đang ở trạng thái VOTING', async () => {
    await service.getEligibleForAdmin('trà');
    expect(mockQb.where).toHaveBeenCalledWith('cw.status = :status', {
      status: CommunityWordStatus.VOTING,
    });
    expect(mockQb.andWhere).toHaveBeenCalledWith('cw.supportRate >= :minSupportRate', { minSupportRate: 80 });
    expect(mockQb.andWhere).toHaveBeenCalledWith('cw.totalVotes >= :minVotes', { minVotes: 10 });
  });

  it('TC-COMM-04: approve chặn từ chưa đủ 10 phiếu, duyệt từ đủ chuẩn vào từ điển chính thức, reject từ chối và delete dọn sạch cả vote lẫn từ', async () => {
    // Chặn duyệt khi chưa đủ 10 phiếu bầu
    cwRepo.findOne.mockResolvedValueOnce({
      id: 'cw-under-10',
      word: 'Chào',
      slug: 'chao',
      totalVotes: 9,
      upvotes: 9,
      supportRate: 100,
      status: CommunityWordStatus.VOTING,
    });
    await expect(service.approve('cw-under-10')).rejects.toThrow(BadRequestException);

    // Đủ >= 10 phiếu & >= 80% ủng hộ -> duyệt thành công
    cwRepo.findOne.mockResolvedValueOnce({
      id: 'cw-1',
      word: 'Bánh Tráng Trộn',
      slug: 'banh-trang-tron',
      topic: 'food',
      topicLabel: 'Ẩm thực',
      totalVotes: 10,
      upvotes: 9,
      supportRate: 90,
      status: CommunityWordStatus.VOTING,
    });
    wordRepo.findOne.mockResolvedValueOnce(null);
    topicRepo.findOne.mockResolvedValueOnce({ id: 't-food', title: 'Ẩm thực' });

    const approved = await service.approve('cw-1', { feedback: 'Đạt tối thiểu 10 phiếu và trên 80% bình chọn!' });
    expect(approved.success).toBe(true);
    expect(approved.communityWord.status).toBe(CommunityWordStatus.APPROVED);
    expect(approved.officialWord?.name).toBe('Bánh Tráng Trộn');
    expect(lessonRepo.save).toHaveBeenCalledTimes(1);

    cwRepo.findOne.mockResolvedValueOnce({
      id: 'cw-2',
      word: 'Từ Chưa Chuẩn',
      status: CommunityWordStatus.VOTING,
    });
    const rejected = await service.reject('cw-2', { feedback: 'Chưa chuẩn ký hiệu' });
    expect(rejected.status).toBe(CommunityWordStatus.REJECTED);

    cwRepo.findOne.mockResolvedValueOnce({ id: 'cw-2', word: 'Từ Chưa Chuẩn' });
    const deleted = await service.delete('cw-2');
    expect(deleted.success).toBe(true);
    expect(voteRepo.delete).toHaveBeenCalledWith({ wordId: 'cw-2' });
    expect(cwRepo.remove).toHaveBeenCalledTimes(1);

    cwRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.delete('cw-404')).rejects.toThrow(NotFoundException);
  });

  it('TC-COMM-05: findAll ánh xạ userVote cho người đang đăng nhập, findMy, findOne và kiểm tra NotFoundException trên vote/approve/reject', async () => {
    mockQb.getMany
      .mockResolvedValueOnce([{ id: 'cw-1', word: 'Trà Đá' }]) // words list
      .mockResolvedValueOnce([{ wordId: 'cw-1', voteType: VoteType.UP }]); // userVotes

    const listWithUser = await service.findAll('u-1', 'trà', 'VOTING');
    expect(listWithUser[0].userVote).toBe(VoteType.UP);

    mockQb.getMany.mockResolvedValueOnce([{ id: 'cw-1', word: 'Trà Đá' }]);
    const listGuest = await service.findAll(undefined, '', 'all');
    expect(listGuest[0].userVote).toBeNull();

    cwRepo.find.mockResolvedValueOnce([{ id: 'cw-my', word: 'Từ Của Tôi' }]);
    expect(await service.findMy('u-1')).toHaveLength(1);

    cwRepo.findOne.mockResolvedValueOnce({ id: 'cw-1', word: 'Trà Đá' });
    voteRepo.findOne.mockResolvedValueOnce({ voteType: VoteType.DOWN });
    const detail = await service.findOne('cw-1', 'u-1');
    expect(detail.userVote).toBe(VoteType.DOWN);

    cwRepo.findOne.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    await expect(service.vote('missing', { voteType: 'UP' }, { id: 'u-1' })).rejects.toThrow(NotFoundException);
    await expect(service.approve('missing')).rejects.toThrow(NotFoundException);
    await expect(service.reject('missing')).rejects.toThrow(NotFoundException);
  });
});
