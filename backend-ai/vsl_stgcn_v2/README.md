# Signlingo AI V2 — ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM

> Thư mục thuật toán mới hoàn toàn tách biệt với thuật toán VSL400 V1 (`backend-ai/main.py`) phục vụ so sánh trực tiếp hiệu năng, độ chính xác chuyển động và đánh giá biểu cảm phi thủ ngữ trên bộ dữ liệu chuẩn **DanhMucNNKH (3.324 khái niệm / 4.364 video Bắc–Trung–Nam)**.

## 1. Cấu trúc tệp trong thư mục riêng `backend-ai/vsl_stgcn_v2/`

| Tệp | Vai trò |
| :--- | :--- |
| `config.py` | Cấu hình đường dẫn cục bộ (`C:\Users\green\Videos\DanhMucNNKH\videos`), 21 chủ đề ngữ nghĩa, topology đồ thị 50 nút và 34 điểm mốc FaceMesh NMM. |
| `preprocessing.py` | Tối ưu bắt chuyển động: nội suy mất tín hiệu ngắn ($\le 3$ frame), bộ lọc thích ứng **One-Euro Filter**, chuẩn hóa 3D thân trên, **Kinetic Energy Stroke Phase Trimming**, trích xuất 12 đặc trưng FaceMesh NMM + tensor đa dòng 12 kênh (`Joint + Bone + Velocity + Acceleration`). |
| `stgcn_transformer.py` | Kiến trúc mạng **Dual-Backend** (PyTorch `VSLSTGCNTransformerTorch` cho huấn luyện & Pure-NumPy `VSLSTGCNTransformerNumpy` suy luận $<12\text{ms}$ trên CPU với độ lệch toán học $<10^{-4}$). |
| `scoring.py` | Thuật toán chấm điểm 4 trục tách biệt hoàn toàn với V1 + chốt chặn chống chấm đậu oan + phát hiện lệch tay chủ đạo + nhận xét từng ngón & 4 cụm biểu cảm khuôn mặt. |
| `extract_all_danhmuc.py` | Pipeline trích xuất đa tiến trình cho toàn bộ 4.364 video (tự khử 366 video trùng MD5, hỗ trợ resume tự động, sinh `catalog_v2.json` và `features/*.npz`). |
| `train_stgcn_v2.py` | Huấn luyện Contrastive Metric Learning (Symmetric InfoNCE) trên tập đặc trưng đã trích xuất và xuất trọng số sang `weights/stgcn_transformer_v2.npz`. |
| `router.py` | FastAPI Router gắn dưới tiền tố `/api/v2/*` (catalog phân trang, tìm tiếng Việt không dấu, HTTP Range 206 streaming trực tiếp từ ổ cứng cục bộ, thumbnail cache, chấm điểm `/api/v2/evaluate`). |
| `test_vsl_v2.py` | Bộ kiểm thử tự động kiểm chứng cấu trúc đồ thị, tiền xử lý, suy luận mạng, chấm điểm 4 trục, API V2 và không gây hồi quy cho V1. |

## 2. So sánh kiến trúc V1 (VSL400) vs V2 (DanhMucNNKH)

| Tiêu chí | Thuật toán V1 (`main.py` — VSL400) | Thuật toán V2 (`vsl_stgcn_v2/` — DanhMucNNKH) |
| :--- | :--- | :--- |
| Bộ dữ liệu | 400 từ VSL400 | **3.324 khái niệm / 4.364 video** (21 chủ đề, đa phương ngữ `CHUNG/B/T/N`) |
| Đầu vào giải phẫu | 75 điểm Pose + 2 tay | **Đồ thị 50 nút (4 dòng: Joint, Bone, Velocity, Acceleration)** + **34 điểm FaceMesh (12 đặc trưng NMM + 12 delta)** |
| Khử nhiễu & Cắt pha | Lọc cơ bản theo khung hình | **One-Euro Adaptive Filter** + Nội suy mất tay ngắn + **Kinetic Energy Stroke Trimming** |
| Kiến trúc học sâu | FastDTW trên vector tọa độ | **ST-GCN (3 phân vùng + Edge Importance)** + **Cross-Modal Gated Fusion** + **Lightweight Temporal Transformer (2 layers, 4 heads)** |
| Biểu cảm phi thủ ngữ | Chưa đánh giá | **Chấm trực tiếp FaceMesh NMM**: Lông mày (nhướn/nhíu), Mắt (EAR), Khẩu hình miệng (MAR/cười), Góc đầu 3D (Yaw/Pitch/Roll) |
| API Endpoint | `/api/evaluate` | `/api/v2/evaluate`, `/api/v2/catalog`, `/api/v2/videos/{file}` |

## 3. Lệnh vận hành nhanh

```powershell
# 1. Trích xuất (hoặc tiếp tục resume) đặc trưng toàn bộ 4.364 video
.\backend-ai\venv\Scripts\python.exe backend-ai\vsl_stgcn_v2\extract_all_danhmuc.py --workers 4

# 2. Huấn luyện trọng số ST-GCN + Transformer (Contrastive Metric Learning trên PyTorch)
python backend-ai\vsl_stgcn_v2\train_stgcn_v2.py --epochs 8 --batch-size 64 --recompute-embeddings

# 3. Chạy kiểm thử tự động V2
.\backend-ai\venv\Scripts\python.exe -m pytest backend-ai\vsl_stgcn_v2\test_vsl_v2.py -v
```
