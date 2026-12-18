"""
Cấu hình trung tâm, Topology đồ thị khung xương 50 nút (ST-GCN) và
tập điểm mốc FaceMesh 34 điểm cho biểu cảm ngữ pháp phi thủ ngữ (NMM).
"""

import os
from pathlib import Path
import numpy as np

# ============================================================================
# 1. ĐƯỜNG DẪN DỮ LIỆU (Đọc trực tiếp từ thư mục cục bộ, không copy 4.364 video)
# ============================================================================
V2_DIR = Path(__file__).resolve().parent
BACKEND_AI_DIR = V2_DIR.parent
PROJECT_ROOT = BACKEND_AI_DIR.parent

DEFAULT_VIDEOS_DIR = r"C:\Users\green\Videos\DanhMucNNKH\videos"
DEFAULT_MAPPING_CSV = r"C:\Users\green\Videos\DanhMucNNKH\mapping.csv"

DANHMUC_VIDEOS_DIR = Path(os.environ.get("SIGNLINGO_V2_VIDEOS_DIR", DEFAULT_VIDEOS_DIR))
DANHMUC_MAPPING_CSV = Path(os.environ.get("SIGNLINGO_V2_MAPPING_CSV", DEFAULT_MAPPING_CSV))
HOLISTIC_TASK_PATH = Path(
    os.environ.get(
        "SIGNLINGO_HOLISTIC_TASK",
        str(BACKEND_AI_DIR / "holistic_landmarker.task"),
    )
)

FEATURES_DIR = V2_DIR / "features"
THUMBS_CACHE_DIR = V2_DIR / "thumbs_cache"
WEIGHTS_DIR = V2_DIR / "weights"
CATALOG_JSON_PATH = V2_DIR / "catalog_v2.json"
MODEL_WEIGHTS_NPZ = WEIGHTS_DIR / "stgcn_transformer_v2.npz"
MODEL_WEIGHTS_PT = WEIGHTS_DIR / "stgcn_transformer_v2.pt"

# ============================================================================
# 2. DANH MỤC 21 CHỦ ĐỀ NGỮ NGHĨA CHUẨN HÓA (Đồng bộ với DANHMUC_NNKH_VOCABULARY.md)
# ============================================================================
TOPICS_V2 = [
    {"code": "T01", "label": "Chữ cái & Dấu thanh", "en": "Alphabet & Tone Marks"},
    {"code": "T02", "label": "Số đếm, Toán học & Đo lường", "en": "Numbers, Math & Measurement"},
    {"code": "T03", "label": "Chào hỏi, Giao tiếp & Ngữ pháp", "en": "Greetings, Communication & Grammar"},
    {"code": "T04", "label": "Con người, Gia đình & Xã hội", "en": "People, Family & Social Relations"},
    {"code": "T05", "label": "Cơ thể, Sức khỏe & Y tế", "en": "Body, Health & Medicine"},
    {"code": "T06", "label": "Ẩm thực, Thực phẩm & Đồ uống", "en": "Food, Cooking & Beverages"},
    {"code": "T07", "label": "Quần áo & Đồ dùng cá nhân", "en": "Clothing & Personal Items"},
    {"code": "T08", "label": "Nhà cửa, Nội thất & Sinh hoạt", "en": "Home, Furniture & Daily Living"},
    {"code": "T09", "label": "Giáo dục, Trường học & Khoa học", "en": "Education, School & Science"},
    {"code": "T10", "label": "Nghề nghiệp, Lao động & Kinh tế", "en": "Jobs, Work & Economy"},
    {"code": "T11", "label": "Giao thông & Công nghệ – Truyền thông", "en": "Transport, Vehicles & Technology"},
    {"code": "T12", "label": "Địa lý, Quốc gia, Địa danh & Du lịch", "en": "Geography, Countries & Places"},
    {"code": "T13", "label": "Thiên nhiên, Thời tiết & Môi trường", "en": "Nature, Weather & Environment"},
    {"code": "T14", "label": "Động vật", "en": "Animals"},
    {"code": "T15", "label": "Thực vật & Nông lâm nghiệp", "en": "Plants & Forestry"},
    {"code": "T16", "label": "Thời gian, Lịch biểu & Lễ hội", "en": "Time, Calendar & Holidays"},
    {"code": "T17", "label": "Thể thao, Nghệ thuật & Giải trí", "en": "Sports, Arts & Entertainment"},
    {"code": "T18", "label": "Xã hội, Pháp luật, Tôn giáo & Cộng đồng Điếc", "en": "Society, Law, Religion & Deaf Community"},
    {"code": "T19", "label": "Cảm xúc, Tính cách & Tâm lý", "en": "Emotions, Personality & Mental States"},
    {"code": "T20", "label": "Màu sắc, Hình dạng & Tính chất", "en": "Colors, Shapes & Properties"},
    {"code": "T21", "label": "Hành động, Vận động & Tương tác", "en": "General Actions & Movements"},
]
TOPIC_LABEL_MAP = {t["code"]: t["label"] for t in TOPICS_V2}

