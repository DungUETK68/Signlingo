# 🧪 Tài Liệu Đặc Tả & Hệ Thống Kiểm Thử Toàn Diện — Signlingo (`TESTING.md`)

Tài liệu này mô tả chi tiết kiến trúc kiểm thử tự động và danh mục **92 Test Cases (16 Test Suites)** bao phủ toàn bộ các chức năng cốt lõi, luồng tích hợp đầu–cuối (End-to-End), thuật toán chấm điểm cử chỉ AI, cơ chế bảo mật phân quyền (RBAC), tương thích đa nền tảng (Web & Android Native) và giao diện người dùng của hệ thống **Signlingo**.

---

## 1. Tổng Quan Kiến Trúc Bộ Kiểm Thử

Hệ thống kiểm thử của Signlingo được tổ chức thành **4 lớp độc lập** tương ứng với kiến trúc Monorepo Microservices của dự án:

| Phân hệ | Công cụ / Framework | Số Suite | Số Test Case | Phạm vi bao phủ |
| :--- | :--- | :---: | :---: | :--- |
| **1. Backend Core — Unit Tests** (`backend-core/src/**/*.spec.ts`) | Jest + `@nestjs/testing` | 8 | **40** | Xác thực JWT, Bcrypt, Phân quyền RBAC, Hồ sơ & Tim/XP/Streak, Từ điển & Chuyên đề, Câu giao tiếp, Tiến trình học, Ôn tập ngắt quãng 6 mức (SRS), Đóng góp từ vựng, Bình chọn Cộng đồng (≥ 80%) |
| **2. Backend Core — E2E HTTP Integration** (`backend-core/test/app.e2e-spec.ts`) | Jest + Supertest + SQLite `:memory:` | 1 | **12** | Kiểm thử tích hợp HTTP thực tế qua `ValidationPipe`, `JwtAuthGuard`, `RolesGuard`, ORM Entity Relations và luồng đồng bộ tự động Cộng đồng/Đóng góp → Từ điển chính thức |
| **3. Backend AI — Scoring & Media Service** (`backend-ai/tests/test_ai_service.py`) | Pytest + FastAPI `TestClient` + NumPy | 1 | **9** | Chuẩn hóa không gian cơ thể (2 vai / fallback mũi / tâm), tính độ duỗi ngón tay, phát hiện vùng chuyển động, chấm điểm khớp chuẩn / tay trái đối xứng gương / lỗi gập ngón – sai vị trí – ngược hướng / ký hiệu 2 tay / chuỗi ngắn `< 5 frames`, upload video & CRUD từ tùy chỉnh |
| **4. Frontend — Stores, Services, RBAC & UI** (`frontend/src/__tests__/*.test.{js,jsx}`) | Vitest + JSDOM + React Testing Library | 6 | **31** | Dữ liệu VSL400 / 100 câu / 8 quy tắc ngữ pháp, API Client & fallback mất mạng, phân giải URL Android Native, trích xuất 75 mốc MediaPipe, vòng đời SRS 6 mức, động cơ Lộ trình thích ứng, Chu trình học 5 giai đoạn, bảo mật ẩn tab Admin & chống auto-fill, kiểm thử 12+ màn hình React |
| **TỔNG CỘNG** | — | **16** | **92** | **Bao phủ 100% nhóm chức năng hiện có của Signlingo** |

---

## 2. Hướng Dẫn Chạy Bộ Kiểm Thử

### Chạy riêng từng phân hệ

```powershell
# 1. Backend Core — Unit Tests (40 test cases)
npm --prefix backend-core test

# 2. Backend Core — End-to-End HTTP Integration Tests (12 test cases)
npm --prefix backend-core run test:e2e

# 3. Backend Core — Xuất báo cáo độ bao phủ mã nguồn (Coverage)
npm --prefix backend-core run test:cov

# 4. Backend AI — Kiểm thử thuật toán chấm điểm & API Python (9 test cases)
.\backend-ai\venv\Scripts\python.exe -m pytest backend-ai/tests/test_ai_service.py -v

# 5. Frontend — Kiểm thử Stores, Services, Bảo mật RBAC & Giao diện React (31 test cases)
npm --prefix frontend test
```

### Chạy kiểm tra tổng thể toàn dự án (All Tests + Sanity Build)

```powershell
npm --prefix frontend test; npm --prefix backend-core test; npm --prefix backend-core run test:e2e; .\backend-ai\venv\Scripts\python.exe -m pytest backend-ai/tests/test_ai_service.py -v; npm --prefix backend-core run build; npm --prefix frontend run build
```

---

## 3. Danh Mục Chi Tiết Các Chức Năng & Kịch Bản Kiểm Thử (Test Cases)

### Phần A — Backend Core: Unit Tests (40 Test Cases)

