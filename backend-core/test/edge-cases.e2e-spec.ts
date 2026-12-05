import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as request from 'supertest';
import * as bcrypt from 'bcrypt';

import { allEntities } from '../src/config/typeorm.config';
import { AuthModule } from '../src/modules/auth/auth.module';
import { UsersModule } from '../src/modules/users/users.module';
import { DictionaryModule } from '../src/modules/dictionary/dictionary.module';
import { SentencesModule } from '../src/modules/sentences/sentences.module';
import { ProgressModule } from '../src/modules/progress/progress.module';
import { AdaptiveModule } from '../src/modules/adaptive/adaptive.module';
import { ContributionsModule } from '../src/modules/contributions/contributions.module';
import { CommunityModule } from '../src/modules/community/community.module';
import { User, UserRole } from '../src/modules/users/entities/user.entity';
import { Topic } from '../src/modules/dictionary/entities/topic.entity';
import { Sentence } from '../src/modules/sentences/entities/sentence.entity';

describe('Signlingo Backend Core — Security, RBAC Matrix & Boundary E2E Suite', () => {
  let app: INestApplication;
  let userRepo: Repository<User>;
  let topicRepo: Repository<Topic>;
  let sentenceRepo: Repository<Sentence>;

  let adminToken = '';
  const learnerTokens: string[] = [];

  beforeAll(async () => {
    process.env.JWT_SECRET = 'signlingo-e2e-edge-secret';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          entities: allEntities,
          synchronize: true,
          logging: false,
        }),
        AuthModule,
        UsersModule,
        DictionaryModule,
        SentencesModule,
        ProgressModule,
        AdaptiveModule,
        ContributionsModule,
        CommunityModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );
    await app.init();

    userRepo = moduleFixture.get<Repository<User>>(getRepositoryToken(User));
    topicRepo = moduleFixture.get<Repository<Topic>>(getRepositoryToken(Topic));
    sentenceRepo = moduleFixture.get<Repository<Sentence>>(getRepositoryToken(Sentence));

    // Seed ADMIN + Topic + Sentence
    const adminHash = await bcrypt.hash('admin123', 6);
    await userRepo.save(
      userRepo.create({
        email: 'admin-edge@signlingo.com',
        passwordHash: adminHash,
        fullName: 'Quản trị viên Edge',
        role: UserRole.ADMIN,
        xp: 500,
        streak: 5,
      }),
    );

    await topicRepo.save(
      topicRepo.create({
        title: 'Chào hỏi & Giao tiếp',
        slug: 'greeting',
        subtitle: 'Căn bản (Level 1)',
        description: 'Chuyên đề giao tiếp căn bản',
        orderIndex: 1,
      }),
    );

    await sentenceRepo.save(
      sentenceRepo.create({
        slug: 'toi-yeu-ngon-ngu-ky-hieu',
        title: 'Tôi yêu ngôn ngữ ký hiệu',
        meaning: 'Bày tỏ niềm yêu thích VSL',
        structure: 'SVO',
        category: 'Giao tiếp & Xã giao',
        difficulty: 'Dễ',
        orderIndex: 1,
        words: [
          {
            id: 1,
            name: 'Tôi',
            slug: 'toi',
            role: 'Chủ ngữ',
            video: '/vsl400_videos/toi_front.mp4',
            hint: 'Chỉ tay vào ngực',
          },
        ],
      }),
    );

    // Đăng nhập ADMIN
    const adminLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'admin-edge@signlingo.com', password: 'admin123' })
      .expect(201);
    adminToken = adminLogin.body.accessToken;

    // Tạo 5 học viên để kiểm thử ngưỡng bình chọn cộng đồng 75% vs 80% và cô lập dữ liệu
    for (let i = 1; i <= 5; i++) {
      const reg = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: `edge-learner-${i}@signlingo.com`,
          password: 'password123',
          fullName: `Học viên Biên ${i}`,
        })
        .expect(201);
      learnerTokens.push(reg.body.accessToken);
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('TC-E2E-13: Chặn JWT giả mạo/sai chữ ký (401) & chống SQL Injection qua tham số search trên /words, /community, /contributions', async () => {
    const fakeTokens = [
      'Bearer invalid.jwt.token',
      'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NSIsInJvbGUiOiJBRE1JTiJ9.wrongsig',
    ];
    for (const authHeader of fakeTokens) {
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', authHeader)
        .expect(401);
    }

    const sqliPayload = encodeURIComponent("' OR '1'='1' -- ; DROP TABLE users;");

    const wordsRes = await request(app.getHttpServer())
      .get(`/api/words?search=${sqliPayload}`)
      .expect(200);
    expect(Array.isArray(wordsRes.body)).toBe(true);
    expect(wordsRes.body).toHaveLength(0);

    const communityRes = await request(app.getHttpServer())
      .get(`/api/community?search=${sqliPayload}`)
      .expect(200);
    expect(Array.isArray(communityRes.body)).toBe(true);
    expect(communityRes.body).toHaveLength(0);

    const contribRes = await request(app.getHttpServer())
      .get(`/api/contributions?search=${sqliPayload}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(Array.isArray(contribRes.body)).toBe(true);
    expect(contribRes.body).toHaveLength(0);

    // Đảm bảo bảng users vẫn nguyên vẹn sau chuỗi SQLi
    const usersRes = await request(app.getHttpServer())
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(usersRes.body.length).toBeGreaterThanOrEqual(6);
  });

  it('TC-E2E-14: Kiểm thử biên Dictionary & Sentences (trùng slug 409, thiếu videoUrl 400, xóa từ không tồn tại 404, câu không tồn tại 404)', async () => {
    // Thiếu trường bắt buộc videoUrl -> 400 Bad Request
    await request(app.getHttpServer())
      .post('/api/words')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Thiếu video',
        slug: 'thieu_video',
        category: 'Chào hỏi & Giao tiếp',
      })
      .expect(400);

    // Tạo từ hợp lệ lần 1 -> 201
    await request(app.getHttpServer())
      .post('/api/words')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Tạm biệt',
        slug: 'tam_biet',
        category: 'Chào hỏi & Giao tiếp',
        videoUrl: '/vsl400_videos/tam_biet_front.mp4',
      })
      .expect(201);

    // Tạo trùng slug -> 409 Conflict
    await request(app.getHttpServer())
      .post('/api/words')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Tạm biệt bản sao',
        slug: 'tam_biet',
        category: 'Chào hỏi & Giao tiếp',
        videoUrl: '/vsl400_videos/tam_biet_front.mp4',
      })
      .expect(409);

    // Xóa từ ID không tồn tại -> 404 Not Found
    await request(app.getHttpServer())
      .delete('/api/words/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    // Lọc câu theo chủ đề không tồn tại -> 200 mảng rỗng
    const emptySentences = await request(app.getHttpServer())
      .get(`/api/sentences?category=${encodeURIComponent('Chủ đề không tồn tại XYZ')}`)
      .expect(200);
    expect(emptySentences.body).toEqual([]);

    // Tra cứu chi tiết câu theo slug không tồn tại -> 404
    await request(app.getHttpServer())
      .get('/api/sentences/slug-khong-ton-tai-999')
      .expect(404);
  });

  it('TC-E2E-15: Ma trận phân quyền RBAC đầy đủ — LEARNER bị chặn 403 trên mọi API đặc quyền ADMIN & PATCH profile rỗng an toàn', async () => {
    const learnerToken = learnerTokens[0];
    const fakeId = '00000000-0000-0000-0000-000000000001';

    await request(app.getHttpServer())
      .delete(`/api/words/${fakeId}`)
      .set('Authorization', `Bearer ${learnerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/contributions')
      .set('Authorization', `Bearer ${learnerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/contributions/${fakeId}/reject`)
      .set('Authorization', `Bearer ${learnerToken}`)
      .send({ adminNote: 'Hack reject' })
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/contributions/${fakeId}`)
      .set('Authorization', `Bearer ${learnerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/community/${fakeId}/reject`)
      .set('Authorization', `Bearer ${learnerToken}`)
      .send({ feedback: 'Hack reject' })
      .expect(403);

    // Cập nhật hồ sơ với payload rỗng {} không làm mất thông tin cũ
    const emptyPatch = await request(app.getHttpServer())
      .patch('/api/users/profile')
      .set('Authorization', `Bearer ${learnerToken}`)
      .send({})
      .expect(200);
    expect(emptyPatch.body.fullName).toBe('Học viên Biên 1');
  });

  it('TC-E2E-16: Kiểm thử chính xác ranh giới tỉ lệ ủng hộ Cộng đồng 75% (< 80% ẩn) -> 80% (hiện ở /admin/eligible) -> hủy phiếu tụt 75% (ẩn lại)', async () => {
    // Tạo từ cộng đồng với videoFront ở dạng object để test cả DTO @Transform
    const created = await request(app.getHttpServer())
      .post('/api/community')
      .set('Authorization', `Bearer ${learnerTokens[0]}`)
      .send({
        word: 'Kỹ sư phần mềm',
        topic: 'work',
        topicLabel: 'Nghề nghiệp',
        videoFront: { videoUrl: '/uploads/ky_su_front.mp4' },
      })
      .expect(201);

    const wordId = created.body.id;
    expect(created.body.videoFront).toBe('/uploads/ky_su_front.mp4');

    // 3 UP + 1 DOWN = 75.0% -> KHÔNG đủ ngưỡng >= 80%
    await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[0]}`)
      .send({ voteType: 'UP' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[1]}`)
      .send({ voteType: 'UP' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[2]}`)
      .send({ voteType: 'UP' })
      .expect(201);
    const vote75 = await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[3]}`)
      .send({ voteType: 'DOWN' })
      .expect(201);

    expect(vote75.body.supportRate).toBe(75);

    const eligibleAt75 = await request(app.getHttpServer())
      .get('/api/community/admin/eligible')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(eligibleAt75.body.some((w: any) => w.id === wordId)).toBe(false);

    // Học viên 5 bầu UP -> 4 UP + 1 DOWN = 80.0% -> ĐẠT ngưỡng >= 80%
    const vote80 = await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[4]}`)
      .send({ voteType: 'UP' })
      .expect(201);
    expect(vote80.body.supportRate).toBe(80);

    const eligibleAt80 = await request(app.getHttpServer())
      .get('/api/community/admin/eligible')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(eligibleAt80.body.some((w: any) => w.id === wordId)).toBe(true);

    // Học viên 5 bấm lại UP để hủy phiếu (toggle off) -> tụt lại 75.0% -> biến mất khỏi /admin/eligible
    const voteDrop = await request(app.getHttpServer())
      .post(`/api/community/${wordId}/vote`)
      .set('Authorization', `Bearer ${learnerTokens[4]}`)
      .send({ voteType: 'UP' })
      .expect(201);
    expect(voteDrop.body.supportRate).toBe(75);
    expect(voteDrop.body.userVote).toBeNull();

    const eligibleAfterDrop = await request(app.getHttpServer())
      .get('/api/community/admin/eligible')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(eligibleAfterDrop.body.some((w: any) => w.id === wordId)).toBe(false);
  });

  it('TC-E2E-17: Chu kỳ đầy đủ 6 mức Adaptive SRS (Level 0 -> 5 Thành thạo -> Reset về 0 khi chọn review_again & chặn choice sai 400)', async () => {
    const token = learnerTokens[1];

    // Chặn choice không nằm trong ['remembered', 'review_again'] -> HTTP 400
    await request(app.getHttpServer())
      .post('/api/adaptive/review-result')
      .set('Authorization', `Bearer ${token}`)
      .send({
        wordSlug: 'xin_loi',
        wordName: 'Xin lỗi',
        choice: 'invalid_choice',
      })
      .expect(400);

    // Đồng bộ 1 từ mới vào SRS (khởi đầu Level 0)
    await request(app.getHttpServer())
      .post('/api/adaptive/sync-words')
      .set('Authorization', `Bearer ${token}`)
      .send({
        words: [{ wordSlug: 'xin_loi', wordName: 'Xin lỗi' }],
      })
      .expect(201);

    // Đẩy liên tiếp 5 lần 'remembered' để đạt mức tối đa Level 5 (isMastered = true)
    let lastRes: any = null;
    for (let step = 1; step <= 5; step++) {
      lastRes = await request(app.getHttpServer())
        .post('/api/adaptive/review-result')
        .set('Authorization', `Bearer ${token}`)
        .send({
          wordSlug: 'xin_loi',
          wordName: 'Xin lỗi',
          choice: 'remembered',
          score: 94,
        })
        .expect(201);
      expect(lastRes.body.item.memoryLevel).toBe(step);
    }
    expect(lastRes.body.item.isMastered).toBe(true);

    // Chọn 'review_again' khi quên -> reset memoryLevel về 0, tăng lapseCount
    const resetRes = await request(app.getHttpServer())
      .post('/api/adaptive/review-result')
      .set('Authorization', `Bearer ${token}`)
      .send({
        wordSlug: 'xin_loi',
        wordName: 'Xin lỗi',
        choice: 'review_again',
        score: 72,
      })
      .expect(201);

    expect(resetRes.body.item.memoryLevel).toBe(0);
    expect(resetRes.body.item.isMastered).toBe(false);
    expect(resetRes.body.item.lapseCount).toBeGreaterThanOrEqual(1);
  });

  it('TC-E2E-18: Vòng đời đầy đủ Contributions (tạo -> cô lập findMy giữa 2 học viên -> sửa -> Admin từ chối -> Admin xóa -> 404)', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/contributions')
      .set('Authorization', `Bearer ${learnerTokens[0]}`)
      .send({
        word: 'Bánh cuốn',
        topic: 'food',
        topicLabel: 'Ẩm thực',
        description: 'Mô tả ban đầu',
      })
      .expect(201);
    const contribId = createRes.body.id;

    // Học viên 1 thấy bản đóng góp của mình; Học viên 2 KHÔNG thấy trong /my
    const my1 = await request(app.getHttpServer())
      .get('/api/contributions/my')
      .set('Authorization', `Bearer ${learnerTokens[0]}`)
      .expect(200);
    expect(my1.body.some((c: any) => c.id === contribId)).toBe(true);

    const my2 = await request(app.getHttpServer())
      .get('/api/contributions/my')
      .set('Authorization', `Bearer ${learnerTokens[1]}`)
      .expect(200);
    expect(my2.body.some((c: any) => c.id === contribId)).toBe(false);

    // Cập nhật mô tả đóng góp
    const updated = await request(app.getHttpServer())
      .patch(`/api/contributions/${contribId}`)
      .set('Authorization', `Bearer ${learnerTokens[0]}`)
      .send({ description: 'Mô tả đã chỉnh sửa chi tiết' })
      .expect(200);
    expect(updated.body.description).toBe('Mô tả đã chỉnh sửa chi tiết');

    // Admin từ chối đóng góp
    const rejected = await request(app.getHttpServer())
      .patch(`/api/contributions/${contribId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ adminNote: 'Video chưa rõ khung hình vai' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');

    // Admin xóa bản đóng góp -> gọi lại GET /:id trả 404
    await request(app.getHttpServer())
      .delete(`/api/contributions/${contribId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/contributions/${contribId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('TC-E2E-19: Progress chế độ Khách vãng lai (Guest xpGained=0) & Học viên hoàn thành lặp lại bài học bảo toàn điểm cao nhất (95 > 70)', async () => {
    // Khách không đăng nhập gọi practice-log -> vẫn 201 nhưng xpGained = 0
    const guestLog = await request(app.getHttpServer())
      .post('/api/progress/practice-log')
      .send({
        wordSlug: 'tam_biet',
        wordName: 'Tạm biệt',
        score: 88,
        isPassed: true,
        mode: 'camera',
      })
      .expect(201);
    expect(guestLog.body.xpGained).toBe(0);

    // Học viên hoàn thành bài học lần 1 đạt 95 điểm, lần 2 đạt 70 điểm -> phải giữ kỷ lục 95 điểm & attempts = 2
    const token = learnerTokens[2];
    const first = await request(app.getHttpServer())
      .post('/api/progress/complete-lesson')
      .set('Authorization', `Bearer ${token}`)
      .send({ lessonId: 'tam_biet', score: 95 })
      .expect(201);
    expect(first.body.progress.score).toBe(95);

    const second = await request(app.getHttpServer())
      .post('/api/progress/complete-lesson')
      .set('Authorization', `Bearer ${token}`)
      .send({ lessonId: 'tam_biet', score: 70 })
      .expect(201);
    expect(second.body.progress.score).toBe(95);
    expect(second.body.progress.attempts).toBe(2);
  });

  it('TC-E2E-20: Chống leo thang đặc quyền Mass Assignment (gửi role: ADMIN khi đăng ký bị tước bỏ) & sai mật khẩu / email lạ trả 401', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: 'attacker@signlingo.com',
        password: 'password123',
        fullName: 'Người thử leo quyền',
        role: 'ADMIN',
        xp: 999999,
      })
      .expect(201);

    // ValidationPipe(whitelist: true) phải tước bỏ role & xp -> vẫn là LEARNER với xp = 0
    expect(res.body.user.role).toBe(UserRole.LEARNER);
    expect(res.body.user.xp).toBe(0);

    // Đăng nhập sai mật khẩu -> 401
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'attacker@signlingo.com', password: 'wrong-password' })
      .expect(401);

    // Đăng nhập email chưa tồn tại -> 401
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'khong-ton-tai@signlingo.com', password: 'password123' })
      .expect(401);
  });
});
