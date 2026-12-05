# 🧪 Tài Liệu Đặc Tả & Hệ Thống Kiểm Thử Toàn Diện — Signlingo (`TESTING.md`)

Tài liệu này mô tả chi tiết kiến trúc kiểm thử tự động và danh mục **160 Test Cases (23 Test Suites)** bao phủ toàn bộ các chức năng cốt lõi, cấu hình ORM & Seeding, Controllers & DTOs, luồng tích hợp đầu–cuối (End-to-End), kịch bản bảo mật (JWT/RBAC/SQLi/Mass Assignment), thuật toán chấm điểm cử chỉ AI dưới điều kiện camera thực tế suy giảm (nhiễu, mờ, tối, quá gần, quá xa, ngồi lệch, khuất khớp xương, tọa độ `NaN`/`Inf`), cơ chế bảo vệ chống chấm đậu oan trên Frontend, tương thích đa nền tảng (Web & Android Native), hệ thống Modals và toàn bộ giao diện người dùng của **Signlingo**.

---

## 1. Tổng Quan Kiến Trúc Bộ Kiểm Thử

Hệ thống kiểm thử của Signlingo được tổ chức thành **4 lớp độc lập** tương ứng với kiến trúc Monorepo Microservices của dự án:

| Phân hệ | Công cụ / Framework | Số Suite | Số Test Case | Phạm vi bao phủ |
| :--- | :--- | :---: | :---: | :--- |
| **1. Backend Core — Unit Tests** (`backend-core/src/**/*.spec.ts`) | Jest + `@nestjs/testing` | 10 | **51** | Xác thực JWT, `JwtStrategy`, Bcrypt, RBAC, Cấu hình TypeORM (11 Entities), `SeedService`, toàn bộ 8 Controllers, DTO `@Transform`, Hồ sơ & Tim/XP/Streak, Từ điển, Câu giao tiếp, Tiến trình học, SRS 6 mức, Đóng góp & Cộng đồng (≥ 80%) |
| **2. Backend Core — E2E HTTP Integration** (`backend-core/test/*.e2e-spec.ts`) | Jest + Supertest + SQLite `:memory:` | 2 | **20** | Kiểm thử tích hợp HTTP thực tế qua `ValidationPipe`, `JwtAuthGuard`, `RolesGuard`, ma trận phân quyền RBAC 403, chống JWT giả mạo, SQL Injection, Mass Assignment (`role: ADMIN`), ranh giới 75% vs 80% bình chọn Cộng đồng, chu kỳ đủ 6 mức SRS và vòng đời Đóng góp |
| **3. Backend AI — Scoring, Media & Camera Conditions** (`backend-ai/tests/test_*.py`) | Pytest + FastAPI `TestClient` + NumPy | 2 | **32** | Thuật toán chuẩn hóa không gian, đối xứng tay trái, ký hiệu tĩnh/2 tay, CRUD & upload video, và **20 kịch bản điều kiện Camera thực tế** (nhiễu rung nhẹ/mạnh, gai tọa độ, mờ rớt 35%/90% frame, tốc độ nhanh/chậm, tối đen/bị che, thiếu sáng, ngồi quá gần/quá xa/lệch khung hình, mất 1 vai, khuất ngón tay, `NaN`/`Inf`, sai chiều shape) |
| **4. Frontend — Stores, Services, AI Camera, Modals & UI** (`frontend/src/__tests__/*.test.{js,jsx}`) | Vitest + JSDOM + React Testing Library | 9 | **57** | Dữ liệu VSL400 / 100 câu / 8 quy tắc ngữ pháp, API Client & offline resilience, Web/Android Native & nút Back vật lý, trích xuất 75 mốc MediaPipe, Fallback camera 3 cấp độ & chuyển đa camera, 4 lỗi quyền/phần cứng camera, **chặn chấm đậu oan khi camera tối/không thấy tay** trên cả luyện từ và luyện câu, chịu lỗi mất mạng AI, SRS 6 mức, 4 Modals, bảo mật RBAC & toàn bộ màn hình React |
| **TỔNG CỘNG** | — | **23** | **160** | **Bao phủ toàn diện chức năng, biên dữ liệu, bảo mật và điều kiện camera AI thực tế của Signlingo** |

---

## 2. Hướng Dẫn Chạy Bộ Kiểm Thử

### Chạy riêng từng phân hệ

```powershell
# 1. Backend Core — Unit Tests (51 test cases / 10 suites)
npm --prefix backend-core test

# 2. Backend Core — End-to-End HTTP Integration & Security Tests (20 test cases / 2 suites)
npm --prefix backend-core run test:e2e

# 3. Backend Core — Xuất báo cáo độ bao phủ mã nguồn (Coverage)
npm --prefix backend-core run test:cov

# 4. Backend AI — Kiểm thử thuật toán chấm điểm, Media & 20 kịch bản Camera suy giảm (32 test cases / 2 suites)
.\backend-ai\venv\Scripts\python.exe -m pytest backend-ai/tests/ -v

# 5. Frontend — Kiểm thử Stores, Services, Camera AI, Modals, Bảo mật RBAC & Giao diện React (57 test cases / 9 suites)
npm --prefix frontend test
```