#### A1. Chức năng Xác thực, JWT & Phân quyền RBAC
- **File kiểm thử:** `backend-core/src/modules/auth/auth.service.spec.ts`
- **Module được kiểm thử:** `AuthService`, `RolesGuard`, `OptionalJwtAuthGuard`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-AUTH-01` | Đăng ký tài khoản học viên mới hợp lệ | Email có khoảng trắng & chữ hoa (`"  MinhAnh@SignLingo.VN  "`), mật khẩu hợp lệ, `fullName`, `learningLevel="elementary"` | Chuẩn hóa email chữ thường, băm mật khẩu bằng `bcrypt`, khởi tạo `role=LEARNER`, `xp=0`, `streak=1`, `hearts=5`, `gems=100`, trả `accessToken` và **ẩn hoàn toàn `passwordHash`** |
| `TC-AUTH-02` | Đăng ký thiếu/trống các trường tùy chọn | `fullName="   "`, không truyền `learningLevel` | Tự động gán mặc định `fullName="Học viên Signlingo"` và `learningLevel="beginner"` |
| `TC-AUTH-03` | Chặn đăng ký trùng lặp Email | Email đã tồn tại trong CSDL (kể cả khác hoa/thường) | Ném ngoại lệ `ConflictException` (`HTTP 409`) |
| `TC-AUTH-04` | Đăng nhập thành công trong cùng ngày | Email + mật khẩu đúng, `lastActiveDate === today` | Trả về JWT `accessToken`, giữ nguyên `streak`, không ghi đè DB dư thừa, ẩn `passwordHash` |
| `TC-AUTH-05` | Chặn đăng nhập sai thông tin | Email không tồn tại **hoặc** mật khẩu không khớp `bcrypt` | Ném ngoại lệ `UnauthorizedException` (`HTTP 401`) với thông báo tiếng Việt chuẩn |
| `TC-AUTH-06` | Tính toán chuỗi ngày học liên tục (`Streak`) khi đăng nhập | (1) `lastActiveDate` là hôm qua (`diffDays = 1`); (2) Nghỉ cách quãng 3 ngày (`diffDays > 1`) | (1) Tăng `streak + 1`; (2) Reset `streak = 1` và cập nhật `lastActiveDate = today` |
| `TC-AUTH-07` | Lấy thông tin tài khoản hiện tại (`getMe`) | `userId` hợp lệ vs `userId` đã bị xóa | Trả thông tin user đã lọc bỏ `passwordHash`; ném `NotFoundException` nếu không tìm thấy |
| `TC-AUTH-08` | Kiểm soát phân quyền `RolesGuard` & `OptionalJwtAuthGuard` | Route không gắn `@Roles`, route gắn `@Roles(ADMIN)` gọi bởi `ADMIN` vs `LEARNER` vs khách chưa đăng nhập | `ADMIN` được phép (`true`); `LEARNER` và khách bị chặn bằng `ForbiddenException`; `OptionalJwtAuthGuard` trả `null` an toàn cho khách |

---

#### A2. Chức năng Quản lý Hồ sơ Người dùng & Trái tim (Hearts / XP)
- **File kiểm thử:** `backend-core/src/modules/users/users.service.spec.ts`
- **Module được kiểm thử:** `UsersService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-USER-01` | Tra cứu người dùng theo ID (`findById`) | ID tồn tại vs ID không tồn tại | Trả đúng thực thể `User` hoặc ném `NotFoundException` |
| `TC-USER-02` | Cập nhật thông tin hồ sơ cá nhân (`updateProfile`) | Cập nhật `fullName`, `learningLevel`, `dailyGoalMinutes`, `priorityTopic` | Lưu đúng các trường thay đổi và ẩn `passwordHash` trong kết quả trả về |
| `TC-USER-03` | Cộng điểm kinh nghiệm (`addXp`) | User có `250 XP`, cộng thêm `100 XP` | Tổng điểm cập nhật chính xác thành `350 XP` |
| `TC-USER-04` | Trừ tim khi làm sai & chặn số tim âm (`consumeHeart`) | (1) Đang có `3` tim; (2) Đã cạn về `0` tim | (1) Giảm còn `2` tim; (2) Giữ nguyên `0` tim, tuyệt đối không bị âm |
| `TC-USER-05` | Hồi phục đầy tim (`refillHearts`) | User đang còn `1` tim | Phục hồi lại tối đa `5` trái tim |
| `TC-USER-06` | Quản trị viên lấy danh sách người dùng (`findAllUsers`) | Danh sách chứa cả `ADMIN` và `LEARNER` | Trả danh sách sắp xếp mới nhất trước và loại bỏ `passwordHash` ở mọi bản ghi |

---

#### A3. Chức năng Từ điển 400 từ, Chuyên đề (Topics) & Bài học (Lessons)
- **File kiểm thử:** `backend-core/src/modules/dictionary/dictionary.service.spec.ts`
- **Module được kiểm thử:** `DictionaryService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-DICT-01` | Tìm kiếm & lọc từ vựng (`findAllWords`) | Tìm theo `search` kèm `category="Tất cả"` vs `category="Ẩm thực"` | Áp dụng điều kiện `LIKE` không phân biệt hoa thường trên `name/slug/meaning`; bỏ lọc khi chọn `"Tất cả"` |
| `TC-DICT-02` | Xem chi tiết từ theo `slug` (`findWordBySlug`) | Truyền `cam-on` (dấu gạch ngang) vs `khong-ton-tai` | Tự chuẩn hóa sang `cam_on` để khớp DB; ném `NotFoundException` nếu không tồn tại |
| `TC-DICT-03` | Lấy danh sách chuyên đề kèm bài học (`findAllTopicsWithLessons`) | Truy vấn danh sách Topics | Nạp đầy đủ quan hệ `relations: ['lessons']` sắp xếp theo `orderIndex ASC` |
| `TC-DICT-04` | Admin thêm từ vựng mới (`createWord`) | Từ mới khớp chuyên đề có sẵn vs Từ bị trùng `slug` | Gắn cờ `isCustom=true`, tự động tạo `Lesson` tương ứng trong `Topic`; nếu trùng `slug` ném `ConflictException` |
| `TC-DICT-05` | Admin xóa từ vựng (`deleteWord`) | Xóa theo `id` hợp lệ vs `id` không tồn tại | Xóa từ trong bảng `words`, xóa đồng bộ bài học cùng `slug` trong bảng `lessons`; báo `NotFoundException` nếu không có |

---

#### A4. Chức năng Kho Câu Giao tiếp VSL
- **File kiểm thử:** `backend-core/src/modules/sentences/sentences.service.spec.ts`
- **Module được kiểm thử:** `SentencesService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-SENT-01` | Lấy danh sách câu giao tiếp (`findAllSentences`) | Không truyền nhóm / truyền `"Tất cả"` / truyền `"Giao tiếp & Xã giao"` | Trả danh sách câu sắp xếp theo `orderIndex ASC`, lọc chính xác khi có nhóm cụ thể |
| `TC-SENT-02` | Xem chi tiết câu (`findSentenceBySlug`) | Tìm theo `slug` hoặc `id` hợp lệ vs mã không tồn tại | Trả đúng câu giao tiếp kèm danh sách từ thành phần; ném `NotFoundException` nếu không có |

---

#### A5. Chức năng Tiến trình Học tập, Lịch sử Camera & Bảng xếp hạng (Progress & Gamification)
- **File kiểm thử:** `backend-core/src/modules/progress/progress.service.spec.ts`
- **Module được kiểm thử:** `ProgressService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-PROG-01` | Ghi nhận thực hành cho khách vãng lai (`userId = null`) | Gửi kết quả luyện camera khi chưa đăng nhập | Vẫn lưu `PracticeLog` thành công, `xpGained = 0`, không gây lỗi null reference |
| `TC-PROG-02` | Ghi nhận thực hành cho học viên đăng nhập (`logPractice`) | (1) Kết quả Đạt (`isPassed = true`); (2) Kết quả Chưa đạt (`isPassed = false`) trên từ đã có trong SRS | (1) Thưởng `+100 XP`, tăng `streak`, tự động thêm từ mới vào SRS mức 0 (hẹn ôn sau `12h`); (2) Thưởng `+30 XP` khích lệ và tăng `lapseCount + 1` |
| `TC-PROG-03` | Hoàn thành bài học lần đầu (`completeLesson`) | Bài học từ vựng chưa từng hoàn thành | Thưởng `+150 XP`, tạo `UserProgress(completed=true, attempts=1)`, đưa từ vào lịch nhắc ôn SRS |
| `TC-PROG-04` | Hoàn thành lại bài học cũ & bài Lý thuyết Ngữ pháp | Bài học đã hoàn thành trước đó với điểm `95`, làm lại đạt `80`; slug `ngu-phap-*` | Thưởng `+50 XP`, bảo toàn điểm cao nhất (`95`), tăng `attempts`, **không** đưa bài lý thuyết ngữ pháp vào SRS từ vựng |
| `TC-PROG-05` | Bảng xếp hạng học viên (`getLeaderboard`) | Danh sách 12 học viên có mức XP giảm dần | Xếp hạng đúng `rank 1..12` và phân giải đấu: hạng `1–3` = `Kim Cương`, `4–10` = `Vàng`, `11+` = `Bạc` |

---

#### A6. Chức năng Ôn tập Ngắt quãng 6 Mức độ Nhớ (Adaptive SRS) & Khuyến nghị Học tập
- **File kiểm thử:** `backend-core/src/modules/adaptive/adaptive.service.spec.ts`
- **Module được kiểm thử:** `AdaptiveService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-SRS-01` | Lấy hàng đợi từ đến hạn ôn (`getDueReviewItems`) | Gồm từ đã quá hạn 1h, từ còn hạn 24h và từ đã đạt mức 5 (`isMastered=true`) | Chỉ trả về đúng từ chưa thuộc dài hạn (`level < 5`) và có `nextReviewAt <= now`, kèm đường dẫn video chuẩn |
| `TC-SRS-02` | Thống kê tổng quan 6 mức độ nhớ (`getMemoryOverview`) | Tập từ ở các mức `0, 2, 3, 5` có `lapseCount` và trạng thái đến hạn khác nhau | Tính chính xác `totalWords`, mảng 6 phần tử `levelCounts`, `startedCount`, `strongCount (level >= 3)`, `hardCount (lapseCount > 0)` và `dueCount` |
| `TC-SRS-03` | Đồng bộ danh sách từ đã lưu (`syncSavedWords`) | Danh sách gồm từ mới, từ đã có sẵn trong SRS và chuỗi rỗng | Chỉ tạo mới bản ghi mức `0` (`intervalHours = 12`) cho từ chưa có; bỏ qua từ trùng và từ rỗng (idempotent) |
| `TC-SRS-04` | Nâng cấp tuần tự 6 mức độ nhớ khi chọn `"Đã nhớ"` (`choice='remembered'`) | Lặp lại 5 lần ôn tập thành công từ mức `0` lên mức `5` | Tăng đúng chu kỳ chờ: Mức `1 (24h)` → `2 (72h)` → `3 (168h)` → `4 (336h)` → `5 (isMastered=true, nextReviewAt=null)` và thưởng `+50 XP`/lần |
| `TC-SRS-05` | Đặt lại chu kỳ khi chọn `"Sẽ ôn lại"` (`choice='review_again'`) | Từ đang ở mức `3`, có `failedAttempts = 2`, bấm `"Sẽ ôn lại"` | Hạ về mức `0 ("Chưa Nhớ")`, đặt lại lịch hẹn sau `12h`, cộng dồn `lapseCount`, thưởng `+20 XP` khích lệ |
| `TC-SRS-06` | Phân tích từ yếu & khuyến nghị cá nhân (`getAdaptiveRecommendations`) | Lịch sử có từ điểm trung bình `< 75` hoặc từng trượt vs `userId` không tồn tại | Liệt kê chính xác danh sách `weakWords` kèm lời khuyên tiếng Việt; ném `NotFoundException` nếu user không hợp lệ |

---

#### A7. Chức năng Học viên Đóng góp Từ vựng & Kiểm duyệt Admin
- **File kiểm thử:** `backend-core/src/modules/contributions/contributions.service.spec.ts`
- **Module được kiểm thử:** `ContributionsService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-CONT-01` | Tạo bản đóng góp từ mới (`create`) | Từ tiếng Việt có dấu `"Đường Phố Đông Đúc"` | Chuyển đổi chuẩn xác thành `slug="duong_pho_dong_duc"`, gắn trạng thái `PENDING` và thông tin người đóng góp |
| `TC-CONT-02` | Tra cứu của tôi, lọc danh sách & cập nhật đóng góp | `findMy`, `findAll(status, search)`, `update` đổi tên từ, `findOne` mã sai | Lọc đúng theo trạng thái/từ khóa, tự sinh lại `slug` khi đổi tên từ, ném `NotFoundException` nếu mã không tồn tại |
| `TC-CONT-03` | Admin phê duyệt đóng góp (`approve`) | Duyệt từ `"Cà Phê Sữa"` thuộc chủ đề `"Ẩm thực"` | Đổi trạng thái sang `APPROVED`, lưu nhận xét Admin, **tự động tạo từ mới trong bảng `words` và bài học trong bảng `lessons`** |
| `TC-CONT-04` | Admin từ chối & xóa bản đóng góp (`reject` / `delete`) | Gửi lý do từ chối video ngược sáng; xóa bản ghi | Cập nhật trạng thái `REJECTED` kèm `adminFeedback`; xóa sạch bản ghi khi gọi `delete` |

---

#### A8. Chức năng Cộng đồng Đề xuất Từ mới & Bình chọn Dân chủ (≥ 80%)
- **File kiểm thử:** `backend-core/src/modules/community/community.service.spec.ts`
- **Module được kiểm thử:** `CommunityService`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-COMM-01` | Đăng từ mới lên Cộng đồng (`create`) | Tên rỗng `"   "` vs Tên hợp lệ `"Trà Sữa Trân Châu"` | Tên rỗng bị chặn bởi `BadRequestException`; tên hợp lệ sinh `slug="tra-sua-tran-chau"`, `status=VOTING`, `supportRate=0` |
| `TC-COMM-02` | Máy trạng thái bình chọn (`vote`: Thêm / Hủy Toggle / Đổi chiều) | (1) Vote `UP` mới; (2) Bấm lại `UP` lần 2; (3) Đổi từ `UP` sang `DOWN` | (1) Ghi nhận vote & tính đúng `supportRate (%)`; (2) Tự hủy vote (`userVote=null`); (3) Đổi sang `DOWN` và cập nhật lại tổng `upvotes/downvotes/supportRate` |
| `TC-COMM-03` | Lọc từ đủ điều kiện cho Admin duyệt (`getEligibleForAdmin`) | Truy vấn danh sách chờ duyệt | Chỉ lấy các từ đang `VOTING`, có `totalVotes >= 1` và **`supportRate >= 80%`** |
| `TC-COMM-04` | Admin duyệt / từ chối / xóa từ cộng đồng | `approve`, `reject`, `delete` | Khi `approve`: chuyển sang `APPROVED` và tự động thêm vào `Word` + `Lesson` chính thức; khi `delete`: xóa sạch cả phiếu bầu (`CommunityVote`) lẫn từ cộng đồng |