# ============================================================================
# 3. TOPOLOGY ĐỒ THỊ KHUNG XƯƠNG 50 NÚT CHO ST-GCN (V = 50)
#    0..7  : 8 khớp thân trên [Nose(0), L_Sh(11), R_Sh(12), L_Elb(13), R_Elb(14),
#                              L_Wri(15), R_Wri(16), NeckCenter(virtual)]
#    8..28 : 21 khớp tay trái (MediaPipe Left Hand 0..20)
#    29..49: 21 khớp tay phải (MediaPipe Right Hand 0..20)
# ============================================================================
NUM_SKELETON_NODES = 50
TARGET_SEQ_LEN = 32  # Độ dài chuỗi chuẩn hóa cho ST-GCN + Temporal Transformer

POSE_SELECT_INDICES = [0, 11, 12, 13, 14, 15, 16]  # 7 khớp thật + nút 7 = trung điểm vai

# Khớp cha (hướng tâm về nút gốc 7 = NeckCenter) cho phép tính Bone Vectors & ST-GCN 3-partition
SKELETON_PARENTS = [
    # 0..7: Upper body (root = 7)
    7,  # 0: Nose -> Neck
    7,  # 1: L_Shoulder -> Neck
    7,  # 2: R_Shoulder -> Neck
    1,  # 3: L_Elbow -> L_Shoulder
    2,  # 4: R_Elbow -> R_Shoulder
    3,  # 5: L_Wrist -> L_Elbow
    4,  # 6: R_Wrist -> R_Elbow
    7,  # 7: NeckCenter (Root)
    # 8..28: Left Hand (offset 8; wrist 8 -> L_Wrist 5)
    5,  8,  9, 10, 11,      # Wrist + Thumb (8..12)
    8, 13, 14, 15,          # Index (13..16)
    8, 17, 18, 19,          # Middle (17..20)
    8, 21, 22, 23,          # Ring (21..24)
    8, 25, 26, 27,          # Pinky (25..28)
    # 29..49: Right Hand (offset 29; wrist 29 -> R_Wrist 6)
    6, 29, 30, 31, 32,      # Wrist + Thumb (29..33)
    29, 34, 35, 36,         # Index (34..37)
    29, 38, 39, 40,         # Middle (38..41)
    29, 42, 43, 44,         # Ring (42..45)
    29, 46, 47, 48,         # Pinky (46..49)
]

# Liên kết ngang trong lòng bàn tay & cầu nối 2 vai tăng khả năng truyền tin đồ thị
PALM_CROSS_EDGES = [
    (1, 2),             # Left Shoulder <-> Right Shoulder
    (13, 17), (17, 21), (21, 25),   # Left palm knuckles
    (34, 38), (38, 42), (42, 46),   # Right palm knuckles
]

# Chuỗi xương từng ngón (trong hệ cục bộ 0..20 của mỗi bàn tay)
HAND_FINGER_CHAINS = {
    "Ngón cái": [0, 1, 2, 3, 4],
    "Ngón trỏ": [0, 5, 6, 7, 8],
    "Ngón giữa": [0, 9, 10, 11, 12],
    "Ngón áp út": [0, 13, 14, 15, 16],
    "Ngón út": [0, 17, 18, 19, 20],
}