### Chạy kiểm tra tổng thể toàn dự án (All 160 Tests + Sanity Build)

```powershell
npm --prefix frontend test; npm --prefix backend-core test; npm --prefix backend-core run test:e2e; .\backend-ai\venv\Scripts\python.exe -m pytest backend-ai/tests/ -v; npm --prefix backend-core run build; npm --prefix frontend run build
```

---

## 3. Danh Mục Chi Tiết Các Chức Năng & Kịch Bản Kiểm Thử (Test Cases)

### Phần A — Backend Core: Unit Tests (51 Test Cases)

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
| `TC-PROG-06` | Reset streak khi nghỉ dài ngày, hoàn thành học phần ảo & truy vấn lịch sử | Nghỉ `5` ngày (`diffDays > 1`); hoàn thành bài trắc nghiệm ảo `act-theory-greeting` (không phải UUID); gọi `getUserProgress` & `getPracticeHistory` | Reset `streak = 1`, cộng `+150 XP` an toàn không lỗi khóa ngoại DB và trả đúng lịch sử học tập |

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
| `TC-SRS-07` | Ưu tiên từ quá hạn lâu nhất, fallback `nextReviewDate` & làm giàu từ bảng `Word` | Hàng đợi nhiều mục quá hạn lệch mốc thời gian và có mục `nextReviewAt = null` | Sắp xếp đúng thứ tự ưu tiên cần ôn gấp nhất lên đầu và gắn đúng `videoUrl / videoLeft / usageTips` từ từ điển |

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
| `TC-COMM-05` | Ánh xạ `userVote` trong `findAll`/`findOne`, `findMy` & bắt lỗi mã không tồn tại | Truy vấn danh sách khi đã đăng nhập vs khách vãng lai; gọi `vote/approve/reject/findOne` với ID ảo | Gắn chính xác trạng thái `userVote` (`UP`/`DOWN`/`null`) cho từng người dùng và ném `NotFoundException` đầy đủ trên mọi thao tác sai ID |

---

#### A9. Cấu hình TypeORM, `JwtStrategy`, Toàn bộ 8 Controllers, DTO Transforms & `SeedService`
- **File kiểm thử:**
  - `backend-core/src/modules/configAndControllers.spec.ts`
  - `backend-core/src/modules/seed/seed.service.spec.ts`