---

### Phần B — Backend Core: End-to-End HTTP Integration Suite (12 Test Cases)
- **File kiểm thử:** `backend-core/test/app.e2e-spec.ts`
- **Môi trường:** Khởi chạy ứng dụng NestJS thật với `ValidationPipe` toàn cục, `JwtStrategy`, `RolesGuard` và cơ sở dữ liệu quan hệ SQLite `:memory:` chứa đủ 11 Entities của `typeorm.config.ts`.

| Mã TC | Endpoint & Luồng tích hợp kiểm thử | Kịch bản kiểm thử thực tế | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-E2E-01` | `POST /api/auth/register` — Validate DTO | Gửi email sai định dạng, mật khẩu `3` ký tự, `fullName` rỗng | `ValidationPipe` chặn ngay với mã **`HTTP 400 Bad Request`** |
| `TC-E2E-02` | `POST /api/auth/register` — Đăng ký học viên | Đăng ký 2 tài khoản học viên hợp lệ | Trả **`HTTP 201`**, cấp JWT thật, lưu đúng `fullName` và mặc định `role=LEARNER` |
| `TC-E2E-03` | `POST /api/auth/register` & `POST /api/auth/login` | Đăng ký trùng email (`HTTP 409`); đăng nhập tài khoản `ADMIN` | Chặn trùng email **`HTTP 409`**; cấp JWT quyền `ADMIN` thành công |
| `TC-E2E-04` | `GET /api/auth/me` — Bảo vệ bằng JWT | Gọi không có Header Authorization vs Gọi kèm `Bearer <token>` | Không token trả **`HTTP 401`**; có token hợp lệ trả **`HTTP 200`** kèm thông tin cá nhân |
| `TC-E2E-05` | `GET /api/users` — Kiểm chứng phân quyền RBAC | Học viên (`LEARNER`) gọi vs Quản trị viên (`ADMIN`) gọi | `LEARNER` bị chặn cứng **`HTTP 403 Forbidden`**; `ADMIN` nhận danh sách **`HTTP 200`** |
| `TC-E2E-06` | `PATCH /api/users/profile` & `/refill-hearts` | Học viên đổi cấp độ học, mục tiêu phút/ngày và nạp lại tim | Cập nhật DB thành công (**`HTTP 200`**) và trả `hearts = 5` |
| `TC-E2E-07` | `POST /api/words`, `GET /api/words`, `GET /api/topics` | `LEARNER` thử thêm từ (`403`); `ADMIN` thêm từ `"Cảm ơn"` vào chuyên đề `"Chào hỏi & Giao tiếp"` | Từ mới lưu vào bảng `words`, tra cứu được qua `?search=cảm` và `/words/cam-on`, đồng thời tự xuất hiện trong mảng `lessons` của `/api/topics` |
| `TC-E2E-08` | `GET /api/sentences`, `:slug` & `DELETE /api/words/:id` | Lấy kho câu, chi tiết câu `"em-cam-on-anh"`, Admin tạo & xóa từ tạm | Trả đúng dữ liệu câu VSL và xóa sạch từ tạm (**`HTTP 200`**) |
| `TC-E2E-09` | `POST /api/progress/practice-log`, `/complete-lesson`, `/leaderboard` | Gửi điểm `150` (`HTTP 400`); gửi log đạt (`+100 XP`) + hoàn thành bài (`+150 XP`) | Chặn điểm ngoài miền `0..100`; cộng dồn đúng `250 XP`, lưu lịch sử tập, tiến độ bài học và xếp hạng Leaderboard |
| `TC-E2E-10` | `/api/adaptive/sync-words`, `/review-queue`, `/review-result`, `/memory-overview`, `/recommendations` | Đồng bộ từ đã lưu quá 12h → Kiểm tra vào hàng đợi đến hạn → Nộp kết quả `"remembered"` | Từ xuất hiện trong `review-queue`, sau khi nộp tăng lên `memoryLevel = 1`, cập nhật phân bổ 6 mức nhớ và khuyến nghị học tập |
| `TC-E2E-11` | Luồng khép kín `Contributions` → `Dictionary` | Học viên gửi đóng góp `"Bánh Chưng"` (kèm transform object video) → Học viên tự duyệt (`403`) → Admin duyệt (`200`) | Học viên bị chặn tự duyệt; sau khi Admin duyệt, gọi `GET /api/words/banh_chung` trả về **`HTTP 200`** từ chính thức |
| `TC-E2E-12` | Luồng khép kín `Community` → Bình chọn `≥ 80%` → `Admin Eligible` → `Approve` | Đăng từ `"Cà Phê Muối"` → Vote sai kiểu (`400`) → 2 học viên vote `UP` (`100%`) → Admin lấy `/admin/eligible` & duyệt | Từ đạt `100%` ủng hộ tự lọt vào danh sách đủ điều kiện của Admin và được phê duyệt thành từ chính thức |

---

### Phần C — Backend AI: Kiểm Thử Dịch Vụ Chấm Điểm Cử Chỉ & Media (9 Test Cases)
- **File kiểm thử:** `backend-ai/tests/test_ai_service.py`
- **Module được kiểm thử:** `backend-ai/main.py` (Cô lập hoàn toàn thư mục benchmark, upload và file JSON bằng `pytest tmp_path` & `monkeypatch`, không làm ảnh hưởng dữ liệu thật).

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-AI-01` | Kiểm tra sức khỏe dịch vụ & danh sách mẫu chuẩn | `GET /`, `GET /api/health`, `GET /api/benchmarks` | Trả trạng thái `online/healthy`, ngưỡng đỗ `80.0` và đọc đúng số lượng file `_benchmark.npy` / `_meta.json` |
| `TC-AI-02` | Chuẩn hóa tọa độ không gian (`normalize_spatial`) & cơ chế Fallback | (1) Đủ 2 vai; (2) Khuất vai nhưng còn mũi (`frame[0]`); (3) Mất cả vai lẫn mũi | Tọa độ vai chuẩn hóa đối xứng quanh `(-0.5, +0.5)`; không phát sinh `NaN/Inf` khi khuất khớp; các điểm `[0,0,0]` giữ nguyên `0` |
| `TC-AI-03` | Hàm động học ngón tay, đếm dao động vẫy & cắt vùng chuyển động | Bàn tay mở thẳng (`Open-B`) vs Bàn tay nắm gập; tín hiệu vẫy tay đổi chiều; chuỗi ngắn `< 5` frame | Bàn tay mở đạt độ duỗi `>= 0.95`, nắm gập `< 0.50`; đếm đúng số đỉnh lắc cổ tay; cắt khoảng chuyển động an toàn |
| `TC-AI-04` | Chấm điểm cử chỉ khớp chuẩn (`POST /api/evaluate/{slug}`) | Chuỗi 20 khung hình khớp với mẫu chuẩn `"Cảm ơn"` (`cam-on`) | `passed = True`, `overall_score >= 90.0`, `bad_joints = []`, phản hồi khen ngợi tiếng Việt |
| `TC-AI-05` | Bất biến đối xứng gương cho người thuận tay trái | Thực hiện ký hiệu `"Cảm ơn"` bằng **tay trái** đối xứng qua trục giữa cơ thể | Hệ thống tự nhận diện tay hoạt động chính là `left`, lật trục X đồng bộ và vẫn chấm **`passed = True` (`>= 85.0`)** |
| `TC-AI-06` | Bắt lỗi tổng hợp: Sai hình ngón tay + Sai vị trí + Ngược hướng di chuyển | Bàn tay nắm chặt, đặt tụt xuống vùng hông và di chuyển ngược chiều mẫu | `passed = False`, `angle_score < 60`, `position_score < 60`, trả danh sách khớp lỗi `bad_joints` và đủ 3 câu hướng dẫn sửa ngón tay, vị trí, hướng di chuyển |
| `TC-AI-07` | Kiểm tra ràng buộc ký hiệu 2 bàn tay | Từ chuẩn `"Gia đình"` yêu cầu 2 tay, người học chỉ đưa 1 tay lên camera | Bị phạt điểm vị trí và trả cảnh báo rõ ràng: *"yêu cầu thực hiện bằng CẢ 2 BÀN TAY!"* |
| `TC-AI-08` | Xử lý biên khi thiếu mẫu Benchmark hoặc chuỗi quá ngắn | Thư mục benchmark trống **hoặc** người học vừa bật/tắt camera chỉ thu được `3` frame (`< 5`) | Không crash server (`HTTP 200`), trả `passed = False`, `overall_score = 0.0` và lời nhắc đưa tay vào khung hình |
| `TC-AI-09` | Tải video đóng góp & CRUD từ vựng tùy chỉnh trên AI Server | `POST /api/upload_video` (file `.mp4`), `POST /api/words` (thêm + ghi đè cùng ID), `GET`, `DELETE` | Lưu file video an toàn vào thư mục đích, trả `/uploads/video_...mp4`; cập nhật từ cùng ID không gây nhân đôi; xóa sạch theo `word_id` |

