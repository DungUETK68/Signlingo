import json
import os
import re
import shutil
import tempfile
import threading
import time
import unicodedata
import urllib.request
from typing import List, Optional, Dict, Any
from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import BaseModel
from scipy.spatial.distance import euclidean
from fastdtw import fastdtw
import uvicorn

app = FastAPI(
    title="Signlingo AI Scoring Service",
    description="Backend API đánh giá cử chỉ Ngôn ngữ Ký hiệu chuẩn VSL",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Nạp khuôn mẫu chuẩn và metadata của thư viện VSL400 & các từ đóng góp mới
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(CURRENT_DIR, "models")
BENCHMARKS_DIR = os.path.join(MODELS_DIR, "benchmarks")
os.makedirs(BENCHMARKS_DIR, exist_ok=True)

BENCHMARK_CACHE = {}

def get_word_benchmark(word_slug: str):
    """Nạp benchmark động theo slug từ vựng (ưu tiên khớp chính xác, không cache nhầm fallback)"""
    clean_slug = (word_slug or "").lower().replace("-", "_").strip()

    if clean_slug in BENCHMARK_CACHE:
        return BENCHMARK_CACHE[clean_slug]

    if os.path.exists(BENCHMARKS_DIR):
        # 1. Khớp chính xác slug (chỉ cache khi khớp chính xác để từ mới trích xuất có hiệu lực ngay)
        if clean_slug:
            npy_path = os.path.join(BENCHMARKS_DIR, f"{clean_slug}_benchmark.npy")
            meta_path = os.path.join(BENCHMARKS_DIR, f"{clean_slug}_meta.json")
            if os.path.exists(npy_path) and os.path.exists(meta_path):
                try:
                    seq = np.load(npy_path)
                    with open(meta_path, "r", encoding="utf-8") as jf:
                        meta = json.load(jf)
                    BENCHMARK_CACHE[clean_slug] = (seq, meta)
                    return seq, meta
                except Exception as e:
                    print(f"Error loading {npy_path}: {e}")

        # 2. Thử tìm gần đúng (KHÔNG lưu vào cache để tránh đè lên benchmark thật sau khi trích xuất)
        all_npys = [f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")]
        for f in all_npys:
            base = f.replace("_benchmark.npy", "")
            if clean_slug and (clean_slug in base or base in clean_slug):
                try:
                    seq = np.load(os.path.join(BENCHMARKS_DIR, f))
                    meta_p = os.path.join(BENCHMARKS_DIR, f"{base}_meta.json")
                    meta = {}
                    if os.path.exists(meta_p):
                        with open(meta_p, "r", encoding="utf-8") as jf:
                            meta = json.load(jf)
                    return seq, meta
                except Exception:
                    pass

        # 3. Fallback lấy benchmark đầu tiên có sẵn trong thư mục
        if all_npys:
            first_base = all_npys[0].replace("_benchmark.npy", "")
            try:
                seq = np.load(os.path.join(BENCHMARKS_DIR, all_npys[0]))
                meta_p = os.path.join(BENCHMARKS_DIR, f"{first_base}_meta.json")
                meta = {}
                if os.path.exists(meta_p):
                    with open(meta_p, "r", encoding="utf-8") as jf:
                        meta = json.load(jf)
                return seq, meta
            except Exception:
                pass

    return None, {}

# Chuỗi xương từng ngón tay theo MediaPipe (gốc khớp nối -> đầu ngón)
FINGER_CHAINS = {
    "Ngón cái": [0, 1, 2, 3, 4],
    "Ngón trỏ": [0, 5, 6, 7, 8],
    "Ngón giữa": [0, 9, 10, 11, 12],
    "Ngón áp út": [0, 13, 14, 15, 16],
    "Ngón út": [0, 17, 18, 19, 20]
}

class EvaluateRequest(BaseModel):
    landmarks: List[List[List[float]]]  # Shape: (M_frames, 75, 3)
    trim_to_ref_duration: Optional[bool] = False
    capture_duration_sec: Optional[float] = None

def normalize_spatial(sequence: np.ndarray) -> np.ndarray:
    """Chuẩn hóa tọa độ theo vai hoặc trọng tâm thân trên (kháng NaN/Inf và fallback khi khuất vai)"""
    clean_seq = np.nan_to_num(np.asarray(sequence, dtype=np.float32), nan=0.0, posinf=0.0, neginf=0.0)
    norm_seq = np.zeros_like(clean_seq)
    for t in range(clean_seq.shape[0]):
        frame = clean_seq[t]
        left_shoulder, right_shoulder = frame[11], frame[12]
        
        # Nếu phát hiện được 2 vai rõ ràng
        d_shoulder = np.linalg.norm(left_shoulder - right_shoulder)
        if d_shoulder > 0.08 and np.any(left_shoulder != 0) and np.any(right_shoulder != 0):
            p_center = (left_shoulder + right_shoulder) / 2.0
            scale = d_shoulder
        else:
            # Fallback nếu vai bị che khuất: sử dụng mũi hoặc ước tính chuẩn
            nose = frame[0]
            if np.any(nose != 0):
                p_center = nose + np.array([0.0, 0.25, 0.0], dtype=np.float32)
                scale = 0.35
            else:
                p_center = np.array([0.5, 0.5, 0.0], dtype=np.float32)
                scale = 0.35

        mask = np.any(frame != 0, axis=1)
        norm_seq[t, mask] = (frame[mask] - p_center) / scale
    return norm_seq

def extract_dominant_hand(seq: np.ndarray, hand_side: str) -> np.ndarray:
    """Lấy chuỗi 21 điểm của bàn tay (Trái: 33..54, Phải: 54..75)"""
    if hand_side == "left":
        return seq[:, 33:54, :]
    return seq[:, 54:75, :]

def get_finger_extension(hand: np.ndarray, chain: list) -> float:
    """Tính độ duỗi thẳng của ngón tay (tỷ lệ khoảng cách thẳng / độ dài các đốt)
    - 0.93 - 1.0: Ngón tay mở thẳng chuẩn (Open-B)
    - < 0.85: Ngón tay bị co gập hoặc quắp
    """
    p_mcp, p_tip = chain[1], chain[-1]
    if not np.any(hand[p_mcp] != 0) or not np.any(hand[p_tip] != 0):
        return 0.0
    direct = np.linalg.norm(hand[p_tip] - hand[p_mcp])
    total = sum(np.linalg.norm(hand[chain[i+1]] - hand[chain[i]]) for i in range(1, len(chain)-1))
    if total < 1e-4:
        return 0.0
    return float(min(1.0, max(0.0, direct / total)))

def count_macro_oscillations(signal: np.ndarray, min_amplitude: float = 0.08) -> int:
    """Đếm số lần đổi hướng chuyển động biên độ lớn để phát hiện hiện tượng vẫy tay lắc qua lắc lại"""
    turning_points = []
    direction = 0
    extreme_val = signal[0]
    for val in signal[1:]:
        diff = val - extreme_val
        if direction == 0:
            if abs(diff) >= min_amplitude:
                direction = 1 if diff > 0 else -1
                extreme_val = val
        elif direction == 1:
            if val > extreme_val:
                extreme_val = val
            elif extreme_val - val >= min_amplitude:
                turning_points.append(extreme_val)
                direction = -1
                extreme_val = val
        elif direction == -1:
            if val < extreme_val:
                extreme_val = val
            elif val - extreme_val >= min_amplitude:
                turning_points.append(extreme_val)
                direction = 1
                extreme_val = val
    return len(turning_points)

def detect_active_motion_range(hand_seq: np.ndarray, fps: float = 25.0):
    """
    Tự động phát hiện khoảng thời gian thực hiện cử chỉ [start_frame, end_frame].
    Dựa trên vận tốc cổ tay và chuyển động của các ngón tay.
    """
    T = len(hand_seq)
    if T < 5:
        return 0, max(0, T - 1), 0.0, round(max(0, T - 1) / max(1.0, fps), 2)

    wrist_pts = hand_seq[:, 0, :2]
    wrist_vel = np.zeros(T)
    for t in range(1, T):
        wrist_vel[t] = np.linalg.norm(wrist_pts[t] - wrist_pts[t-1])

    tip_indices = [4, 8, 12, 16, 20]
    finger_vel = np.zeros(T)
    for t in range(1, T):
        f_diff = sum(np.linalg.norm(hand_seq[t, tip] - hand_seq[t-1, tip]) for tip in tip_indices)
        finger_vel[t] = f_diff / 5.0

    motion_energy = wrist_vel * 1.5 + finger_vel
    window_size = 3
    smooth_energy = np.convolve(motion_energy, np.ones(window_size)/window_size, mode='same')

    base_thresh = float(np.mean(smooth_energy) + 0.25 * np.std(smooth_energy))
    active_thresh = max(0.012, base_thresh)

    active_frames = np.where(smooth_energy >= active_thresh)[0]
    if len(active_frames) == 0:
        valid_y = np.where(np.any(hand_seq != 0, axis=(1, 2)))[0]
        if len(valid_y) > 0:
            return int(valid_y[0]), int(valid_y[-1]), round(valid_y[0]/fps, 2), round(valid_y[-1]/fps, 2)
        return 0, T - 1, 0.0, round((T - 1)/fps, 2)

    start_frame = max(0, int(active_frames[0]) - 2)
    end_frame = min(T - 1, int(active_frames[-1]) + 2)

    start_sec = round(start_frame / fps, 2)
    end_sec = round(end_frame / fps, 2)
    return start_frame, end_frame, start_sec, end_sec

def process_evaluation(
    landmarks: List[List[List[float]]],
    word_slug: str = "",
    trim_to_ref_duration: bool = False,
    capture_duration_sec: Optional[float] = None,
) -> dict:
    clean_slug = (word_slug or "").lower().replace("-", "_").strip()
    ref_seq, meta = get_word_benchmark(clean_slug)
    word_display = meta.get("word", meta.get("gloss", clean_slug.capitalize() if clean_slug else "Từ vựng"))
    ref_fps = float(meta.get("fps", 25.0))
    if ref_fps <= 1.0 or ref_fps > 120.0:
        ref_fps = 25.0
    user_fps = 25.0

    if ref_seq is None or len(ref_seq) == 0:
        return {
            "word": word_display,
            "word_slug": clean_slug,
            "overall_score": 0.0,
            "passed": False,
            "dtw_score": 0.0,
            "angle_score": 0.0,
            "position_score": 0.0,
            "user_action_start_sec": 0.0,
            "ref_action_start_sec": 0.0,
            "time_offset_sec": 0.0,
            "bad_joints": [],
            "feedbacks": ["Chưa tìm thấy dữ liệu mẫu benchmark cho từ vựng này. Vui lòng chọn từ có sẵn trong từ điển!"],
        }

    try:
        usr_raw = np.array(landmarks, dtype=np.float32)
    except (ValueError, TypeError):
        usr_raw = np.zeros((0,), dtype=np.float32)

    if usr_raw.ndim != 3 or usr_raw.shape[1] != 75 or usr_raw.shape[2] < 2:
        return {
            "word": word_display,
            "word_slug": clean_slug,
            "overall_score": 0.0,
            "passed": False,
            "dtw_score": 0.0,
            "angle_score": 0.0,
            "position_score": 0.0,
            "user_action_start_sec": 0.0,
            "ref_action_start_sec": 0.0,
            "time_offset_sec": 0.0,
            "bad_joints": list(range(21)),
            "feedbacks": ["Dữ liệu khung xương không hợp lệ hoặc không đủ 75 điểm mốc chuẩn. Hãy thử lại!"],
        }

    if usr_raw.shape[2] == 2:
        usr_raw = np.concatenate([usr_raw, np.zeros((usr_raw.shape[0], 75, 1), dtype=np.float32)], axis=2)

    usr_raw = np.nan_to_num(usr_raw, nan=0.0, posinf=0.0, neginf=0.0)

    if usr_raw.shape[0] < 5:
        return {
            "word": word_display,
            "word_slug": clean_slug,
            "overall_score": 0.0,
            "passed": False,
            "dtw_score": 0.0,
            "angle_score": 0.0,
            "position_score": 0.0,
            "user_action_start_sec": 0.0,
            "ref_action_start_sec": 0.0,
            "time_offset_sec": 0.0,
            "bad_joints": list(range(21)),
            "feedbacks": ["Chưa nhận diện đủ chuyển động tay. Hãy đưa bàn tay vào khung hình!"],
        }

    # Cắt cân bằng đầu & cuối cho chế độ Thử thách 5 giây để khớp đúng độ dài video mẫu
    trimmed_info = None
    ref_duration_sec = round(len(ref_seq) / ref_fps, 2)
    if trim_to_ref_duration:
        cap_dur = float(capture_duration_sec) if (capture_duration_sec and capture_duration_sec > 0) else 5.0
        orig_len = int(usr_raw.shape[0])
        user_fps = max(5.0, orig_len / cap_dur)

        if cap_dur > ref_duration_sec and orig_len > 5:
            keep_ratio = max(0.1, min(1.0, ref_duration_sec / cap_dur))
            keep_frames = max(5, min(orig_len, int(round(orig_len * keep_ratio))))
            trim_total = orig_len - keep_frames
            trim_start = trim_total // 2
            trim_end = trim_total - trim_start
            usr_raw = usr_raw[trim_start : orig_len - trim_end]
            each_side_sec = round((cap_dur - ref_duration_sec) / 2.0, 2)
            window_start_sec = each_side_sec
            window_end_sec = round(each_side_sec + ref_duration_sec, 2)
        else:
            trim_start = 0
            trim_end = 0
            each_side_sec = 0.0
            window_start_sec = 0.0
            window_end_sec = round(cap_dur, 2)

        trimmed_info = {
            "applied": True,
            "capture_duration_sec": round(cap_dur, 2),
            "ref_duration_sec": ref_duration_sec,
            "trim_each_side_sec": each_side_sec,
            "window_start_sec": window_start_sec,
            "window_end_sec": window_end_sec,
            "original_frames": orig_len,
            "trimmed_frames": int(usr_raw.shape[0]),
            "trim_start_frames": int(trim_start),
            "trim_end_frames": int(trim_end),
        }

    # Đánh giá sơ bộ chất lượng khung hình (ánh sáng, khoảng cách ngồi, độ đầy đủ vai/tay)
    raw_shoulder_dists = []
    shoulders_visible_count = 0
    for t in range(usr_raw.shape[0]):
        ls, rs = usr_raw[t, 11], usr_raw[t, 12]
        if np.any(ls != 0) and np.any(rs != 0):
            shoulders_visible_count += 1
            raw_shoulder_dists.append(float(np.linalg.norm(ls - rs)))
    shoulders_visible_ratio = shoulders_visible_count / max(1, usr_raw.shape[0])
    avg_shoulder_dist = float(np.mean(raw_shoulder_dists)) if raw_shoulder_dists else 0.0

    usr_seq = normalize_spatial(usr_raw)
    usr_pose = usr_seq[:, :33, :]
    T_u = len(usr_seq)

    # 1. Nhận diện tay hoạt động chính & cử động 2 tay của người học
    u_lh_valid = [t for t in range(T_u) if np.any(usr_seq[t, 33:54] != 0)]
    u_rh_valid = [t for t in range(T_u) if np.any(usr_seq[t, 54:75] != 0)]

    if len(u_lh_valid) < 3 and len(u_rh_valid) < 3:
        no_hand_resp = {
            "word": word_display,
            "word_slug": clean_slug,
            "overall_score": 0.0,
            "passed": False,
            "dtw_score": 0.0,
            "angle_score": 0.0,
            "position_score": 0.0,
            "user_action_start_sec": 0.0,
            "ref_action_start_sec": 0.0,
            "time_offset_sec": 0.0,
            "bad_joints": list(range(21)),
            "feedbacks": [
                "Không phát hiện cử chỉ bàn tay hợp lệ trong khung thời gian đánh giá. Hãy đưa tay vào khung hình và thực hiện ký hiệu ở giữa khoảng 5 giây!"
                if trim_to_ref_duration
                else "Không phát hiện bàn tay trong khung hình (camera có thể bị tối, mờ hoặc tay nằm ngoài vùng quan sát). Hãy điều chỉnh ánh sáng và đưa tay vào giữa camera!"
            ],
        }
        if trimmed_info is not None:
            no_hand_resp["trimmed_info"] = trimmed_info
        return no_hand_resp

    u_lh_disp = float(np.max([np.linalg.norm(usr_seq[t, 33, :2] - usr_seq[u_lh_valid[0], 33, :2]) for t in u_lh_valid])) if len(u_lh_valid) > 1 else 0.0
    u_rh_disp = float(np.max([np.linalg.norm(usr_seq[t, 54, :2] - usr_seq[u_rh_valid[0], 54, :2]) for t in u_rh_valid])) if len(u_rh_valid) > 1 else 0.0

    u_is_two_handed = u_lh_disp >= 0.50 and u_rh_disp >= 0.50
    u_side = "right" if u_rh_disp >= u_lh_disp else "left"
    u_hand_seq = extract_dominant_hand(usr_seq, u_side).copy()

    # Active gesture segmentation của người học
    wrists_y = u_hand_seq[:, 0, 1]
    valid_frames = np.where(np.any(u_hand_seq != 0, axis=(1, 2)))[0]
    if len(valid_frames) >= 5:
        sub_y = wrists_y[valid_frames]
        min_y = np.min(sub_y)
        max_y = np.max(sub_y)
        y_thresh = min_y + 0.60 * (max_y - min_y) if (max_y - min_y) > 0.15 else max_y + 0.1
        active_indices = [idx for idx in valid_frames if wrists_y[idx] <= y_thresh]
        if len(active_indices) < 3: active_indices = valid_frames
    else:
        active_indices = valid_frames if len(valid_frames) > 0 else list(range(T_u))

    active_u_hand = u_hand_seq[active_indices]
    active_u_pose = usr_pose[active_indices]

    # 2. Phân tích đặc trưng của khuôn mẫu chuẩn (Benchmark Reference)
    ref_norm = normalize_spatial(ref_seq)
    T_r = len(ref_norm)
    r_lh_valid = [t for t in range(T_r) if np.any(ref_norm[t, 33:54] != 0)]
    r_rh_valid = [t for t in range(T_r) if np.any(ref_norm[t, 54:75] != 0)]

    r_lh_disp = float(np.max([np.linalg.norm(ref_norm[t, 33, :2] - ref_norm[r_lh_valid[0], 33, :2]) for t in r_lh_valid])) if len(r_lh_valid) > 1 else 0.0
    r_rh_disp = float(np.max([np.linalg.norm(ref_norm[t, 54, :2] - ref_norm[r_rh_valid[0], 54, :2]) for t in r_rh_valid])) if len(r_rh_valid) > 1 else 0.0

    r_is_two_handed = r_lh_disp >= 0.70 and r_rh_disp >= 0.70
    r_side = "right" if r_rh_disp >= r_lh_disp else "left"

    r_hand_seq = extract_dominant_hand(ref_norm, r_side)
    r_wrists_y = r_hand_seq[:, 0, 1]
    r_valid_frames = np.where(np.any(r_hand_seq != 0, axis=(1, 2)))[0]
    if len(r_valid_frames) >= 5:
        r_sub_y = r_wrists_y[r_valid_frames]
        r_min_y = np.min(r_sub_y)
        r_max_y = np.max(r_sub_y)
        r_thresh_y = r_min_y + 0.60 * (r_max_y - r_min_y) if (r_max_y - r_min_y) > 0.15 else r_max_y + 0.1
        r_active_idx = [idx for idx in r_valid_frames if r_wrists_y[idx] <= r_thresh_y]
        if len(r_active_idx) < 3: r_active_idx = r_valid_frames
    else:
        r_active_idx = r_valid_frames if len(r_valid_frames) > 0 else list(range(T_r))

    active_r_hand = r_hand_seq[r_active_idx]

    # Tính thời gian bắt đầu hành động cho Tua lại so sánh (FastDTW Synchronization)
    u_start, u_end, user_action_start_sec, user_action_end_sec = detect_active_motion_range(u_hand_seq, fps=user_fps)
    r_start, r_end, ref_action_start_sec, ref_action_end_sec = detect_active_motion_range(r_hand_seq, fps=ref_fps)
    time_offset_sec = round(user_action_start_sec - ref_action_start_sec, 2)

    feedbacks = []
    bad_joints = []

    # =========================================================================
    # 3. ĐÁNH GIÁ CỬ CHỈ DỰA TRÊN KHUÔN MẪU CHUẨN CỦA TỪ ĐÓ (VSL400 BENCHMARK)
    # =========================================================================
    # 1. So khớp hình thái bàn tay (Handshape / Finger Extensions)
    finger_scores = {}
    for f_name, chain in FINGER_CHAINS.items():
        u_exts = [get_finger_extension(h, chain) for h in active_u_hand if np.any(h != 0)]
        r_exts = [get_finger_extension(h, chain) for h in active_r_hand if np.any(h != 0)]
        u_avg = float(np.mean(u_exts)) if u_exts else 0.5
        r_avg = float(np.mean(r_exts)) if r_exts else 0.85
        diff = abs(u_avg - r_avg)
        if diff <= 0.14:
            sc = 90.0 + (0.14 - diff) / 0.14 * 10.0
        elif diff <= 0.24:
            sc = 72.0 + (0.24 - diff) / 0.10 * 17.0
        elif diff <= 0.36:
            sc = 45.0 + (0.36 - diff) / 0.12 * 26.0
        else:
            sc = max(10.0, 45.0 - (diff - 0.36) * 70.0)
        sc = min(100.0, round(sc, 1))
        finger_scores[f_name] = sc
        if sc < 75.0:
            bad_joints.extend(chain[1:])
            feedbacks.append(f"{f_name} tư thế ngón tay chưa khớp mẫu từ '{word_display}' ({sc}%)")

    angle_score = round(float(np.mean(list(finger_scores.values()))), 1)

    # 2. Vị trí không gian của bàn tay (Hand Location Euclidean Distance)
    # Đồng bộ trục x nếu người học thực hiện bằng tay trái
    u_hand_eval = active_u_hand.copy()
    if u_side != r_side:
        u_hand_eval[:, :, 0] = -u_hand_eval[:, :, 0]

    u_loc = np.mean(u_hand_eval[:, 0, :2], axis=0) if len(u_hand_eval) > 0 else np.array([0.0, 0.0])
    r_loc = np.mean(active_r_hand[:, 0, :2], axis=0) if len(active_r_hand) > 0 else np.array([0.0, 0.0])
    dist_loc = float(np.linalg.norm(u_loc - r_loc))

    if dist_loc <= 0.15:
        loc_score = 90.0 + (0.15 - dist_loc) / 0.15 * 10.0
    elif dist_loc <= 0.26:
        loc_score = 70.0 + (0.26 - dist_loc) / 0.11 * 19.0
        feedbacks.append(f"Vị trí bàn tay hơi lệch so với mẫu cử chỉ '{word_display}'")
    elif dist_loc <= 0.40:
        loc_score = 35.0 + (0.40 - dist_loc) / 0.14 * 34.0
        feedbacks.append(f"Vị trí đặt tay chưa đúng khu vực cử chỉ của từ '{word_display}'")
    else:
        loc_score = max(10.0, 30.0 - (dist_loc - 0.40) * 50.0)
        feedbacks.append(f"Sai vị trí: cử chỉ '{word_display}' cần thực hiện đúng vị trí mẫu.")

    # Kiểm tra hai tay nếu từ vựng yêu cầu 2 tay
    if r_is_two_handed and not u_is_two_handed:
        loc_score = max(15.0, loc_score - 30.0)
        feedbacks.append(f"Ký hiệu '{word_display}' yêu cầu thực hiện bằng CẢ 2 BÀN TAY!")

    # 3. Quỹ đạo chuyển động (Movement Trajectory / Stroke)
    u_stroke_vec = u_hand_eval[-1, 0, :2] - u_hand_eval[0, 0, :2] if len(u_hand_eval) >= 2 else np.array([0.0, 0.0])
    r_stroke_vec = active_r_hand[-1, 0, :2] - active_r_hand[0, 0, :2] if len(active_r_hand) >= 2 else np.array([0.0, 0.0])

    u_mag = float(np.linalg.norm(u_stroke_vec))
    r_mag = float(np.linalg.norm(r_stroke_vec))

    if r_mag >= 0.10 and u_mag >= 0.08:
        cos_sim = float(np.dot(u_stroke_vec, r_stroke_vec) / (u_mag * r_mag + 1e-6))
        if cos_sim >= 0.70:
            m_score = 90.0 + min(10.0, (cos_sim - 0.70) / 0.30 * 10.0)
        elif cos_sim >= 0.20:
            m_score = 65.0 + (cos_sim - 0.20) / 0.50 * 24.0
            feedbacks.append(f"Hướng di chuyển tay hơi lệch so với cử chỉ '{word_display}'")
        else:
            m_score = 30.0
            feedbacks.append(f"Hướng chuyển động của tay đi ngược hoặc sai hướng mẫu của từ '{word_display}'")
    else:
        m_score = 85.0 if abs(u_mag - r_mag) < 0.18 else 50.0

    position_score = min(100.0, round(0.60 * loc_score + 0.40 * m_score, 1))
    overall_score = min(100.0, round(0.40 * angle_score + 0.60 * position_score, 1))

    passed = overall_score >= 80.0
    if not passed:
        dominant_valid_count = len(u_rh_valid) if u_side == "right" else len(u_lh_valid)
        hand_drop_ratio = 1.0 - (dominant_valid_count / max(1, T_u))
        if shoulders_visible_ratio < 0.3:
            feedbacks.append("Khung hình chưa thấy rõ hai vai (bạn có thể đang ngồi quá gần hoặc lệch camera). Hãy ngồi chính giữa và lùi nhẹ ra sau.")
        elif avg_shoulder_dist > 0 and avg_shoulder_dist < 0.10:
            feedbacks.append("Bạn đang ngồi khá xa camera khiến khung xương bàn tay bị nhỏ. Hãy tiến lại gần hơn để AI nhận diện rõ ngón tay.")
        if hand_drop_ratio > 0.45:
            feedbacks.append("Tín hiệu khung xương tay bị ngắt quãng (camera có thể bị mờ, thiếu sáng hoặc rung giật). Hãy đảm bảo đủ ánh sáng và giữ máy ổn định.")

    if not feedbacks and passed:
        feedbacks.append(f"Tuyệt vời! Cử chỉ '{word_display}' của bạn rất chuẩn xác.")

    result_payload = {
        "word": word_display,
        "word_slug": clean_slug,
        "overall_score": overall_score,
        "passed": passed,
        "dtw_score": overall_score,
        "angle_score": angle_score,
        "position_score": position_score,
        "user_action_start_sec": user_action_start_sec,
        "ref_action_start_sec": ref_action_start_sec,
        "time_offset_sec": time_offset_sec,
        "finger_details": finger_scores,
        "bad_joints": sorted(list(set(bad_joints))),
        "feedbacks": feedbacks,
    }
    if trimmed_info is not None:
        result_payload["trimmed_info"] = trimmed_info
    return result_payload

@app.post("/api/evaluate/{word_slug}")
def evaluate_word(word_slug: str, req: EvaluateRequest):
    return process_evaluation(
        req.landmarks,
        word_slug=word_slug,
        trim_to_ref_duration=bool(req.trim_to_ref_duration),
        capture_duration_sec=req.capture_duration_sec,
    )

@app.get("/api/benchmarks")
def list_benchmarks():
    """Danh sách các benchmark từ vựng VSL400 sẵn sàng chấm điểm"""
    benchmarks = []
    if os.path.exists(BENCHMARKS_DIR):
        for f in sorted(os.listdir(BENCHMARKS_DIR)):
            if f.endswith("_meta.json"):
                try:
                    with open(os.path.join(BENCHMARKS_DIR, f), "r", encoding="utf-8") as jf:
                        benchmarks.append(json.load(jf))
                except Exception:
                    pass
    return {"total": len(benchmarks), "benchmarks": benchmarks}

@app.get("/")
def root():
    benchmarks_count = len([f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")]) if os.path.exists(BENCHMARKS_DIR) else 0
    return {
        "app": "Signlingo AI Scoring Service",
        "status": "online",
        "dataset": "VSL400",
        "benchmarks_loaded": benchmarks_count,
        "passing_threshold": 80.0,
        "endpoints": ["/api/evaluate/{word_slug}", "/api/benchmarks"]
    }

@app.get("/api/health")
def health():
    benchmarks_count = len([f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")]) if os.path.exists(BENCHMARKS_DIR) else 0
    return {
        "status": "healthy",
        "service": "signlingo-backend-ai",
        "dataset": "VSL400",
        "benchmarks": benchmarks_count,
        "passing_threshold": 80.0
    }

DATA_DIR = os.path.join(CURRENT_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
CUSTOM_WORDS_FILE = os.path.join(DATA_DIR, "custom_words.json")


def _resolve_uploads_dir() -> str:
    env_dir = os.environ.get("UPLOADS_DIR")
    if env_dir:
        os.makedirs(env_dir, exist_ok=True)
        return os.path.abspath(env_dir)
    docker_dir = os.path.join(CURRENT_DIR, "frontend_uploads")
    if os.path.isdir(docker_dir):
        return os.path.abspath(docker_dir)
    local_dir = os.path.abspath(os.path.join(CURRENT_DIR, "..", "frontend", "public", "uploads"))
    os.makedirs(local_dir, exist_ok=True)
    return local_dir


def _resolve_vsl400_videos_dir() -> str:
    env_dir = os.environ.get("VSL400_VIDEOS_DIR")
    if env_dir and os.path.isdir(env_dir):
        return os.path.abspath(env_dir)
    docker_dir = os.path.join(CURRENT_DIR, "vsl400_videos")
    if os.path.isdir(docker_dir):
        return os.path.abspath(docker_dir)
    return os.path.abspath(os.path.join(CURRENT_DIR, "..", "frontend", "public", "vsl400_videos"))


FRONTEND_UPLOADS_DIR = _resolve_uploads_dir()
VSL400_VIDEOS_DIR = _resolve_vsl400_videos_dir()
CORE_API_URL = os.environ.get("CORE_API_URL", "http://backend-core:3000/api").rstrip("/")

# Phục vụ trực tiếp thư mục uploads từ FastAPI như lớp dự phòng song song với Nginx
app.mount("/uploads", StaticFiles(directory=FRONTEND_UPLOADS_DIR), name="uploads")
app.mount("/api/uploads", StaticFiles(directory=FRONTEND_UPLOADS_DIR), name="api_uploads")

HOLISTIC_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/"
    "holistic_landmarker/float16/latest/holistic_landmarker.task"
)
_EXTRACTOR_LOCK = threading.Lock()
_HOLISTIC_DETECTOR = None


def _normalize_slug(text: str) -> str:
    if not text:
        return ""
    s = unicodedata.normalize("NFD", str(text).strip().lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("đ", "d")
    s = re.sub(r"[^a-z0-9]+", "_", s)
    return s.strip("_")


def _generate_video_thumbnail(video_path: str, thumb_path: str) -> bool:
    """Sinh ảnh thumbnail (.jpg) từ khung hình giữa của video"""
    try:
        import cv2
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return False
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 30
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, total_frames // 2))
        ok, frame = cap.read()
        if not ok:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
        cap.release()
        if ok and frame is not None:
            cv2.imwrite(thumb_path, frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
            return True
    except Exception as e:
        print(f"[Thumbnail] Không thể tạo thumbnail cho {video_path}: {e}")
    return False


def _get_holistic_detector():
    """Khởi tạo MediaPipe HolisticLandmarker theo mô hình singleton an toàn đa luồng"""
    global _HOLISTIC_DETECTOR
    if _HOLISTIC_DETECTOR is not None:
        return _HOLISTIC_DETECTOR

    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision as mp_vision

    candidate_paths = [
        os.environ.get("HOLISTIC_TASK_PATH", ""),
        os.path.join(MODELS_DIR, "mediapipe", "holistic_landmarker.task"),
        os.path.join(MODELS_DIR, "holistic_landmarker.task"),
    ]
    model_path = next((p for p in candidate_paths if p and os.path.exists(p)), None)

    if not model_path:
        target_dir = os.path.join(MODELS_DIR, "mediapipe")
        os.makedirs(target_dir, exist_ok=True)
        model_path = os.path.join(target_dir, "holistic_landmarker.task")
        urllib.request.urlretrieve(HOLISTIC_MODEL_URL, model_path)

    with open(model_path, "rb") as mf:
        model_buffer = mf.read()

    _HOLISTIC_DETECTOR = mp_vision.HolisticLandmarker.create_from_options(
        mp_vision.HolisticLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_buffer=model_buffer),
            output_face_blendshapes=False,
        )
    )
    return _HOLISTIC_DETECTOR


def _resolve_video_source(video_url: Optional[str], clean_slug: str) -> Optional[str]:
    """Ánh xạ đường dẫn video tương đối/tuyệt đối sang tệp cục bộ hoặc URL hợp lệ"""
    url = (video_url or "").strip()
    if url:
        if url.startswith("http://") or url.startswith("https://"):
            return url
        clean_path = url.split("?", 1)[0].split("#", 1)[0]
        if clean_path.startswith("/uploads/") or clean_path.startswith("uploads/"):
            fname = os.path.basename(clean_path)
            p = os.path.join(FRONTEND_UPLOADS_DIR, fname)
            if os.path.isfile(p):
                return p
        if clean_path.startswith("/vsl400_videos/") or clean_path.startswith("vsl400_videos/"):
            fname = os.path.basename(clean_path)
            p = os.path.join(VSL400_VIDEOS_DIR, fname)
            if os.path.isfile(p):
                return p
        if os.path.isfile(clean_path):
            return clean_path

    # Thử tìm theo slug chuẩn trong VSL400
    if clean_slug and os.path.isdir(VSL400_VIDEOS_DIR):
        fallback_front = os.path.join(VSL400_VIDEOS_DIR, f"{clean_slug}_front.mp4")
        if os.path.isfile(fallback_front):
            return fallback_front
    return None


def _has_valid_benchmark(clean_slug: str) -> bool:
    if not clean_slug:
        return False
    npy_path = os.path.join(BENCHMARKS_DIR, f"{clean_slug}_benchmark.npy")
    meta_path = os.path.join(BENCHMARKS_DIR, f"{clean_slug}_meta.json")
    return os.path.isfile(npy_path) and os.path.isfile(meta_path) and os.path.getsize(npy_path) > 128


def _extract_benchmark_for_video(video_source: str, word_name: str, clean_slug: str) -> Dict[str, Any]:
    """Trích xuất chuỗi 75 điểm Landmarks MediaPipe Holistic (.npy + _meta.json) từ video"""
    import cv2
    import mediapipe as mp

    t0 = time.time()
    temp_file_path = None
    local_video_path = video_source

    try:
        if video_source.startswith("http://") or video_source.startswith("https://"):
            ext = os.path.splitext(video_source.split("?", 1)[0])[1] or ".mp4"
            fd, temp_file_path = tempfile.mkstemp(suffix=ext)
            os.close(fd)
            urllib.request.urlretrieve(video_source, temp_file_path)
            local_video_path = temp_file_path

        if not os.path.isfile(local_video_path):
            raise FileNotFoundError(f"Không tìm thấy tệp video: {local_video_path}")

        cap = cv2.VideoCapture(local_video_path)
        if not cap.isOpened():
            raise RuntimeError(f"Không thể mở video bằng OpenCV: {os.path.basename(local_video_path)}")

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
        if fps <= 1.0 or fps > 120.0:
            fps = 25.0
        total_frames_est = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        # Giữ mật độ khung hình tối ưu (~25-30fps, tối đa ~180 khung hình/video)
        frame_stride = max(1, total_frames_est // 180) if total_frames_est > 180 else 1
        effective_fps = round(fps / frame_stride, 2)

        frames_75 = []
        lh_count = 0
        rh_count = 0
        frame_idx = 0

        with _EXTRACTOR_LOCK:
            detector = _get_holistic_detector()
            while cap.isOpened():
                ret, frame = cap.read()
                if not ret:
                    break
                if frame_idx % frame_stride != 0:
                    frame_idx += 1
                    continue
                frame_idx += 1

                # Thu nhỏ về tối đa 640px chiều rộng để tăng tốc trích xuất 3x mà vẫn giữ tọa độ chuẩn hóa [0..1]
                h, w = frame.shape[:2]
                if max(h, w) > 640:
                    scale = 640.0 / max(h, w)
                    frame = cv2.resize(frame, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                res = detector.detect(mp_img)

                f75 = []
                # 33 điểm Pose
                if res.pose_landmarks and len(res.pose_landmarks) > 0:
                    for lm in res.pose_landmarks:
                        f75.append([float(lm.x), float(lm.y), float(lm.z)])
                else:
                    f75.extend([[0.0, 0.0, 0.0]] * 33)

                # 21 điểm Left Hand
                if res.left_hand_landmarks and len(res.left_hand_landmarks) > 0:
                    lh_count += 1
                    for lm in res.left_hand_landmarks:
                        f75.append([float(lm.x), float(lm.y), float(lm.z)])
                else:
                    f75.extend([[0.0, 0.0, 0.0]] * 21)

                # 21 điểm Right Hand
                if res.right_hand_landmarks and len(res.right_hand_landmarks) > 0:
                    rh_count += 1
                    for lm in res.right_hand_landmarks:
                        f75.append([float(lm.x), float(lm.y), float(lm.z)])
                else:
                    f75.extend([[0.0, 0.0, 0.0]] * 21)

                frames_75.append(f75)

        cap.release()

        if len(frames_75) < 5:
            raise ValueError(f"Video quá ngắn ({len(frames_75)} khung hình), cần tối thiểu 5 khung hình.")
        if lh_count == 0 and rh_count == 0:
            raise ValueError("Không nhận diện được bàn tay nào trong video. Hãy đảm bảo video đủ sáng và thấy rõ bàn tay.")

        os.makedirs(BENCHMARKS_DIR, exist_ok=True)
        npy_filename = f"{clean_slug}_benchmark.npy"
        meta_filename = f"{clean_slug}_meta.json"
        bench_npy = os.path.join(BENCHMARKS_DIR, npy_filename)
        bench_meta = os.path.join(BENCHMARKS_DIR, meta_filename)

        arr = np.array(frames_75, dtype=np.float32)
        np.save(bench_npy, arr)

        dom = "right"
        if rh_count > 0 and lh_count > 0 and abs(rh_count - lh_count) < 5:
            dom = "both"
        elif lh_count > rh_count:
            dom = "left"

        meta = {
            "word": word_name or clean_slug,
            "slug": clean_slug,
            "video_source": os.path.basename(local_video_path),
            "num_frames": len(frames_75),
            "fps": float(effective_fps),
            "dominant_hand": dom,
            "left_hand_frames": lh_count,
            "right_hand_frames": rh_count,
            "extracted_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        with open(bench_meta, "w", encoding="utf-8") as jf:
            json.dump(meta, jf, ensure_ascii=False, indent=2)

        # Sinh kèm thumbnail cho video upload nếu chưa có
        if os.path.dirname(os.path.abspath(local_video_path)) == os.path.abspath(FRONTEND_UPLOADS_DIR):
            stem = os.path.splitext(local_video_path)[0]
            thumb_path = f"{stem}_thumb.jpg"
            if not os.path.exists(thumb_path):
                _generate_video_thumbnail(local_video_path, thumb_path)

        # Xóa cache benchmark để chấm điểm AI sử dụng ngay dữ liệu vừa trích xuất
        BENCHMARK_CACHE.clear()

        return {
            "slug": clean_slug,
            "word": word_name or clean_slug,
            "num_frames": len(frames_75),
            "fps": effective_fps,
            "dominant_hand": dom,
            "left_hand_frames": lh_count,
            "right_hand_frames": rh_count,
            "npy_file": npy_filename,
            "meta_file": meta_filename,
            "elapsed_sec": round(time.time() - t0, 2),
        }
    finally:
        if temp_file_path and os.path.exists(temp_file_path):
            try:
                os.remove(temp_file_path)
            except Exception:
                pass


def _fetch_core_words() -> List[Dict[str, Any]]:
    """Tự động lấy danh sách từ điển chính thức từ NestJS Backend Core"""
    try:
        req = urllib.request.Request(f"{CORE_API_URL}/words", headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if isinstance(data, list):
                return data
    except Exception as e:
        print(f"[Preprocess] Không thể gọi Core API ({CORE_API_URL}/words): {e}")
    return []


class WordPreprocessItem(BaseModel):
    slug: Optional[str] = None
    word: Optional[str] = None
    name: Optional[str] = None
    videoUrl: Optional[str] = None
    videoFront: Optional[str] = None


class PreprocessRequest(BaseModel):
    words: Optional[List[WordPreprocessItem]] = None
    slugs: Optional[List[str]] = None
    force: Optional[bool] = False


def _collect_candidate_words(provided_words: Optional[List[WordPreprocessItem]] = None) -> List[Dict[str, Any]]:
    """Tổng hợp toàn bộ từ vựng từ Core DB, request, custom_words và thư mục video VSL400"""
    by_slug: Dict[str, Dict[str, Any]] = {}

    def register(slug_val: str, word_val: str, video_val: str, source: str):
        clean_slug = _normalize_slug(slug_val or word_val)
        if not clean_slug:
            return
        if clean_slug not in by_slug:
            by_slug[clean_slug] = {
                "slug": clean_slug,
                "word": (word_val or clean_slug).strip(),
                "videoUrl": (video_val or "").strip(),
                "source": source,
            }
        else:
            # Ưu tiên bổ sung videoUrl nếu bản trước bị trống
            if not by_slug[clean_slug]["videoUrl"] and video_val:
                by_slug[clean_slug]["videoUrl"] = video_val.strip()

    # 1. Từ Core API PostgreSQL (nguồn chính xác nhất cho các từ mới duyệt)
    for w in _fetch_core_words():
        register(
            w.get("slug") or "",
            w.get("name") or w.get("word") or "",
            w.get("videoUrl") or w.get("videoFront") or "",
            "database",
        )

    # 2. Từ danh sách Frontend truyền kèm
    if provided_words:
        for w in provided_words:
            register(
                w.slug or "",
                w.word or w.name or "",
                w.videoUrl or w.videoFront or "",
                "client",
            )

    # 3. Từ custom_words.json nội bộ
    for w in load_custom_words():
        register(
            w.get("slug") or "",
            w.get("word") or w.get("name") or "",
            w.get("videoFront") or w.get("videoUrl") or "",
            "custom_json",
        )

    # 4. Quét các tệp video *_front.mp4 có sẵn trong VSL400
    if os.path.isdir(VSL400_VIDEOS_DIR):
        for fname in sorted(os.listdir(VSL400_VIDEOS_DIR)):
            if fname.endswith("_front.mp4"):
                slug_from_file = fname[:-len("_front.mp4")]
                register(slug_from_file, slug_from_file.replace("_", " ").capitalize(), f"/vsl400_videos/{fname}", "vsl400_dir")

    return list(by_slug.values())


def _compute_benchmark_status(provided_words: Optional[List[WordPreprocessItem]] = None) -> Dict[str, Any]:
    candidates = _collect_candidate_words(provided_words)
    ready_words = []
    missing_words = []
    no_video_words = []

    for item in candidates:
        slug = item["slug"]
        has_bm = _has_valid_benchmark(slug)
        resolved_video = _resolve_video_source(item["videoUrl"], slug)
        entry = {
            "slug": slug,
            "word": item["word"],
            "videoUrl": item["videoUrl"],
            "hasVideo": bool(resolved_video),
            "benchmarkReady": has_bm,
            "source": item["source"],
        }
        if has_bm:
            ready_words.append(entry)
        elif resolved_video:
            missing_words.append(entry)
        else:
            no_video_words.append(entry)

    total_bm_files = (
        len([f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")])
        if os.path.exists(BENCHMARKS_DIR)
        else 0
    )

    return {
        "total_words": len(candidates),
        "total_benchmark_files": total_bm_files,
        "ready_count": len(ready_words),
        "missing_count": len(missing_words),
        "no_video_count": len(no_video_words),
        "missing_words": missing_words,
        "no_video_words": no_video_words,
    }


@app.get("/api/benchmarks/status")
def get_benchmarks_status():
    """Quét toàn bộ từ điển để kiểm tra từ nào đã có / chưa có file Landmarks .npy & .json"""
    return _compute_benchmark_status(None)


@app.post("/api/benchmarks/status")
def post_benchmarks_status(req: Optional[PreprocessRequest] = None):
    """Quét trạng thái benchmark dựa trên danh sách từ điển kết hợp giữa Frontend và Core DB"""
    return _compute_benchmark_status(req.words if req else None)


@app.post("/api/benchmarks/preprocess")
def preprocess_benchmarks(req: Optional[PreprocessRequest] = None):
    """Quét và trích xuất thực tế MediaPipe Holistic 75 Landmarks (.npy / _meta.json) cho các video chưa xử lý"""
    t_start = time.time()
    force = bool(req.force) if req else False
    target_slugs = {_normalize_slug(s) for s in (req.slugs or []) if _normalize_slug(s)} if req else set()

    candidates = _collect_candidate_words(req.words if req else None)
    logs: List[str] = [
        f"🔍 Đang quét {len(candidates)} từ vựng trong kho Từ điển & video mới duyệt..."
    ]

    extracted: List[Dict[str, Any]] = []
    failed: List[Dict[str, Any]] = []
    skipped_ready = 0
    skipped_no_video = 0

    to_process = []
    for item in candidates:
        slug = item["slug"]
        if target_slugs and slug not in target_slugs:
            continue
        if not force and _has_valid_benchmark(slug):
            skipped_ready += 1
            continue
        video_src = _resolve_video_source(item["videoUrl"], slug)
        if not video_src:
            skipped_no_video += 1
            logs.append(f"⚠️ [{slug}] \"{item['word']}\": Bỏ qua do không tìm thấy tệp video ({item['videoUrl'] or 'chưa gắn video'}).")
            continue
        to_process.append((item, video_src))

    if not to_process:
        total_bm = len([f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")]) if os.path.exists(BENCHMARKS_DIR) else 0
        logs.append(f"✅ Tất cả {skipped_ready} từ có video đều đã sẵn sàng khuôn mẫu Landmarks (.npy / .json). Không có video mới cần trích xuất.")
        return {
            "success": True,
            "total_scanned": len(candidates),
            "already_ready": skipped_ready,
            "extracted_count": 0,
            "failed_count": 0,
            "skipped_no_video": skipped_no_video,
            "total_benchmarks": total_bm,
            "elapsed_sec": round(time.time() - t_start, 2),
            "extracted": [],
            "failed": [],
            "logs": logs,
        }

    logs.append(f"🎯 Phát hiện {len(to_process)} video chưa trích xuất Landmarks AI. Bắt đầu xử lý bằng MediaPipe Holistic...")

    for idx, (item, video_src) in enumerate(to_process, start=1):
        slug = item["slug"]
        word_name = item["word"]
        try:
            res = _extract_benchmark_for_video(video_src, word_name, slug)
            extracted.append(res)
            logs.append(
                f"✅ ({idx}/{len(to_process)}) [{slug}] \"{word_name}\": Trích xuất thành công "
                f"{res['num_frames']} khung hình ({res['fps']} fps, tay chính: {res['dominant_hand']}) "
                f"→ {res['npy_file']} & {res['meta_file']} ({res['elapsed_sec']}s)"
            )
        except Exception as exc:
            err_str = str(exc)
            failed.append({"slug": slug, "word": word_name, "error": err_str})
            logs.append(f"❌ ({idx}/{len(to_process)}) [{slug}] \"{word_name}\": Lỗi trích xuất — {err_str}")

    total_bm = len([f for f in os.listdir(BENCHMARKS_DIR) if f.endswith("_benchmark.npy")]) if os.path.exists(BENCHMARKS_DIR) else 0
    elapsed_total = round(time.time() - t_start, 2)
    logs.append(
        f"💾 Hoàn tất tiền xử lý trong {elapsed_total}s: Trích xuất mới {len(extracted)} từ, "
        f"sẵn có {skipped_ready} từ, lỗi {len(failed)} từ. Tổng kho khuôn mẫu AI: {total_bm} từ sẵn sàng chấm điểm!"
    )

    return {
        "success": len(failed) == 0 or len(extracted) > 0,
        "total_scanned": len(candidates),
        "already_ready": skipped_ready,
        "extracted_count": len(extracted),
        "failed_count": len(failed),
        "skipped_no_video": skipped_no_video,
        "total_benchmarks": total_bm,
        "elapsed_sec": elapsed_total,
        "extracted": extracted,
        "failed": failed,
        "logs": logs,
    }


def load_custom_words() -> List[Dict[str, Any]]:
    if os.path.exists(CUSTOM_WORDS_FILE):
        try:
            with open(CUSTOM_WORDS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []
    return []

def save_custom_words(words: List[Dict[str, Any]]):
    with open(CUSTOM_WORDS_FILE, "w", encoding="utf-8") as f:
        json.dump(words, f, ensure_ascii=False, indent=2)

ALLOWED_VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".avi", ".mkv"}

@app.post("/api/upload_video")
async def upload_video(file: UploadFile = File(...)):
    try:
        raw_name = file.filename or "video.mp4"
        ext = os.path.splitext(raw_name)[1].lower()
        if ext not in ALLOWED_VIDEO_EXTS:
            ext = ".mp4"
        os.makedirs(FRONTEND_UPLOADS_DIR, exist_ok=True)
        stem = f"video_{int(time.time() * 1000)}"
        safe_name = f"{stem}{ext}"
        dest_path = os.path.join(FRONTEND_UPLOADS_DIR, safe_name)
        with open(dest_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        # Tự động tạo ảnh đại diện thumbnail từ khung hình giữa video
        thumb_name = f"{stem}_thumb.jpg"
        thumb_path = os.path.join(FRONTEND_UPLOADS_DIR, thumb_name)
        thumb_ok = _generate_video_thumbnail(dest_path, thumb_path)

        video_url = f"/uploads/{safe_name}"
        return {
            "success": True,
            "filename": safe_name,
            "videoUrl": video_url,
            "thumbnailUrl": f"/uploads/{thumb_name}" if thumb_ok else None,
            "message": "Video đã được tải lên thành công!"
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Lỗi khi lưu video: {str(e)}")

class CustomWordModel(BaseModel):
    id: Optional[str] = None
    word: str
    topic: str
    topicLabel: str
    dialect: str
    description: str
    videoFront: str
    videoSide: Optional[str] = None
    difficulty: Optional[str] = "Dễ"
    duration: Optional[str] = "3 phút"
    handShape: Optional[str] = None
    movement: Optional[str] = None
    details: Optional[str] = None
    isCustom: Optional[bool] = True

@app.get("/api/words")
def get_words():
    return load_custom_words()

@app.post("/api/words")
def add_word(word: CustomWordModel):
    words = load_custom_words()
    word_dict = word.dict()
    if not word_dict.get("id"):
        word_dict["id"] = f"w-custom-{int(time.time() * 1000)}"
    word_dict["createdAt"] = time.time()
    words = [w for w in words if w.get("id") != word_dict["id"]]
    words.append(word_dict)
    save_custom_words(words)
    return {"success": True, "word": word_dict}

@app.delete("/api/words/{word_id}")
def delete_word(word_id: str):
    words = load_custom_words()
    words = [w for w in words if w.get("id") != word_id]
    save_custom_words(words)
    return {"success": True, "deleted_id": word_id}


# Gắn router thuật toán V2 (ST-GCN + Transformer + FaceMesh) tách biệt hoàn toàn với VSL400 V1
try:
    from vsl_stgcn_v2.router import router as vsl_v2_router
    app.include_router(vsl_v2_router)
except Exception as _v2_err:
    print(f"[Signlingo V2] Warning: Could not mount /api/v2 router: {_v2_err}")


if __name__ == "__main__":
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