| Mã TC | Chức năng / Trường hợp kiểm thử | Đầu vào / Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-CFG-01` | Đăng ký `allEntities` & cấu hình CSDL (`typeorm.config.ts`) | `DB_TYPE=sqlite` vs mặc định `postgres` | Đảm bảo đăng ký đủ **11 Entities** chuẩn của hệ thống và sinh cấu hình kết nối chính xác cho cả SQLite lẫn PostgreSQL |
| `TC-AUTH-09` | Xác thực chiến lược Passport JWT (`JwtStrategy.validate`) | Payload chứa `sub` tồn tại vs `sub` của tài khoản đã bị xóa | Trả đúng thực thể `User` hoặc chặn ngay bằng `UnauthorizedException` |
| `TC-CTRL-01` | Ủy quyền tại `AuthController` & `UsersController` | Gọi `register`, `login`, `getMe`, `getAllUsers`, `getProfile`, `updateProfile`, `refillHearts` | Chuyển tiếp đúng tham số xuống Service và lọc sạch `passwordHash` tại `UsersController.getProfile` |
| `TC-CTRL-02` | Ủy quyền tại `DictionaryController` & `SentencesController` | Gọi `findAllWords`, `findWordBySlug`, `findAllTopics`, `createWord`, `deleteWord`, `findAllSentences`, `findSentenceBySlug` | Truyền chính xác query `search/category` và tham số định danh |
| `TC-CTRL-03` | Ủy quyền tại `ProgressController` & `AdaptiveController` | Khách chưa đăng nhập (`user=null`), tham số `limit` mặc định (`20`) vs tùy chỉnh (`5`), các route SRS | Không lỗi khi khách ghi log; ép kiểu `Number(limit)` chính xác |
| `TC-CTRL-04` | Ủy quyền tại `ContributionsController` & `CommunityController` | Toàn bộ 17 endpoints CRUD, bình chọn và phê duyệt của 2 controller | Đảm bảo mọi route truyền đúng `req.user` và DTO xuống tầng nghiệp vụ |
| `TC-DTO-01` | Chuẩn hóa dữ liệu đầu vào `@Transform` & biên âm | Truyền object `{ previewUrl }`, `{ url }`, kiểu số sai quy cách vào `videoFront/videoSide`; truyền `score = -10` | Tự trích xuất chuỗi URL sạch hoặc trả `""` an toàn; `class-validator` bắt lỗi điểm âm `< 0` |
| `TC-SEED-01` | Khởi tạo dữ liệu tự động & tính lũy đẳng (`SeedService`) | Gọi `onApplicationBootstrap()` khi CSDL có tài khoản mẫu cũ và đã đủ 12 Topic & 400 Từ | Tự dọn từ lỗi `'chao'` & tài khoản mẫu cũ, tạo chuẩn `admin@signlingo.com` + `learner@signlingo.com`, không ghi đè trùng lặp học liệu |

---

### Phần B — Backend Core: End-to-End HTTP Integration & Security Suites (20 Test Cases)
- **File kiểm thử:**
  - `backend-core/test/app.e2e-spec.ts` (`TC-E2E-01` → `TC-E2E-12`)
  - `backend-core/test/edge-cases.e2e-spec.ts` (`TC-E2E-13` → `TC-E2E-20`)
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
| `TC-E2E-13` | Bảo mật JWT & Chống SQL Injection trên các API tìm kiếm | Truyền JWT giả mạo / sai chữ ký (`401`); truyền payload `' OR '1'='1' -- ; DROP TABLE users;` vào `?search=` của `/words`, `/community`, `/contributions` | Chặn tuyệt đối token giả bằng **`HTTP 401`**; truy vấn tham số hóa trả `[]` an toàn, bảng `users` hoàn toàn nguyên vẹn |
| `TC-E2E-14` | Biên lỗi `Dictionary` & `Sentences` | Thiếu `videoUrl` (`400`), tạo trùng `slug` (`409`), xóa từ ID không tồn tại (`404`), lọc câu theo chủ đề lạ (`[]`), tìm câu slug lạ (`404`) | Mọi điều kiện biên trả đúng mã trạng thái HTTP chuẩn và không làm rò rỉ stack trace |
| `TC-E2E-15` | Ma trận phân quyền RBAC 403 & `PATCH /api/users/profile` rỗng | `LEARNER` gọi `DELETE /words/:id`, `GET /contributions`, `PATCH /contributions/:id/reject`, `DELETE /contributions/:id`, `PATCH /community/:id/reject`; cập nhật hồ sơ với `{}` | Toàn bộ 5 đặc quyền quản trị trả **`HTTP 403 Forbidden`**; cập nhật rỗng `{}` giữ nguyên thông tin cũ không gây ghi đè `null` |
| `TC-E2E-16` | Ranh giới chính xác tỉ lệ bình chọn Cộng đồng `75%` vs `80%` | 5 học viên bình chọn từ `"Kỹ sư phần mềm"` (kèm `@Transform` object `videoFront`): `3 UP + 1 DOWN = 75%` → thêm `1 UP = 80%` → hủy toggle `1 UP` tụt lại `75%` | Tại `75%`: **không** xuất hiện trong `/admin/eligible`; tại đúng `80%`: **xuất hiện**; sau khi hủy phiếu tụt `75%`: **ẩn khỏi danh sách chờ duyệt** |
| `TC-E2E-17` | Chu kỳ đầy đủ 6 mức Adaptive SRS qua HTTP | Chặn `choice` sai (`400`); đồng bộ từ mới → 5 lần gửi `"remembered"` (`Level 0 → 5`, `isMastered=true`) → 1 lần gửi `"review_again"` | Thăng cấp tuần tự đủ `1..5`, đánh dấu thành thạo ở mức 5; khi quên và bấm `"review_again"`, hạ về mức `0` và tăng `lapseCount` |
| `TC-E2E-18` | Vòng đời đầy đủ `Contributions` & cô lập dữ liệu học viên | Học viên 1 tạo đóng góp → Kiểm tra cô lập `/contributions/my` với Học viên 2 → Chỉnh sửa → Admin từ chối (`REJECTED`) → Admin xóa → `GET /:id` (`404`) | Học viên 2 không thấy bản đóng góp riêng tư của Học viên 1; chuyển trạng thái `REJECTED` chính xác và xóa sạch khỏi CSDL |
| `TC-E2E-19` | `Progress` khách vãng lai (`Guest`) & bảo toàn kỷ lục điểm bài học | Khách không token gọi `POST /api/progress/practice-log`; Học viên hoàn thành bài lần 1 đạt `95` điểm, lần 2 đạt `70` điểm | Khách vẫn ghi log thành công với `xpGained = 0`; học viên bảo toàn điểm cao nhất **`95`** (không bị ghi đè xuống `70`) và `attempts = 2` |
| `TC-E2E-20` | Chống leo thang đặc quyền Mass Assignment & sai thông tin đăng nhập | Đăng ký gửi kèm `role: "ADMIN"`, `xp: 999999`; đăng nhập sai mật khẩu / email không tồn tại | `ValidationPipe(whitelist: true)` tước bỏ hoàn toàn `role` & `xp` → tài khoản vẫn là **`LEARNER` (`xp = 0`)**; sai thông tin trả **`HTTP 401`** |

