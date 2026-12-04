import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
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

describe('Signlingo Backend Core — End-to-End HTTP Integration Suite', () => {
  let app: INestApplication;
  let userRepo: Repository<User>;
  let topicRepo: Repository<Topic>;
  let sentenceRepo: Repository<Sentence>;

  let adminToken = '';
  let learnerToken = '';
  let secondLearnerToken = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = 'signlingo-e2e-test-secret';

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

    // Seed 1 tài khoản ADMIN, 1 Topic chuẩn và 1 Sentence mẫu trong SQLite in-memory
    const adminHash = await bcrypt.hash('admin123', 6);
    await userRepo.save(
      userRepo.create({
        email: 'admin@signlingo.com',
        passwordHash: adminHash,
        fullName: 'Quản trị viên Hệ thống',
        role: UserRole.ADMIN,
        xp: 1000,
        streak: 10,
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
        slug: 'em-cam-on-anh',
        title: 'Em cảm ơn anh',
        meaning: 'Lời cảm ơn lịch sự',
        structure: 'SOV',
        category: 'Giao tiếp & Xã giao',
        difficulty: 'Dễ',
        orderIndex: 1,
        words: [
          {
            id: 1,
            name: 'Em',
            slug: 'em',
            role: 'Chủ ngữ',
            video: '/vsl400_videos/em_front.mp4',
            hint: 'Chỉ vào ngực',
          },
        ],
      }),
    );
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  describe('1. Xác thực (Auth) & Validate DTO', () => {
    it('TC-E2E-01: Chặn đăng ký với email sai định dạng hoặc mật khẩu < 6 ký tự (HTTP 400)', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: 'not-an-email', password: '123', fullName: '' })
        .expect(400);
    });

    it('TC-E2E-02: Đăng ký học viên mới thành công (HTTP 201), trả JWT và lưu đúng fullName', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: 'hocvien1@signlingo.com',
          password: 'password123',
          fullName: 'Lê Thanh Tâm',
          learningLevel: 'beginner',
        })
        .expect(201);

      expect(res.body.accessToken).toBeDefined();
      expect(res.body.user.fullName).toBe('Lê Thanh Tâm');
      expect(res.body.user.role).toBe(UserRole.LEARNER);
      expect(res.body.user.passwordHash).toBeUndefined();
      learnerToken = res.body.accessToken;

      // Đăng ký thêm học viên 2 phục vụ test bình chọn cộng đồng
      const res2 = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: 'hocvien2@signlingo.com',
          password: 'password123',
          fullName: 'Phạm Quốc Bảo',
        })
        .expect(201);
      secondLearnerToken = res2.body.accessToken;
    });

    it('TC-E2E-03: Chặn đăng ký trùng email (HTTP 409) và đăng nhập thành công cho Admin', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: 'hocvien1@signlingo.com',
          password: 'password123',
          fullName: 'Bản Sao',
        })
        .expect(409);

      const loginAdmin = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'admin@signlingo.com', password: 'admin123' })
        .expect(201);

      expect(loginAdmin.body.user.role).toBe(UserRole.ADMIN);
      adminToken = loginAdmin.body.accessToken;
    });

    it('TC-E2E-04: GET /api/auth/me chặn truy cập không có token (HTTP 401) và trả đúng thông tin khi có Bearer token', async () => {
      await request(app.getHttpServer()).get('/api/auth/me').expect(401);

      const meRes = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);

      expect(meRes.body.email).toBe('hocvien1@signlingo.com');
      expect(meRes.body.fullName).toBe('Lê Thanh Tâm');
    });
  });

  describe('2. Phân quyền RBAC & Quản lý Hồ sơ (Users)', () => {
    it('TC-E2E-05: Học viên (LEARNER) bị chặn GET /api/users bằng HTTP 403, trong khi ADMIN được phép (HTTP 200)', async () => {
      await request(app.getHttpServer())
        .get('/api/users')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(403);

      const adminRes = await request(app.getHttpServer())
        .get('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(adminRes.body.length).toBeGreaterThanOrEqual(3);
    });

    it('TC-E2E-06: Cập nhật hồ sơ học viên và nạp lại tim (PATCH /api/users/profile & refill-hearts)', async () => {
      const patchRes = await request(app.getHttpServer())
        .patch('/api/users/profile')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({ learningLevel: 'elementary', dailyGoalMinutes: 25 })
        .expect(200);

      expect(patchRes.body.learningLevel).toBe('elementary');
      expect(patchRes.body.dailyGoalMinutes).toBe(25);

      const heartsRes = await request(app.getHttpServer())
        .patch('/api/users/refill-hearts')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(heartsRes.body.hearts).toBe(5);
    });
  });

  describe('3. Từ điển, Chuyên đề & Kho Câu Giao tiếp (Dictionary & Sentences)', () => {
    let createdWordId = '';

    it('TC-E2E-07: LEARNER không được thêm từ mới (HTTP 403); ADMIN thêm từ mới tự động sinh luôn Lesson trong Topic', async () => {
      await request(app.getHttpServer())
        .post('/api/words')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          name: 'Cảm ơn',
          slug: 'cam_on',
          category: 'Chào hỏi & Giao tiếp',
          videoUrl: '/vsl400_videos/cam_on_front.mp4',
        })
        .expect(403);

      const createRes = await request(app.getHttpServer())
        .post('/api/words')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Cảm ơn',
          slug: 'cam_on',
          category: 'Chào hỏi & Giao tiếp',
          meaning: 'Lời tri ân lịch sự',
          videoUrl: '/vsl400_videos/cam_on_front.mp4',
        })
        .expect(201);

      createdWordId = createRes.body.id;
      expect(createRes.body.slug).toBe('cam_on');

      // Tra cứu từ theo từ khóa, theo slug và kiểm tra Topic đã có bài học
      const searchRes = await request(app.getHttpServer())
        .get('/api/words?search=cảm')
        .expect(200);
      expect(searchRes.body).toHaveLength(1);

      await request(app.getHttpServer()).get('/api/words/cam-on').expect(200);
      await request(app.getHttpServer()).get('/api/words/tu-ao').expect(404);

      const topicsRes = await request(app.getHttpServer()).get('/api/topics').expect(200);
      expect(topicsRes.body[0].lessons.some((l: any) => l.slug === 'cam_on')).toBe(true);
    });

    it('TC-E2E-08: Truy vấn danh sách câu và chi tiết câu giao tiếp VSL', async () => {
      const listRes = await request(app.getHttpServer()).get('/api/sentences').expect(200);
      expect(listRes.body).toHaveLength(1);

      const detailRes = await request(app.getHttpServer())
        .get('/api/sentences/em-cam-on-anh')
        .expect(200);
      expect(detailRes.body.title).toBe('Em cảm ơn anh');

      // Admin xóa thử một từ tạm để kiểm thử DELETE /api/words/:id
      const tempWord = await request(app.getHttpServer())
        .post('/api/words')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Từ Tạm',
          slug: 'tu_tam',
          videoUrl: '/vsl400_videos/tu_tam_front.mp4',
        })
        .expect(201);

      await request(app.getHttpServer())
        .delete(`/api/words/${tempWord.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(createdWordId).toBeTruthy();
    });
  });

  describe('4. Tiến trình học tập, Gamification & Ôn tập SRS 6 Mức (Progress & Adaptive)', () => {
    it('TC-E2E-09: Ghi nhận luyện tập Camera, hoàn thành bài học, cộng XP, Leaderboard & Validate điểm (0..100)', async () => {
      // Điểm > 100 phải bị ValidationPipe chặn (HTTP 400)
      await request(app.getHttpServer())
        .post('/api/progress/practice-log')
        .send({ wordSlug: 'cam_on', wordName: 'Cảm ơn', score: 150, isPassed: true })
        .expect(400);

      // Ghi log hợp lệ cho học viên đã đăng nhập -> +100 XP & đẩy vào SRS
      const logRes = await request(app.getHttpServer())
        .post('/api/progress/practice-log')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          wordSlug: 'cam_on',
          wordName: 'Cảm ơn',
          score: 91,
          isPassed: true,
          badJoints: [],
          mode: 'camera',
        })
        .expect(201);
      expect(logRes.body.xpGained).toBe(100);

      // Hoàn thành bài học lần đầu -> +150 XP
      const compRes = await request(app.getHttpServer())
        .post('/api/progress/complete-lesson')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({ lessonId: 'cam_on', score: 95 })
        .expect(201);
      expect(compRes.body.bonusXp).toBe(150);
      expect(compRes.body.totalXp).toBe(250);

      const historyRes = await request(app.getHttpServer())
        .get('/api/progress/my-history')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(historyRes.body).toHaveLength(1);

      const myLessonsRes = await request(app.getHttpServer())
        .get('/api/progress/my-lessons')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(myLessonsRes.body).toHaveLength(1);

      const lbRes = await request(app.getHttpServer())
        .get('/api/progress/leaderboard')
        .expect(200);
      expect(lbRes.body[0].rank).toBe(1);
    });

    it('TC-E2E-10: Đồng bộ từ đã lưu vào SRS, nâng cấp mức nhớ và lấy khuyến nghị thích ứng', async () => {
      await request(app.getHttpServer())
        .post('/api/adaptive/sync-words')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          words: [
            {
              wordSlug: 'xin_loi',
              wordName: 'Xin lỗi',
              savedAt: new Date(Date.now() - 13 * 3600 * 1000).toISOString(), // Đã quá 12h -> đến hạn ôn
            },
          ],
        })
        .expect(201);

      const queueRes = await request(app.getHttpServer())
        .get('/api/adaptive/review-queue')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(queueRes.body.some((i: any) => i.wordSlug === 'xin_loi')).toBe(true);

      const revRes = await request(app.getHttpServer())
        .post('/api/adaptive/review-result')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          wordSlug: 'xin_loi',
          wordName: 'Xin lỗi',
          choice: 'remembered',
          score: 90,
        })
        .expect(201);
      expect(revRes.body.item.memoryLevel).toBe(1);

      const overviewRes = await request(app.getHttpServer())
        .get('/api/adaptive/memory-overview')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(overviewRes.body.totalWords).toBeGreaterThanOrEqual(2);

      const recRes = await request(app.getHttpServer())
        .get('/api/adaptive/recommendations')
        .set('Authorization', `Bearer ${learnerToken}`)
        .expect(200);
      expect(recRes.body.learningLevel).toBe('elementary');
    });
  });

  describe('5. Đóng góp từ vựng & Bình chọn Cộng đồng (Contributions & Community)', () => {
    it('TC-E2E-11: Học viên gửi đóng góp từ mới -> Admin kiểm duyệt -> Tự động xuất hiện trong Từ điển chính thức', async () => {
      const postCb = await request(app.getHttpServer())
        .post('/api/contributions')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          word: 'Bánh Chưng',
          topic: 'greeting',
          topicLabel: 'Chào hỏi & Giao tiếp',
          description: 'Ký hiệu bánh chưng ngày Tết',
          videoFront: { videoUrl: '/uploads/banh_chung.mp4' }, // Kiểm tra cả Transform object -> string
        })
        .expect(201);

      const cbId = postCb.body.id;
      expect(postCb.body.videoFront).toBe('/uploads/banh_chung.mp4');

      // Học viên không thể tự approve đóng góp (HTTP 403)
      await request(app.getHttpServer())
        .patch(`/api/contributions/${cbId}/approve`)
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({ feedback: 'Tự duyệt' })
        .expect(403);

      // Admin duyệt thành công -> từ xuất hiện ở GET /api/words/banh_chung
      await request(app.getHttpServer())
        .patch(`/api/contributions/${cbId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ feedback: 'Chuẩn VSL!' })
        .expect(200);

      const dictCheck = await request(app.getHttpServer())
        .get('/api/words/banh_chung')
        .expect(200);
      expect(dictCheck.body.name).toBe('Bánh Chưng');
    });

    it('TC-E2E-12: Đăng từ lên Cộng đồng -> Bình chọn đạt >= 80% -> Vào danh sách đủ điều kiện của Admin -> Duyệt chính thức', async () => {
      const commPost = await request(app.getHttpServer())
        .post('/api/community')
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({
          word: 'Cà Phê Muối',
          topic: 'greeting',
          topicLabel: 'Chào hỏi & Giao tiếp',
          dialect: 'Miền Trung',
        })
        .expect(201);

      const cwId = commPost.body.id;

      // Validate voteType sai bị chặn HTTP 400
      await request(app.getHttpServer())
        .post(`/api/community/${cwId}/vote`)
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({ voteType: 'INVALID' })
        .expect(400);

      // 2 học viên bình chọn UP -> supportRate = 100% (>= 80%)
      await request(app.getHttpServer())
        .post(`/api/community/${cwId}/vote`)
        .set('Authorization', `Bearer ${learnerToken}`)
        .send({ voteType: 'UP' })
        .expect(201);

      const vote2 = await request(app.getHttpServer())
        .post(`/api/community/${cwId}/vote`)
        .set('Authorization', `Bearer ${secondLearnerToken}`)
        .send({ voteType: 'UP' })
        .expect(201);
      expect(vote2.body.supportRate).toBe(100);

      // Xuất hiện trong danh sách đủ điều kiện duyệt của Admin
      const eligible = await request(app.getHttpServer())
        .get('/api/community/admin/eligible')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(eligible.body.some((w: any) => w.id === cwId)).toBe(true);

      // Admin phê duyệt đưa vào từ điển chính thức
      const approveRes = await request(app.getHttpServer())
        .patch(`/api/community/${cwId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ feedback: 'Được cộng đồng ủng hộ 100%!' })
        .expect(200);
      expect(approveRes.body.success).toBe(true);
      expect(approveRes.body.officialWord.name).toBe('Cà Phê Muối');
    });
  });
});