---

### Phần D — Frontend: Stores, Services, Tương thích Android, Bảo mật RBAC & Giao diện React (31 Test Cases)

#### D1. Dịch vụ Nền tảng Đa thiết bị (Web / Android APK) & Trích xuất Khung xương MediaPipe
- **File kiểm thử:** `frontend/src/__tests__/platformAndSkeleton.test.js`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-PLAT-01` | Xử lý đường dẫn Media trên trình duyệt Web | `Capacitor.isNativePlatform() = false`, đường dẫn `/vsl400_videos/...`, `blob:...`, `https://...`, chuỗi rỗng | Giữ nguyên 100% đường dẫn tương đối trên Web để đi qua Vite Proxy / Nginx |
| `TC-FE-PLAT-02` | Tự động nối tên miền máy chủ khi chạy trên App Android Native | `Capacitor.isNativePlatform() = true`, mặc định Production vs cấu hình IP LAN `setCustomServerOrigin` | Tự động chuyển `/vsl400_videos/...` và `uploads/...` thành `https://signlingo.id.vn/...`; hỗ trợ ghi đè IP máy chủ test và xóa dấu `/` dư |
| `TC-FE-PLAT-03` | Ánh xạ video mẫu 3 góc quay (`resolveAngleVideoUrl`) | Góc `front`, `left`, `right` và trường hợp object `null` | Trả đúng file `_front.mp4`, `_left.mp4`, `_right.mp4`; fallback an toàn khi dữ liệu rỗng |
| `TC-FE-SKEL-04` | Chuẩn hóa 75 điểm mốc từ MediaPipe Holistic (`extract75Landmarks`) | Kết quả `null` / rỗng vs Có `poseLandmarks (33)` + `rightHandLandmarks (21)`, khuất tay trái | Trả `null` khi khung hình trống; trả mảng đúng `75` tọa độ `[x, y, z]`, tự lấp `[0, 0, 0]` cho 21 điểm bàn tay bị khuất |