---

### Phần C — Backend AI: Kiểm Thử Dịch Vụ Chấm Điểm Cử Chỉ, Media & Điều Kiện Camera Thực Tế (32 Test Cases)

#### C1. Thuật toán Cốt lõi, Media & Độ Bền API (12 Test Cases)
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
| `TC-AI-10` | Bộ nhớ đệm `BENCHMARK_CACHE`, khớp mờ chuỗi con & Fallback | Gọi nạp lặp lại cùng từ; truyền slug mở rộng `"vsl_cam_on_chuan"`; truyền từ chưa có file riêng | Lần 2 đọc thẳng từ RAM cache; khớp mờ thành công về `"cam_on"`; tự fallback về benchmark khả dụng đầu tiên khi không khớp tên |
| `TC-AI-11` | Chấm điểm ký hiệu tĩnh (giữ dáng tay) & bậc điểm trung gian | Mẫu tĩnh `"Số 5"` (cổ tay đứng yên) so với người học giữ tĩnh chuẩn vs người học vung tay lệch vị trí | Chấm Đạt khi giữ tĩnh đúng dáng tay và hạ `position_score` chính xác khi lệch vị trí trung gian hoặc vung tay dư thừa |
| `TC-AI-12` | Chịu lỗi file `_meta.json` hỏng, file thiếu đuôi `.mp4`, tự sinh ID & chặn `HTTP 422` | File JSON sai cú pháp trong thư mục benchmark; upload blob không đuôi; thêm từ không truyền `id`; gửi thiếu `landmarks` | `/api/benchmarks` bỏ qua file hỏng không sập server; tự gắn đuôi `.mp4`; tự sinh mã `w-custom-...`; trả đúng **`HTTP 422`** khi sai schema |

---

#### C2. Kiểm Thử Chuyên Sâu Điều Kiện Camera AI Suy Giảm & Tư Thế Người Học Thực Tế (20 Test Cases)
- **File kiểm thử:** `backend-ai/tests/test_ai_camera_conditions.py`
- **Mục tiêu:** Mô phỏng đầy đủ các tình huống camera chất lượng kém và tư thế ngồi không chuẩn ngoài thực tế để đảm bảo thuật toán **ổn định trước nhiễu nhẹ / sai khác khoảng cách**, nhưng **từ chối dứt khoát và trả lời khuyên tiếng Việt chính xác** khi dữ liệu không đủ điều kiện chấm.

