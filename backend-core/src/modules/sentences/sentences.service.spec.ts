import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { SentencesService } from './sentences.service';
import { Sentence } from './entities/sentence.entity';

describe('SentencesService', () => {
  let service: SentencesService;
  let sentenceRepo: Record<string, jest.Mock>;

  beforeEach(async () => {
    sentenceRepo = {
      find: jest.fn().mockResolvedValue([
        { id: 's-1', slug: 'em-cam-on-anh', title: 'Em cảm ơn anh', category: 'Giao tiếp & Xã giao' },
      ]),
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SentencesService,
        { provide: getRepositoryToken(Sentence), useValue: sentenceRepo },
      ],
    }).compile();

    service = module.get<SentencesService>(SentencesService);
  });

  it('TC-SENT-01: findAllSentences lấy toàn bộ câu hoặc lọc chính xác theo category', async () => {
    await service.findAllSentences();
    expect(sentenceRepo.find).toHaveBeenCalledWith({ order: { orderIndex: 'ASC' } });

    await service.findAllSentences('Tất cả');
    expect(sentenceRepo.find).toHaveBeenLastCalledWith({ order: { orderIndex: 'ASC' } });

    await service.findAllSentences('Giao tiếp & Xã giao');
    expect(sentenceRepo.find).toHaveBeenLastCalledWith({
      where: { category: 'Giao tiếp & Xã giao' },
      order: { orderIndex: 'ASC' },
    });
  });

  it('TC-SENT-02: findSentenceBySlug tìm theo slug hoặc id và ném NotFoundException khi không tồn tại', async () => {
    sentenceRepo.findOne.mockResolvedValueOnce({ id: 's-1', slug: 'em-cam-on-anh' });
    const found = await service.findSentenceBySlug('em-cam-on-anh');
    expect(found.slug).toBe('em-cam-on-anh');

    sentenceRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.findSentenceBySlug('khong-co')).rejects.toThrow(NotFoundException);
  });
});