---

#### D2. Bộ Điều phối Gọi HTTP API Tập trung (`api.js`)
- **File kiểm thử:** `frontend/src/__tests__/apiClient.test.js`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-API-01` | Lưu trữ JWT Token & sinh Header xác thực | Chưa đăng nhập → `setStoredToken` → `authApi.logout()` | Đính kèm `Authorization: Bearer <token>` chính xác khi có token và gỡ bỏ hoàn toàn sau khi đăng xuất |
| `TC-FE-API-02` | Luồng `authApi` (Đăng ký, Đăng nhập, `getMe`) | API trả thành công vs Trả lỗi `401` sai mật khẩu / hết hạn token | Tự lưu `accessToken` khi đăng ký/đăng nhập; ném đúng thông báo lỗi tiếng Việt từ server; `getMe()` trả `null` an toàn khi hết hạn |
| `TC-FE-API-03` | Khả năng chịu lỗi mất mạng (Offline Resilience) | `dictionaryApi.getWords`, `progressApi.getLeaderboard`, `adaptiveApi.getDueReviewQueue` khi `fetch` ném lỗi mạng | Mã hóa đúng query string tiếng Việt có dấu; khi đứt mạng tự trả mảng rỗng `[]` thay vì làm sập giao diện React |
| `TC-FE-API-04` | Giao tiếp kiểm duyệt Đóng góp, Bình chọn Cộng đồng & Chấm điểm AI | `approveContribution`, `communityApi.voteWord('UP')`, `aiApi.evaluate` | Gửi đúng phương thức `PATCH` / `POST` kèm header xác thực và giải mã chính xác điểm số AI |

---

#### D3. Toàn vẹn Kho Học liệu, Lưu Trữ Từ/Câu, Động cơ SRS 6 Mức & Chu trình 5 Giai đoạn
- **File kiểm thử:** `frontend/src/__tests__/storesAndCurriculum.test.js`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-DATA-01` | Kiểm định dữ liệu gốc VSL400, 100 Câu & 8 Quy tắc Ngữ pháp | Kiểm tra `VSL400_WORDS`, `VSL_SENTENCES`, `VSL_GRAMMAR_RULES`, `VSL_GRAMMAR_QUIZ` | Đủ bộ từ vựng VSL400, đúng `100` câu giao tiếp chuẩn ngữ pháp, đủ `8` bài ngữ pháp và mọi câu quiz có duy nhất 1 đáp án đúng |
| `TC-FE-WORD-02` | Quản lý từ tùy chỉnh & khử trùng lặp (`wordsStore`) | Thêm từ mới `addCustomWord`, kiểm tra `getAllWords`, xóa bằng `deleteWordById` | Từ mới được ưu tiên hiển thị, không trùng lặp slug/tên với từ gốc và biến mất ngay sau khi xóa |
| `TC-FE-BOOK-03` | Đánh dấu Lưu / Bỏ lưu Bài học & Câu giao tiếp | Bấm lưu lần 1 → bấm lần 2 (toggle) → gọi hàm xóa trực tiếp cho cả Từ và Câu | Cập nhật đồng bộ trong `localStorage` và phát CustomEvent cập nhật toàn giao diện |
| `TC-FE-SRS-04` | Vòng đời SRS 6 mức độ nhớ ở Client (`srsStore`) | Chuẩn hóa slug tiếng Việt; đăng ký từ quá hạn 13h → 5 lần bấm `"Đã nhớ"` → 1 lần bấm `"Sẽ ôn lại"` | Chuẩn hóa `"vsl-Cảm Ơn!"` → `"cam_on"`; tiến đúng `12h → 24h → 72h → 168h → 336h → Nhớ Dài Hạn (isMastered=true)`; khi bấm `"Sẽ ôn lại"` hạ về mức `0 (12h)` và hiển thị đúng chuỗi thời gian tiếng Việt |
| `TC-FE-ADAPT-05` | Phân tích năng lực & sinh Lộ trình cá nhân hóa (`personalizedStore`) | Lịch sử trống / 5 bài liên tiếp `>= 88%` / Chuỗi bài trượt `< 75%` trên cả 3 cấp độ | Phân loại đúng `NEW_LEARNER`, `FAST_PACED` (mở khóa nhanh), `NEEDS_REINFORCEMENT` (thêm bài bổ trợ ngón tay) và sinh lộ trình hợp lệ cho `beginner`, `elementary`, `intermediate` |
| `TC-FE-CURR-06` | Chu trình chuyên đề 5 giai đoạn & Bộ sinh Bài tập thử thách (`curriculumBuilder`) | Chuyên đề có `>= 12` từ vựng, sách từ đã lưu đa chủ đề, cập nhật điểm hoàn thành nhiều lần | Sinh đủ 5 giai đoạn (`grammar`, `quiz_theory`, `word`, `quiz_video` giữa & cuối chặng, `saved_review`, `sentence`, `challenge_sign`); ưu tiên từ đã lưu cùng chủ đề lên đầu; bảo toàn điểm hoàn thành cao nhất |