| Mã TC | Nhóm kịch bản Camera / Khung xương | Đầu vào mô phỏng | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-AICAM-01` | Camera nhiễu hạt / rung nhẹ (Webcam phổ thông) | Nhiễu Gaussian `σ = 0.008` lên toàn bộ 75 mốc tọa độ | Vẫn ổn định, chấm **`passed = True`** (`overall_score >= 82.0`) |
| `TC-AICAM-02` | Camera nhiễu nặng / rung tay dữ dội | Nhiễu Gaussian cường độ lớn `σ = 0.14` phá vỡ cấu trúc bàn tay | Phát hiện sai lệch hình dạng, chấm **`passed = False`** (`overall_score < 80.0`) |
| `TC-AICAM-03` | Đột biến gai tọa độ (MediaPipe Tracking Glitch) | `3` khung hình giữa chuỗi bị nhảy vọt tọa độ đột ngột (`+0.55`) | Không gây crash hay `NaN`, chấm điểm ổn định và vẫn xử lý trọn vẹn |
| `TC-AICAM-04` | Camera mờ / FPS thấp rớt `35%` khung hình | `35%` số frame bị mất hoàn toàn tọa độ tay (`[0,0,0]`) do motion blur | Thuật toán lọc khung hình rỗng, vẫn nhận diện đúng phần hợp lệ (`passed = True`) |
| `TC-AICAM-05` | Camera quá mờ / rớt `90%` khung hình bàn tay | Chỉ giữ `2/20` frame có tay (`< 3` frame hợp lệ tối thiểu) | Chặn chấm bừa, trả **`passed = False`**, `overall_score = 0.0`, kèm cảnh báo ánh sáng/rõ tay |
| `TC-AICAM-06` | Thực hiện ký hiệu tốc độ nhanh (`8` frames) và chậm (`50` frames) | Co chuỗi 20 frame xuống `8` frame (`2.5x`) và kéo dài lên `50` frame (`0.4x`) | FastDTW căn chỉnh trục thời gian bất biến tốc độ → cả 2 đều chấm **`passed = True`** |
| `TC-AICAM-07` | **Camera tối đen / che ống kính** (`all-zero`) | Toàn bộ `20 × 75 × 3` tọa độ đều bằng `0.0` | **Tuyệt đối không chấm đậu oan**: `overall_score = 0.0`, `passed = False`, `bad_joints = 0..20`, cảnh báo tối/che ống kính |
| `TC-AICAM-08` | **Ánh sáng yếu — chỉ thấy bóng thân/vai, mất hoàn toàn 2 tay** | Pose (33 mốc) đầy đủ nhưng toàn bộ 42 mốc 2 bàn tay đều `[0,0,0]` | `overall_score = 0.0`, `passed = False`, yêu cầu bổ sung ánh sáng và đưa tay rõ vào khung hình |
| `TC-AICAM-09` | **Ngồi gần camera** (tỉ lệ phóng đại `1.6x`, vẫn đủ 2 vai) | Nhân phóng đại quanh tâm thân người `scale = 1.6` | Bất biến tỉ lệ nhờ chuẩn hóa theo độ rộng 2 vai → **`passed = True`** (`>= 85.0`) |
| `TC-AICAM-10` | **Ngồi quá gần** (mất hoàn toàn vai & đầu khỏi khung hình) | Mất 33 mốc Pose (`[0,0,0]`), bàn tay phóng đại sát ống kính & lệch tâm | Trả **`passed = False`** kèm chẩn đoán *"Khung hình chưa thấy rõ hai vai (ngồi quá gần hoặc lệch camera)"* |
| `TC-AICAM-11` | **Ngồi hơi xa** (thu nhỏ `0.55x`, khoảng cách vai `0.165`) | Thu nhỏ quanh tâm `scale = 0.55` | Vẫn nằm trong vùng chuẩn hóa tốt → **`passed = True`** |
| `TC-AICAM-12` | **Ngồi quá xa** (thu nhỏ `0.2x`, khoảng cách vai `0.06` + nhiễu lượng tử pixel) | Phóng nhỏ cực đoan kèm nhiễu lượng tử hóa camera khoảng cách xa | Chấm **`passed = False`** và trả cảnh báo *"bạn đang ngồi quá xa camera"* |
| `TC-AICAM-13` | **Ngồi lệch trái / lệch phải** trong khung hình | Tịnh tiến toàn bộ cơ thể sang trái (`dx = -0.22`) hoặc phải (`dx = +0.22`) | Bất biến tịnh tiến nhờ gốc tọa độ trung điểm vai → cả 2 bên đều **`passed = True`** |
| `TC-AICAM-14` | **Ngồi lệch bị cắt mất 1 bên vai** (chỉ còn 1 vai + mũi) | Xóa mốc vai trái (`frame[11] = [0,0,0]`), còn vai phải & mũi (`frame[0]`) | Kích hoạt nhánh fallback căn theo mốc mũi không sinh `NaN/Inf`, chấm điểm an toàn |
| `TC-AICAM-15` | **Tay vung trượt ra khỏi mép khung hình** (`x > 1.25`, `y < -0.25`) | Tọa độ tay vượt ngoài biên `[0, 1]` và bị mất đoạn cuối | Phát hiện sai quỹ đạo/vị trí, trả **`passed = False`** |
| `TC-AICAM-16` | **Khung xương thiếu đốt ngón tay (Che khuất một phần)** | Khớp đầu ngón trỏ và ngón cái bị mất về `[0,0,0]` (`get_finger_extension` bị hụt) | Không chia cho 0 hay ném ngoại lệ; đánh giá lại độ duỗi chính xác và phát hiện khớp lỗi trong `bad_joints` |
| `TC-AICAM-17` | **Thiếu toàn bộ khung thân trên (Pose) kết hợp rớt `> 50%` frame tay** | Mất Pose hoàn toàn + tay chập chờn `> 50%` frame rỗng (tổ hợp ngược sáng + lệch khung) | Không sập server, trả **`passed = False`** kèm cảnh báo thiếu khung vai và rớt tín hiệu tay |
| `TC-AICAM-18` | **Tọa độ hỏng `NaN` / `+Inf` / `-Inf` từ WebAssembly** | Tiêm trực tiếp `NaN`, `+Infinity`, `-Infinity` vào mảng landmarks (unit & API) | Làm sạch bằng `np.nan_to_num` → điểm trả về hoàn toàn hữu hạn (`0..100`), không lỗi JSON `ValueError` |
| `TC-AICAM-19` | **Sai kích thước mảng `(15, 33, 3)` & mảng 2D `(T, 75, 2)`** | (1) Gửi thiếu số mốc `33` thay vì `75`; (2) Gửi mảng 2D thiếu trục Z | (1) Không crash `IndexError`, trả `0.0 / passed=False`; (2) Tự chèn `z=0` và chấm Đạt |
| `TC-AICAM-20` | **Nhiễu nền ở bàn tay không thuận** | Tay thuận làm đúng ký hiệu trong khi tay phụ có nhiễu nền chuyển động nhỏ | Nhận diện chính xác tay thuận hoạt động chính, không bị nhiễu nền đánh lừa → **`passed = True`** |

---

### Phần D — Frontend: Stores, Services, Camera AI, Modals, Tương thích Android, Bảo mật RBAC & Giao diện React (57 Test Cases)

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

---

#### D5. Kiểm Thử Chuyên Sâu Hệ Thống Modals, Trang Chi Tiết, Điều Hướng Mobile & Nút Back Vật Lý Android
- **File kiểm thử:**
  - `frontend/src/__tests__/modalsAndDetails.test.jsx`
  - `frontend/src/__tests__/navigationAndDeepFlows.test.jsx`

| Mã TC | Thành phần / Luồng chuyên sâu | Kịch bản thao tác & Điều kiện biên | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-MOD-01` | Modal Chi tiết Từ điển (`WordDetailModal`) | Truyền `wordData = null` vs Mở từ `"Cảm ơn"`, chuyển góc `"Nghiêng trái"`, bấm `"LUYỆN TẬP AI"` | Trả `null` an toàn khi không có dữ liệu; đổi nguồn video sang `_left.mp4`; đóng modal và điều hướng sang phòng tập AI |
| `TC-FE-MOD-02` | Modal Admin Thêm Từ Mới (`AddWordModal`) | Nộp form rỗng → Chọn file ảnh `.png` thay vì video → Thiếu mô tả → Điền đủ thông tin & gửi | Chặn từng lỗi nhập liệu tương ứng bằng thông báo tiếng Việt rõ ràng; lưu từ thành công và kích hoạt `onSuccess` |
| `TC-FE-MOD-03` | Modal Học viên Đóng góp Từ (`ContributeWordModal`) | Kiểm tra chặn tên từ rỗng ở chế độ Tạo mới & gửi cập nhật ở chế độ Chỉnh sửa (`initialContribution`) | Hiển thị lỗi khi thiếu tên từ; nạp đúng dữ liệu cũ và gửi cập nhật thành công khi chỉnh sửa |
| `TC-FE-MOD-04` | Modal Đăng Từ Cộng đồng (`PostCommunityWordModal`) | Nộp rỗng → Chọn file video nặng `85MB` (`> 80MB`) → Nhập tên từ hợp lệ & đăng | Báo lỗi *"Dung lượng video không được vượt quá 80MB"*; đăng từ mới thành công không phát sinh cảnh báo React DOM |
| `TC-FE-DET-05` | Màn hình Chi tiết Bài học (`LessonDetailView`) | Mở bài học `"Cảm ơn"`, đổi sang góc `"Nghiêng phải"`, bật tốc độ chậm `0.5x` | Chuyển góc quay và tốc độ phát mượt mà, hiển thị đầy đủ hướng dẫn cử chỉ |
| `TC-FE-DET-06` | Chi tiết & Thực hành Câu (`SentenceDetailView` & `SentencePracticeView`) | Mở câu SOV `"Em cảm ơn anh"`; bấm bật Camera trên trình duyệt không hỗ trợ `navigator.mediaDevices` | Hiển thị đúng cấu trúc tách từ SOV và xử lý lỗi thiếu WebRTC êm ái, không làm crash ứng dụng |
| `TC-FE-DET-07` | Phiên Ôn tập Camera SRS (`SpacedReviewSessionView`) | Truyền hàng đợi từ đến hạn ôn và thống kê 6 mức nhớ | Hiển thị thẻ Phân bổ ghi nhớ 6 mức cùng video mẫu đa góc quay của từ cần ôn |
| `TC-FE-NAV-01` | Điều hướng Di động (`MobileTopBar` & `MobileBottomNav`) | Bấm nút Hamburger mở Drawer; bấm lần lượt cả 5 tab dưới đáy (`Lộ trình`, `Ngữ pháp`, `Luyện AI`, `Câu VSL`, `Từ điển`) | Hiển thị đúng Streak/XP/Tim và chuyển đổi chính xác qua toàn bộ 5 tab di động |
| `TC-FE-NAV-02` | Thanh Bên Phải, Bộ Đổi Góc Quay & Khung Xương 2D (`RightSidebar`, `VideoAngleSwitcher`, `CanvasSkeleton`) | Render kèm tọa độ `poseLandmarks (33)` + `rightHandLandmarks (21)`, đổi góc quay `"Nghiêng phải"` | Khởi tạo thẻ `<canvas>` vẽ khung xương ổn định và phát sự kiện đổi góc `'right'` |
| `TC-FE-FLOW-03` | Luồng Đăng nhập & Khảo sát Đầu vào (`AuthModal` Onboarding) | Đăng nhập hợp lệ → Mở khảo sát `forceOnboarding`, chọn mục tiêu `"Chăm chỉ (30p)"` & hoàn tất | Lưu hồ sơ học viên, cập nhật mục tiêu phút/ngày và kích hoạt `onLoginSuccess` |
| `TC-FE-FLOW-04` | **Nút Back Vật lý Android** trên `App.jsx` (`registerAndroidBackButton`) | Nhấn Back lần 1 tại màn hình gốc → Nhấn Back lần 2 trong vòng `< 2 giây` | Lần 1 hiển thị toast *"Bấm quay lại lần nữa để thoát Signlingo"*; lần 2 gọi `exitNativeApp()` thoát ứng dụng an toàn |
| `TC-FE-FLOW-05` | Chấm điểm & Làm lại Trắc nghiệm Ngữ pháp (`GrammarView`) | Kiểm tra nút `"Chấm điểm bài làm"` bị khóa khi chưa chọn đáp án → Chọn đáp án → Chấm điểm → Bấm `"Làm lại trắc nghiệm"` | Tính điểm chính xác, hiển thị lời giải thích và đưa trạng thái về ban đầu sau khi bấm làm lại |
| `TC-FE-FLOW-06` | Chế độ Thẻ lật Flashcard trong Ôn từ đã lưu (`PathActivityRunner`) | Mở học phần `saved_review` và chuyển sang chế độ xem thẻ video | Chuyển đổi chế độ ôn tập mượt mà ngay trong lộ trình học |