def build_stgcn_adjacency() -> np.ndarray:
    """
    Xây dựng Ma trận kề 3 phân vùng (Spatial Configuration Partitioning - Yan et al., ST-GCN):
      - A[0]: Tự vòng (Root / Self-connection)
      - A[1]: Hướng tâm (Centripetal: con -> cha)
      - A[2]: Ly tâm (Centrifugal: cha -> con + khớp ngang lòng bàn tay)
    Trả về mảng float32 shape (3, 50, 50) đã chuẩn hóa hàng D^{-1} A.
    """
    V = NUM_SKELETON_NODES
    A_self = np.eye(V, dtype=np.float32)
    A_in = np.zeros((V, V), dtype=np.float32)
    A_out = np.zeros((V, V), dtype=np.float32)

    for child, parent in enumerate(SKELETON_PARENTS):
        if child == parent:
            continue
        A_in[child, parent] = 1.0
        A_out[parent, child] = 1.0

    for u, v in PALM_CROSS_EDGES:
        A_out[u, v] = 0.5
        A_out[v, u] = 0.5

    def row_normalize(mat: np.ndarray) -> np.ndarray:
        deg = mat.sum(axis=1, keepdims=True)
        deg = np.where(deg > 1e-6, deg, 1.0)
        return (mat / deg).astype(np.float32)

    return np.stack([A_self, row_normalize(A_in), row_normalize(A_out)], axis=0)


# ============================================================================
# 4. TẬP 34 ĐIỂM MỐC FACEMESH CHO BIỂU CẢM NGỮ PHÁP PHI THỦ NGỮ (NMM)
#    Tất cả chỉ số đều < 468 -> Tương thích 100% giữa Python HolisticLandmarker (478)
#    và trình duyệt @mediapipe/holistic (468).
# ============================================================================
FACE_NMM_INDICES = [
    # Lông mày trái (5 điểm): local 0..4
    70, 63, 105, 66, 107,
    # Lông mày phải (5 điểm): local 5..9
    336, 296, 334, 293, 300,
    # Mắt trái (6 điểm): local 10..15 [outer, top1, top2, inner, bot2, bot1]
    33, 160, 158, 133, 153, 144,
    # Mắt phải (6 điểm): local 16..21 [inner, top1, top2, outer, bot2, bot1]
    362, 385, 387, 263, 373, 380,
    # Miệng ngoài & trong (8 điểm): local 22..29
    # [left_corner, right_corner, inner_top, inner_bot, inner_left, inner_right, outer_top, outer_bot]
    61, 291, 13, 14, 78, 308, 0, 17,
    # Khung định vị góc đầu 3D (4 điểm): local 30..33 [nose_tip, chin, left_cheek, right_cheek]
    1, 152, 234, 454,
]

NUM_FACE_NMM_POINTS = len(FACE_NMM_INDICES)  # 34
NUM_FACE_NMM_FEATURES = 12  # 12 đặc trưng ngữ pháp phi thủ ngữ bất biến tỷ lệ

FACE_NMM_FEATURE_NAMES = [
    "left_brow_raise",    # 0: Độ nhướn lông mày trái
    "right_brow_raise",   # 1: Độ nhướn lông mày phải
    "brow_furrow",        # 2: Độ nhíu giữa 2 đầu chân mày
    "left_eye_ear",       # 3: Độ mở mắt trái (Eye Aspect Ratio)
    "right_eye_ear",      # 4: Độ mở mắt phải (Eye Aspect Ratio)
    "mouth_mar",          # 5: Độ mở khẩu hình miệng (Mouth Aspect Ratio)
    "mouth_width",        # 6: Độ kéo ngang / chu môi
    "mouth_smile",        # 7: Độ cong khóe miệng (vui / buồn / trung tính)
    "head_yaw",           # 8: Góc xoay đầu trái-phải (lắc đầu phủ định)
    "head_pitch",         # 9: Góc gật / ngẩng đầu (khẳng định / nhấn mạnh)
    "head_roll",          # 10: Góc nghiêng đầu (ngữ pháp câu hỏi)
    "face_presence",      # 11: Tín hiệu hiện diện khuôn mặt hợp lệ
]