---

#### D4. Quy tắc Bảo mật Giao diện (RBAC & Chống Auto-fill) & Toàn bộ 12+ Màn hình Chức năng React
- **File kiểm thử:**
  - `frontend/src/__tests__/uiAndSecurity.test.jsx`
  - `frontend/src/__tests__/appAndFeatures.test.jsx`
  - `frontend/src/__tests__/learningStudioAdmin.test.jsx`

| Mã TC | Màn hình / Quy tắc kiểm thử | Kịch bản thao tác người dùng | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-UI-01` | **Bảo mật RBAC trên Thanh điều hướng** (`Sidebar` & `MobileDrawer`) | Render với tài khoản học viên (`isAdmin = false`) vs Quản trị viên (`isAdmin = true`) | Khi `isAdmin = false`: **ẩn tuyệt đối** nút `"Quản trị"` / `"Quản trị hệ thống"` ở cả Desktop và Mobile; chỉ hiển thị khi `isAdmin = true` |
| `TC-FE-UI-02` | **Bảo mật Form Xác thực** (`AuthModal`) | Mở form ở chế độ Đăng ký; kiểm tra giá trị mặc định các ô nhập; thử nộp mật khẩu `3` ký tự | Toàn bộ ô `Họ tên`, `Email`, `Mật khẩu` **để trống 100%** (không auto-fill tài khoản mẫu); hiển thị cảnh báo *"Mật khẩu phải có tối thiểu 6 ký tự!"* |
| `TC-FE-UI-03` | Hiển thị Avatar chữ cái đầu (`UserAvatar`) | Truyền tên `"nguyễn minh anh"` vs chuỗi rỗng `""` | Hiển thị chữ cái đầu in hoa `"N"` (không dùng ảnh stock ngoài) và fallback `"H"` khi rỗng |
| `TC-FE-UI-04` | Màn hình Từ điển 400 từ (`DictionaryView`) | Nhập từ khóa không tồn tại vào ô tìm kiếm | Lọc danh sách tức thì theo từ khóa và xử lý an toàn trạng thái trống (0 kết quả) không lỗi crash |
| `TC-FE-UI-05` | Màn hình Bài giảng Ngữ pháp (`GrammarView`) | Mở trang Ngữ pháp VSL | Hiển thị đầy đủ 8 quy tắc ngữ pháp vàng (`Chủ đề - Lời dẫn SOV`, `Danh từ + Số từ`...) và khu vực trắc nghiệm |
| `TC-FE-VIEW-01` | Trang chủ Giới thiệu (`LandingView`) | Khách truy cập trang chủ và bấm nút `"Đăng nhập"` | Hiển thị nội dung giới thiệu hệ thống và gọi callback mở `AuthModal` |
| `TC-FE-VIEW-02` | Thư viện 100 Câu giao tiếp (`SentencesView`) | Backend offline (tự fallback bộ câu nội bộ), gõ tìm `"phở"` | Tự động nạp kho 100 câu nội bộ và lọc hiển thị đúng các câu chứa từ `"phở"` |
| `TC-FE-VIEW-03` | Màn hình Ôn tập Ngắt quãng (`ReviewView`) | Mở tab Ôn tập | Hiển thị bảng Phân bổ ghi nhớ 6 mức độ (`Chưa Nhớ` → `Nhớ Dài Hạn`) và danh sách từ/câu đã lưu |
| `TC-FE-VIEW-04` | Màn hình Thử thách & Bảng xếp hạng (`GamesView`) | Chuyển giữa chế độ `quiz` và `leaderboard` | Sinh câu hỏi đoán từ qua video và tải/hiển thị thứ hạng học viên từ API Leaderboard |
| `TC-FE-VIEW-05` | Đóng góp từ vựng & Cộng đồng (`ContributionsView` & `CommunityView`) | Mở với quyền Học viên (`isAdmin=false`) vs Admin (`isAdmin=true`) | Xử lý mượt trạng thái danh sách trống; **chỉ Admin mới thấy tab `"Duyệt từ cộng đồng (≥80%)"`** |
| `TC-FE-VIEW-06` | Điều hướng gốc & Bảo vệ phiên đăng nhập (`App.jsx`) | (1) Chưa có JWT token; (2) Có JWT token của `LEARNER` | (1) Đưa về `LandingView`; (2) Xác thực `/auth/me`, mở giao diện học chính (`Lộ trình cá nhân`) và khóa truy cập tab `Quản trị` |
| `TC-FE-VIEW-07` | Bản đồ Lộ trình Chuẩn 12 Chuyên đề (`LearningPathView`) | Hiển thị 12 chuyên đề và bấm lọc `"Level 1: Căn bản"` | Hiển thị tổng tiến độ 12 chuyên đề và kích hoạt bộ lọc cấp độ chính xác |
| `TC-FE-VIEW-08` | Lộ trình Học Cá nhân hóa (`PersonalizedPathView`) | Mở tab Lộ trình cá nhân | Hiển thị thẻ chẩn đoán tốc độ tiếp thu và danh sách các bài học theo chặng thích ứng |
| `TC-FE-VIEW-09` | Bộ Thực thi Học phần Mở rộng (`PathActivityRunner`) | Lần lượt chạy cả 4 chế độ: `quiz_theory`, `quiz_video`, `saved_review`, `challenge_sign` | Cả 4 loại bài tập/thử thách render đầy đủ câu hỏi, video đa góc quay và giao diện thực hành |
| `TC-FE-VIEW-10` | Phòng Luyện tập Camera AI (`AIStudioView`) | Mở từ `"Cảm ơn"`, bấm nút phát chậm `0.5x` | Hiển thị đúng từ mục tiêu, bộ chuyển 3 góc quay video mẫu và nút điều chỉnh tốc độ `0.5x` |
| `TC-FE-VIEW-11` | Bảng Hồ sơ & Thống kê Học viên (`DashboardView`) | Mở hồ sơ người dùng | Hiển thị chuỗi ngày `streak`, điểm `XP` và biểu đồ hoạt động 7 ngày qua |
| `TC-FE-VIEW-12` | Bảng Điều khiển Quản trị viên (`AdminView`) | Mở giao diện Admin | Hiển thị đầy đủ công cụ quản lý kho từ vựng, duyệt đóng góp và danh sách người dùng |