---

#### D6. Kiểm Thử Chuyên Sâu Luồng Thực Hành AI, Lỗi Phần Cứng Camera & Các Chế Độ Tương Tác Biên (13 Test Cases)
- **File kiểm thử:** `frontend/src/__tests__/aiPracticeEdgeCases.test.jsx`

| Mã TC | Chức năng / Kịch bản biên Frontend AI | Điều kiện mô phỏng | Kết quả mong đợi |
| :--- | :--- | :--- | :--- |
| `TC-FE-AI-01` | **Cơ chế Fallback Camera 3 cấp độ & Chuyển đổi đa Camera** (`AIStudioView`) | `getUserMedia` lỗi HD 720p → lỗi VGA → thành công ở `{ video: true }`; hệ thống có `2` webcam (`Laptop` & `USB`) | Tự động hạ cấp 3 lần thành công, hiển thị dropdown chọn camera và mở luồng camera thứ 2 khi người học đổi thiết bị |
| `TC-FE-AI-02` | **Từ chối quyền Camera (`NotAllowedError`) trên Web vs Android Native** | `getUserMedia` ném `NotAllowedError` khi `isNativePlatform() = false` vs `true` | Hiển thị đúng hướng dẫn cấp quyền riêng biệt: thanh URL trình duyệt (Web) vs Cài đặt ứng dụng Signlingo (Android) |
| `TC-FE-AI-03` | **Đủ 3 lỗi phần cứng Camera** | (1) `NotFoundError` không có webcam; (2) `NotReadableError` đang bị Zoom/Meet chiếm; (3) Thiếu `navigator.mediaDevices` | Hiển thị thông báo lỗi tiếng Việt chính xác tương ứng từng loại sự cố, không bị treo trắng trang |
| `TC-FE-AI-04` | **Giải phóng phần cứng Camera khi Tắt Cam / Unmount** | Đang chạy webcam rồi bấm `"Tắt Cam"` và unmount component | Gọi `.stop()` trên mọi `MediaStreamTrack` để tắt đèn webcam, chuyển lại nút `"Bật Camera"` |
| `TC-FE-AI-05` | **Chặn chấm đậu oan trên `AIStudioView` khi camera tối / không có tay** | Đếm ngược `3s` → ghi hình `3s` chỉ nhận 8 frame bóng người không có tay (`handFramesCount = 0 < 5`) | Chấm ngay **`0% — Cử chỉ chưa đạt chuẩn`** kèm cảnh báo *"Không phát hiện đủ khung xương bàn tay"*, **không** rơi vào fallback đậu oan `89–96%` |
| `TC-FE-AI-06` | **Chu trình thực hành AI đầy đủ Đạt chuẩn (`>= 80%`)** | Ghi `10` frame đủ `75` mốc (Pose + Tay phải) → FastAPI trả `94.0% / passed: true` | Gửi đúng `POST /evaluate/cam_on` và hiển thị *"Đã hoàn tất chấm điểm! Bạn đã ĐẠT yêu cầu"* |
| `TC-FE-AI-07` | **Phiên thực hành AI Chưa đạt (`< 80%`) kèm chẩn đoán khung hình lệch** | Ghi `8` frame đủ tay → FastAPI trả `52.0% / passed: false`, `bad_joints: [5..8]` và phản hồi lệch vai | Hiển thị *"Cử chỉ chưa đạt chuẩn"* cùng đầy đủ lời khuyên sửa lỗi khung hình, không tự đánh dấu hoàn thành |
| `TC-FE-AI-08` | **Biên lỗi hàm `extract75Landmarks`** | Mảng Pose chỉ có 3 phần tử kèm phần tử `null`, tay trái thiếu đốt, tay phải `undefined` | Luôn trả về đúng mảng `75` mốc `[x, y, z]`, tự lấp `[0, 0, 0]` an toàn cho mọi khớp thiếu hoặc `null` |
| `TC-FE-AI-09` | **Xử lý lỗi Camera & điều khiển góc quay/tốc độ trên `SentencePracticeView`** | Camera bị từ chối quyền `NotAllowedError`; người học đổi tốc độ `0.5x` và góc `"Nghiêng trái"` | Các điều khiển video mẫu vẫn hoạt động trơn tru không bị đóng băng dù webcam lỗi |
| `TC-FE-AI-10` | **Trọn vòng Trắc nghiệm Video & Chế độ Phản xạ 5s (`GamesView`)** | Trả lời liên tiếp 5 câu hỏi đoán ký hiệu video rồi chuyển sang chế độ `reflex` | Chạy trọn chu trình câu hỏi và chuyển chế độ Thử thách 5s không lỗi trạng thái |
| `TC-FE-AI-11` | **Hoàn tất trọn học phần Trắc nghiệm Lý thuyết (`PathActivityRunner`)** | Chọn đáp án và đi qua đủ các câu hỏi trong chế độ `quiz_theory` | Chuyển câu mượt mà và hoàn tất luồng bài tập lý thuyết |
| `TC-FE-AI-12` | **Tự động chuyển từ Watchdog & chặn chấm đậu oan trên `SentencePracticeView`** | Chạy trọn câu 2 từ (`"Em"` → `"Cảm ơn"`) bằng Watchdog timer trong điều kiện camera tối / không thấy tay | Tự chuyển từ tuần tự, không gọi `/evaluate/`, chấm **`0/100`** cho cả câu kèm cảnh báo thiếu khung xương tay ở từng từ và ghi log thành công (không lỗi `ReferenceError`) |
| `TC-FE-AI-13` | **Chịu lỗi mạng / FastAPI gián đoạn khi người học CÓ thực hiện cử chỉ tay hợp lệ** | Ghi `8` frame đủ 75 mốc hợp lệ trong khi `fetch` tới server AI bị lỗi mạng (`Network offline`) | Không bị kẹt vĩnh viễn ở màn hình *"AI đang chấm điểm..."*, kết thúc an toàn với phản hồi dự phòng |

---

## 4. Các Lỗi Thực Tế Đã Được Phát Hiện & Khắc Phục Nhờ Bộ Kiểm Thử

Trong quá trình xây dựng và chạy bộ 160 test cases trên, hệ thống kiểm thử tự động đã phát hiện và giúp khắc phục **5 lỗi thực tế nghiêm trọng**:

1. **Lỗi chấm đậu oan `89–96%` khi camera tối đen / bị che / không đưa tay (`AIStudioView.jsx` & `SentencePracticeView.jsx`):** Trước khi sửa, nếu không phát hiện tay, ứng dụng có thể rơi vào nhánh fallback offline và tự tặng điểm `89–96% ĐẠT` kèm pháo hoa. Đã bổ sung bộ đếm `handFramesCount < 5` để chấm ngay `0% Chưa đạt` kèm cảnh báo tiếng Việt rõ ràng.
2. **Lỗi `ReferenceError: wordsToPractice is not defined` khi tổng kết điểm luyện câu (`SentencePracticeView.jsx` dòng 490):** Biến không tồn tại khiến mọi phiên luyện câu đều nhảy vào `catch`, làm mất việc gửi `progressApi.logPractice`, mất thông báo kết quả câu và mất hiệu ứng pháo hoa. Đã sửa chuẩn thành `words.length * 3`.
3. **Lỗi sập HTTP 500 trên Backend AI khi dữ liệu mốc hỏng (`backend-ai/main.py`):** Mảng landmarks chứa `NaN`/`Inf` hoặc sai chiều kích thước `(T, 33, 3)` trước đây gây `IndexError` / `ValueError`, và chuỗi toàn `0` (camera tối đen) không bị chặn ở đầu vào. Đã bổ sung làm sạch `np.nan_to_num`, kiểm tra kích thước shape, chặn ngưỡng tối thiểu `>= 3` frame có tay và thêm phản hồi chẩn đoán ngồi quá gần / quá xa / mờ rớt khung hình.
4. **Lỗi vòng lặp `requestAnimationFrame` crash khi không cấp phát được 2D Context (`CanvasSkeleton.jsx`):** Thiếu kiểm tra `if (!ctx) return;` sau `canvas.getContext('2d')` gây lỗi `TypeError` lặp vô hạn trên môi trường hạn chế canvas. Đã thêm guard an toàn.
5. **Cảnh báo thuộc tính React DOM không hợp lệ (`PostCommunityWordModal.jsx`):** Thuộc tính `flexShrink={0}` truyền trực tiếp lên icon `<AlertCircle>` thay vì `style={{ flexShrink: 0 }}`. Đã chuẩn hóa sạch cảnh báo.
