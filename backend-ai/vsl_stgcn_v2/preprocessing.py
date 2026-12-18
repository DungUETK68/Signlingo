"""
Tiền xử lý & tối ưu bắt chuyển động (Motion Capture Optimization) cho VSL V2:
  1. Khử mất tín hiệu chớp nhoáng (Occlusion Gap Interpolation <= 3 frame).
  2. Bộ lọc thích ứng One-Euro Filter (triệt tiêu rung nhiễu mà không trễ pha khi vung tay nhanh).
  3. Chuẩn hóa 3D bất biến thân trên (Mid-Shoulder + Shoulder Width) & hệ cục bộ bàn tay.
  4. Cắt pha nghỉ tự động theo Năng lượng động học (Kinetic Energy Stroke Phase Trimming).
  5. Trích xuất 12 đặc trưng Biểu cảm Ngữ pháp Phi Thủ Ngữ (FaceMesh NMM) + biến thiên thời gian.
  6. Tạo tensor Đa dòng 12 kênh cho ST-GCN: Joint(3) + Bone(3) + Velocity(3) + Acceleration(3).
"""

from typing import Dict, Optional, Tuple
import math
import numpy as np

from .config import (
    FACE_NMM_INDICES,
    HAND_FINGER_CHAINS,
    NUM_FACE_NMM_FEATURES,
    NUM_FACE_NMM_POINTS,
    NUM_SKELETON_NODES,
    POSE_SELECT_INDICES,
    SKELETON_PARENTS,
    TARGET_SEQ_LEN,
)


def extract_50_skeleton_from_75(seq_75: np.ndarray) -> np.ndarray:
    """
    Chuyển chuỗi (T, 75, 3) [33 pose + 21 left hand + 21 right hand]
    thành đồ thị 50 nút chuẩn hóa cho ST-GCN: (T, 50, 3).
    """
    arr = np.nan_to_num(np.asarray(seq_75, dtype=np.float32), nan=0.0, posinf=0.0, neginf=0.0)
    if arr.ndim != 3 or arr.shape[1] < 75:
        raise ValueError(f"Expected (T, 75, 3) landmarks, got {arr.shape}")

    T = arr.shape[0]
    out = np.zeros((T, NUM_SKELETON_NODES, 3), dtype=np.float32)

    pose = arr[:, :33, :]
    lh = arr[:, 33:54, :]
    rh = arr[:, 54:75, :]

    # 0..6: 7 khớp thân trên chọn lọc
    out[:, :7, :] = pose[:, POSE_SELECT_INDICES, :]
    # 7: Nút trung điểm 2 vai (NeckCenter)
    l_sh = pose[:, 11, :]
    r_sh = pose[:, 12, :]
    both_sh = (np.linalg.norm(l_sh, axis=-1) > 1e-4) & (np.linalg.norm(r_sh, axis=-1) > 1e-4)
    neck = np.where(both_sh[:, None], 0.5 * (l_sh + r_sh), pose[:, 0, :] + np.array([0.0, 0.22, 0.0], dtype=np.float32))
    out[:, 7, :] = neck

    # 8..28: Tay trái, 29..49: Tay phải
    out[:, 8:29, :] = lh
    out[:, 29:50, :] = rh
    return out


def extract_34_face_from_full(face_seq: Optional[np.ndarray], T: int) -> np.ndarray:
    """
    Hỗ trợ nhận cả face_landmarks đầy đủ (T, 468/478, 3) hoặc đã rút gọn sẵn (T, 34, 3).
    Trả về mảng float32 shape (T, 34, 3).
    """
    if face_seq is None:
        return np.zeros((T, NUM_FACE_NMM_POINTS, 3), dtype=np.float32)

    arr = np.nan_to_num(np.asarray(face_seq, dtype=np.float32), nan=0.0, posinf=0.0, neginf=0.0)
    if arr.ndim != 3 or arr.shape[0] == 0:
        return np.zeros((T, NUM_FACE_NMM_POINTS, 3), dtype=np.float32)

    if arr.shape[1] == NUM_FACE_NMM_POINTS:
        out = arr
    elif arr.shape[1] >= max(FACE_NMM_INDICES) + 1:
        out = arr[:, FACE_NMM_INDICES, :]
    else:
        return np.zeros((T, NUM_FACE_NMM_POINTS, 3), dtype=np.float32)

    if out.shape[0] != T:
        out = resample_sequence(out, T)
    return out.astype(np.float32)


def interpolate_short_gaps(hand_seq: np.ndarray, max_gap: int = 3) -> np.ndarray:
    """
    Nội suy tuyến tính các khoảng mất tín hiệu bàn tay ngắn (<= max_gap khung hình)
    xảy ra do mờ chuyển động (motion blur) khi người học vung tay nhanh.
    """
    seq = hand_seq.copy()
    T = seq.shape[0]
    if T < 3:
        return seq

    present = np.linalg.norm(seq[:, 0, :], axis=-1) > 1e-4
    idx = np.where(present)[0]
    if len(idx) < 2:
        return seq

    for k in range(len(idx) - 1):
        a, b = int(idx[k]), int(idx[k + 1])
        gap = b - a - 1
        if 1 <= gap <= max_gap:
            for t in range(a + 1, b):
                alpha = (t - a) / float(b - a)
                seq[t] = (1.0 - alpha) * seq[a] + alpha * seq[b]
    return seq


def one_euro_filter_sequence(
    seq: np.ndarray,
    fps: float = 15.0,
    min_cutoff: float = 1.4,
    beta: float = 0.08,
    d_cutoff: float = 1.0,
) -> np.ndarray:
    """
    Bộ lọc One-Euro Filter (Casiez et al., CHI 2012) cho chuỗi tọa độ (T, V, C):
      - Khi bàn tay đứng yên/chậm: tần số cắt thấp -> khử rung MediaPipe tối đa.
      - Khi vung tay nhanh: tần số cắt tăng theo vận tốc -> bám sát quỹ đạo, không trễ pha.
    Tự động bỏ qua các frame có tọa độ 0 (vùng mất tay) để không làm kéo lê điểm về gốc.
    """
    T = seq.shape[0]
    if T < 3:
        return seq.astype(np.float32)

    dt = 1.0 / max(float(fps), 5.0)

    def alpha_fn(cutoff: np.ndarray) -> np.ndarray:
        tau = 1.0 / (2.0 * math.pi * np.maximum(cutoff, 1e-3))
        return 1.0 / (1.0 + tau / dt)

    out = seq.astype(np.float32).copy()
    x_prev = out[0].copy()
    dx_prev = np.zeros_like(x_prev)
    a_d = float(alpha_fn(np.array(d_cutoff)))

    for t in range(1, T):
        x_cur = out[t]
        # Kiểm tra từng nút có hợp lệ (khác 0) hay không
        cur_valid = np.linalg.norm(x_cur, axis=-1, keepdims=True) > 1e-5
        prev_valid = np.linalg.norm(x_prev, axis=-1, keepdims=True) > 1e-5
        both_valid = cur_valid & prev_valid

        dx = np.where(both_valid, (x_cur - x_prev) / dt, 0.0)
        dx_hat = a_d * dx + (1.0 - a_d) * dx_prev
        cutoff = min_cutoff + beta * np.abs(dx_hat)
        a = alpha_fn(cutoff)

        x_filt = np.where(both_valid, a * x_cur + (1.0 - a) * x_prev, x_cur)
        out[t] = x_filt
        x_prev = np.where(cur_valid, x_filt, x_prev)
        dx_prev = np.where(both_valid, dx_hat, 0.0)

    return out


def compute_face_nmm_features(face_34: np.ndarray) -> np.ndarray:
    """
    Tính 12 đặc trưng biểu cảm ngữ pháp phi thủ ngữ (FaceMesh NMM) bất biến vị trí & khoảng cách
    cho mỗi khung hình từ 34 điểm mốc FaceMesh: (T, 34, 3) -> (T, 12).
    """
    T = face_34.shape[0]
    feats = np.zeros((T, NUM_FACE_NMM_FEATURES), dtype=np.float32)

    for t in range(T):
        pts = face_34[t]
        # Kiểm tra khuôn mặt hợp lệ dựa vào mũi & 2 khóe mắt ngoài
        l_eye_outer = pts[10]
        r_eye_outer = pts[19]
        nose = pts[30]
        iod = float(np.linalg.norm(r_eye_outer[:2] - l_eye_outer[:2]))
        if iod < 1e-3 or float(np.linalg.norm(nose)) < 1e-4:
            continue

        # 1. Độ nhướn chân mày trái/phải so với tâm mắt (chuẩn hóa theo IOD)
        l_eye_center = 0.5 * (pts[10] + pts[13])
        r_eye_center = 0.5 * (pts[16] + pts[19])
        l_brow_mid = pts[2]
        r_brow_mid = pts[7]
        left_brow_raise = (l_eye_center[1] - l_brow_mid[1]) / iod
        right_brow_raise = (r_eye_center[1] - r_brow_mid[1]) / iod

        # 2. Độ nhíu giữa 2 đầu chân mày (khoảng cách gần lại -> nhíu mày)
        brow_furrow = float(np.linalg.norm(pts[4, :2] - pts[5, :2])) / iod

        # 3. Eye Aspect Ratio (EAR) mắt trái & phải
        l_eye_w = max(float(np.linalg.norm(pts[10, :2] - pts[13, :2])), 1e-4)
        l_eye_h = 0.5 * (
            float(np.linalg.norm(pts[11, :2] - pts[15, :2]))
            + float(np.linalg.norm(pts[12, :2] - pts[14, :2]))
        )
        left_ear = l_eye_h / l_eye_w

        r_eye_w = max(float(np.linalg.norm(pts[16, :2] - pts[19, :2])), 1e-4)
        r_eye_h = 0.5 * (
            float(np.linalg.norm(pts[17, :2] - pts[21, :2]))
            + float(np.linalg.norm(pts[18, :2] - pts[20, :2]))
        )
        right_ear = r_eye_h / r_eye_w

        # 4. Khẩu hình miệng: MAR, độ rộng miệng, độ cong khóe miệng (cười / xụ)
        mouth_w_raw = max(float(np.linalg.norm(pts[22, :2] - pts[23, :2])), 1e-4)
        mouth_h_raw = float(np.linalg.norm(pts[24, :2] - pts[25, :2]))
        mouth_mar = mouth_h_raw / mouth_w_raw
        mouth_width = mouth_w_raw / iod
        lip_center_y = 0.5 * (pts[24, 1] + pts[25, 1])
        corner_avg_y = 0.5 * (pts[22, 1] + pts[23, 1])
        mouth_smile = (lip_center_y - corner_avg_y) / iod

        # 5. Góc định hướng đầu 3D (Yaw: lắc đầu, Pitch: gật đầu, Roll: nghiêng đầu)
        chin = pts[31]
        l_cheek = pts[32]
        r_cheek = pts[33]
        face_w = max(float(np.linalg.norm(r_cheek[:2] - l_cheek[:2])), 1e-4)
        dist_l = float(np.linalg.norm(nose[:2] - l_cheek[:2]))
        dist_r = float(np.linalg.norm(r_cheek[:2] - nose[:2]))
        head_yaw = (dist_l - dist_r) / face_w

        eye_mid = 0.5 * (l_eye_center + r_eye_center)
        face_h = max(abs(float(chin[1] - eye_mid[1])), 1e-4)
        head_pitch = (float(nose[1] - eye_mid[1]) / face_h) - 0.5

        head_roll = math.atan2(float(r_eye_outer[1] - l_eye_outer[1]), float(r_eye_outer[0] - l_eye_outer[0]))

        feats[t] = [
            left_brow_raise,
            right_brow_raise,
            brow_furrow,
            left_ear,
            right_ear,
            mouth_mar,
            mouth_width,
            mouth_smile,
            head_yaw,
            head_pitch,
            head_roll,
            1.0,
        ]

    return np.nan_to_num(feats, nan=0.0, posinf=0.0, neginf=0.0)


def normalize_skeleton_50(skel_50: np.ndarray) -> np.ndarray:
    """
    Chuẩn hóa bất biến không gian 3D cho 50 nút khung xương:
      - Gốc tọa độ tại NeckCenter (nút 7 - trung điểm hai vai).
      - Chia tỷ lệ theo độ rộng vai (shoulder width), có fallback ổn định khi mất vai.
      - Giữ nguyên [0, 0, 0] cho các bàn tay không xuất hiện để không gây nhiễu vector.
    """
    T = skel_50.shape[0]
    norm = np.zeros_like(skel_50, dtype=np.float32)

    # Ước lượng độ rộng vai ổn định (trung vị theo thời gian tránh giật tỉ lệ)
    sh_dists = []
    for t in range(T):
        l_sh, r_sh = skel_50[t, 1], skel_50[t, 2]
        if np.linalg.norm(l_sh) > 1e-4 and np.linalg.norm(r_sh) > 1e-4:
            d = float(np.linalg.norm(l_sh[:2] - r_sh[:2]))
            if d > 0.06:
                sh_dists.append(d)
    median_scale = float(np.median(sh_dists)) if sh_dists else 0.30

    for t in range(T):
        frame = skel_50[t]
        l_sh, r_sh, neck = frame[1], frame[2], frame[7]
        d_sh = float(np.linalg.norm(l_sh[:2] - r_sh[:2]))
        if d_sh > 0.06 and np.linalg.norm(l_sh) > 1e-4 and np.linalg.norm(r_sh) > 1e-4:
            origin = 0.5 * (l_sh + r_sh)
            scale = 0.65 * d_sh + 0.35 * median_scale
        elif np.linalg.norm(neck) > 1e-4:
            origin = neck
            scale = median_scale
        elif np.linalg.norm(frame[0]) > 1e-4:
            origin = frame[0] + np.array([0.0, 0.22, 0.0], dtype=np.float32)
            scale = median_scale
        else:
            origin = np.array([0.5, 0.45, 0.0], dtype=np.float32)
            scale = median_scale

        scale = max(scale, 0.08)

        # Chỉ chuẩn hóa những nút có tín hiệu hợp lệ
        valid = np.linalg.norm(frame, axis=-1) > 1e-5
        # Trục (x, y) chuẩn hóa chung theo gốc vai & độ rộng vai
        norm[t, valid, :2] = (frame[valid, :2] - origin[:2]) / scale

        # Trục z tách riêng hệ tọa độ thân trên và từng bàn tay (loại bỏ sai lệch giữa
        # Python HolisticLandmarker và Browser JS @mediapipe/holistic)
        pose_valid = valid[:8]
        if np.any(pose_valid):
            norm[t, :8, 2][pose_valid] = ((frame[:8, 2][pose_valid] - origin[2]) / scale) * 0.25

        lh_valid = valid[8:29]
        if np.any(lh_valid):
            lh_wz = frame[8, 2] if valid[8] else float(np.mean(frame[8:29, 2][lh_valid]))
            norm[t, 8:29, 2][lh_valid] = ((frame[8:29, 2][lh_valid] - lh_wz) / scale) * 0.35

        rh_valid = valid[29:50]
        if np.any(rh_valid):
            rh_wz = frame[29, 2] if valid[29] else float(np.mean(frame[29:50, 2][rh_valid]))
            norm[t, 29:50, 2][rh_valid] = ((frame[29:50, 2][rh_valid] - rh_wz) / scale) * 0.35

    return np.nan_to_num(norm, nan=0.0, posinf=0.0, neginf=0.0)


def trim_idle_phases(
    norm_skel_50: np.ndarray,
    min_keep_frames: int = 8,
) -> Tuple[int, int]:
    """
    Cắt pha nghỉ đầu/cuối tự động (Kinetic Energy Stroke Phase Trimming):
      - Tìm vùng khung hình có bàn tay xuất hiện và có động năng di chuyển rõ rệt.
      - Loại bỏ thời gian thả lỏng tay đầu/cuối video hoặc khoảng chờ người học bấm nút.
    Trả về (start_idx, end_idx_exclusive).
    """
    T = norm_skel_50.shape[0]
    if T <= min_keep_frames:
        return 0, T

    lh_present = np.linalg.norm(norm_skel_50[:, 8, :], axis=-1) > 1e-4
    rh_present = np.linalg.norm(norm_skel_50[:, 29, :], axis=-1) > 1e-4
    any_hand = lh_present | rh_present

    hand_indices = np.where(any_hand)[0]
    if len(hand_indices) < min_keep_frames:
        return 0, T

    first_h = int(hand_indices[0])
    last_h = int(hand_indices[-1])

    # Tính năng lượng động học (vận tốc cổ tay + đầu ngón tay + độ cao tay so với vai)
    energy = np.zeros(T, dtype=np.float32)
    tip_nodes = [12, 16, 20, 24, 28, 33, 37, 41, 45, 49]
    for t in range(1, T):
        w_vel = 0.0
        if lh_present[t] and lh_present[t - 1]:
            w_vel += float(np.linalg.norm(norm_skel_50[t, 8] - norm_skel_50[t - 1, 8]))
        if rh_present[t] and rh_present[t - 1]:
            w_vel += float(np.linalg.norm(norm_skel_50[t, 29] - norm_skel_50[t - 1, 29]))
        tip_vel = float(
            np.mean(np.linalg.norm(norm_skel_50[t, tip_nodes] - norm_skel_50[t - 1, tip_nodes], axis=-1))
        )
        energy[t] = w_vel + 0.5 * tip_vel

    # Chỉ cắt bớt đoạn cực tĩnh ở rìa trong [first_h, last_h]
    active_region_energy = energy[first_h : last_h + 1]
    peak_e = float(np.max(active_region_energy)) if len(active_region_energy) > 0 else 0.0
    if peak_e > 0.02:
        thresh = max(0.015, 0.12 * peak_e)
        active_idx = np.where((energy >= thresh) & any_hand)[0]
        if len(active_idx) >= min_keep_frames:
            start = max(first_h, int(active_idx[0]) - 2)
            end = min(last_h + 1, int(active_idx[-1]) + 3)
            if end - start >= min_keep_frames:
                return start, end

    return max(0, first_h - 1), min(T, last_h + 2)


def resample_sequence(seq: np.ndarray, target_len: int = TARGET_SEQ_LEN) -> np.ndarray:
    """Nội suy tuyến tính đều chuỗi theo trục thời gian 0 về độ dài target_len."""
    T = seq.shape[0]
    if T == 0:
        return np.zeros((target_len,) + seq.shape[1:], dtype=np.float32)
    if T == target_len:
        return seq.astype(np.float32)
    if T == 1:
        return np.repeat(seq.astype(np.float32), target_len, axis=0)

    old_t = np.linspace(0.0, 1.0, T, dtype=np.float32)
    new_t = np.linspace(0.0, 1.0, target_len, dtype=np.float32)
    flat = seq.reshape(T, -1).astype(np.float32)
    out = np.empty((target_len, flat.shape[1]), dtype=np.float32)
    for col in range(flat.shape[1]):
        out[:, col] = np.interp(new_t, old_t, flat[:, col])
    return out.reshape((target_len,) + seq.shape[1:])


def build_multistream_skeleton_tensor(norm_skel_T50_3: np.ndarray) -> np.ndarray:
    """
    Xây dựng Tensor Đa Dòng 12 Kênh cho ST-GCN: shape (12, T, 50)
      - Kênh 0..2  : Joint positions (x, y, z) chuẩn hóa thân trên
      - Kênh 3..5  : Bone vectors b_v = p_v - p_parent(v)
      - Kênh 6..8  : Velocity (vận tốc bậc 1: p(t) - p(t-1))
      - Kênh 9..11 : Acceleration (gia tốc bậc 2: v(t) - v(t-1))
    """
    T, V, _ = norm_skel_T50_3.shape
    joints = norm_skel_T50_3.astype(np.float32)

    # Bone stream
    parents = np.asarray(SKELETON_PARENTS, dtype=np.int32)
    bones = joints - joints[:, parents, :]
    # Nếu một nút là 0 (không hiện diện), bone của nó bằng 0
    zero_mask = np.linalg.norm(joints, axis=-1, keepdims=True) < 1e-5
    bones = np.where(zero_mask, 0.0, bones)

    # Velocity stream
    vel = np.zeros_like(joints)
    if T > 1:
        vel[1:] = joints[1:] - joints[:-1]
        prev_zero = np.linalg.norm(joints[:-1], axis=-1, keepdims=True) < 1e-5
        vel[1:] = np.where(zero_mask[1:] | prev_zero, 0.0, vel[1:])

    # Acceleration stream
    acc = np.zeros_like(joints)
    if T > 2:
        acc[2:] = vel[2:] - vel[1:-1]

    # Ghép thành (T, V, 12) -> transpose sang (12, T, V)
    combined = np.concatenate([joints, bones, vel, acc], axis=-1)
    return np.transpose(combined, (2, 0, 1)).astype(np.float32)


def build_face_temporal_tensor(nmm_T12: np.ndarray) -> np.ndarray:
    """
    Tạo chuỗi đặc trưng FaceMesh NMM 24 chiều bất biến danh tính khuôn mặt cho nhánh Transformer: (T, 24)
      - 11 chiều độ lệch biểu cảm so với khung mặt trung tính của chính người đó (loại bỏ sai khác
        tỷ lệ gương mặt giữa người học trên webcam và người mẫu studio) + 1 chiều face_presence.
      - 12 chiều tốc độ biến thiên biểu cảm (delta NMM -> bắt nhướn mày, mở miệng, gật/lắc đầu).
    """
    T = nmm_T12.shape[0]
    arr = nmm_T12.astype(np.float32).copy()
    valid = arr[:, 11] > 0.5
    if np.sum(valid) >= 3:
        n_base = max(3, int(np.sum(valid) * 0.2))
        base = np.median(arr[valid][:n_base, :11], axis=0)
        arr[valid, :11] = (arr[valid, :11] - base[None, :]) * 3.0
        arr[~valid, :11] = 0.0
    else:
        arr[:, :11] = 0.0

    delta = np.zeros_like(arr)
    if T > 1:
        delta[1:] = arr[1:] - arr[:-1]
    return np.concatenate([arr, delta], axis=-1).astype(np.float32)


def compute_hand_canonical_descriptor(hand_T21_3: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """
    Tính mô tả hình dạng bàn tay bất biến vị trí/khoảng cách (Canonical Handshape Descriptor):
      - 15 góc cosin giữa các đốt ngón tay liên tiếp (3 góc x 5 ngón)
      - 5 tỷ lệ độ duỗi ngón tay (khoảng cách từ cổ tay -> đầu ngón / chiều dài ngón)
      - 3 tọa độ vector pháp tuyến lòng bàn tay (hướng lòng bàn tay: úp/ngửa/nghiêng)
    Trả về:
      - desc: (T, 23) float32
      - valid_mask: (T,) bool
    """
    T = hand_T21_3.shape[0]
    desc = np.zeros((T, 23), dtype=np.float32)
    valid = np.zeros((T,), dtype=bool)

    chains = list(HAND_FINGER_CHAINS.values())
    for t in range(T):
        h = hand_T21_3[t]
        wrist = h[0]
        if float(np.linalg.norm(wrist)) < 1e-4:
            continue
        palm_scale = float(np.linalg.norm(h[9] - wrist))
        if palm_scale < 1e-4:
            continue
        valid[t] = True

        # 15 góc gập từng khớp ngón (3 góc/ngón)
        idx = 0
        for ch in chains:
            for k in range(3):
                v1 = h[ch[k + 1]] - h[ch[k]]
                v2 = h[ch[k + 2]] - h[ch[k + 1]]
                n1 = float(np.linalg.norm(v1))
                n2 = float(np.linalg.norm(v2))
                cos_ang = float(np.dot(v1, v2) / (n1 * n2 + 1e-6)) if (n1 > 1e-5 and n2 > 1e-5) else 0.0
                desc[t, idx] = np.clip(cos_ang, -1.0, 1.0)
                idx += 1

        # 5 tỷ lệ duỗi ngón (cổ tay -> đầu ngón / tổng chiều dài các đốt)
        for ch in chains:
            tip_dist = float(np.linalg.norm(h[ch[4]] - h[ch[1]]))
            chain_len = sum(float(np.linalg.norm(h[ch[k + 1]] - h[ch[k]])) for k in range(1, 4))
            desc[t, idx] = np.clip(tip_dist / (chain_len + 1e-6), 0.0, 1.2)
            idx += 1

        # 3 thành phần pháp tuyến lòng bàn tay (wrist -> index_mcp x wrist -> pinky_mcp)
        v_idx = h[5] - wrist
        v_pnk = h[17] - wrist
        normal = np.cross(v_idx, v_pnk)
        n_norm = float(np.linalg.norm(normal))
        if n_norm > 1e-5:
            desc[t, 20:23] = normal / n_norm

    return desc, valid


def preprocess_v2_pipeline(
    seq_75: np.ndarray,
    face_landmarks: Optional[np.ndarray] = None,
    fps: float = 15.0,
    trim_idle: bool = True,
) -> Dict[str, np.ndarray]:
    """
    Pipeline tiền xử lý chuẩn đầu-cuối cho cả trích xuất 4.364 video mẫu lẫn webcam người học:
      - Khử mất tay chớp nhoáng + lọc One-Euro Filter
      - Chuẩn hóa 3D theo thân trên
      - Cắt pha nghỉ (Stroke Phase Trimming)
      - Sinh Tensor Đa Dòng 12 kênh (12, 32, 50) cho ST-GCN
      - Sinh chuỗi FaceMesh NMM 24 chiều (32, 24) cho Transformer
      - Sinh chuỗi Canonical Handshape (32, 23) cho tay trái & phải + quỹ đạo chuẩn hóa
    """
    skel_50_raw = extract_50_skeleton_from_75(seq_75)
    T_raw = skel_50_raw.shape[0]
    face_34_raw = extract_34_face_from_full(face_landmarks, T_raw)

    # 1. Nội suy khoảng mất tay chớp nhoáng (<= 3 frame)
    skel_50 = skel_50_raw.copy()
    skel_50[:, 8:29, :] = interpolate_short_gaps(skel_50[:, 8:29, :], max_gap=3)
    skel_50[:, 29:50, :] = interpolate_short_gaps(skel_50[:, 29:50, :], max_gap=3)

    # 2. Lọc nhiễu thích ứng One-Euro Filter
    skel_50_smooth = one_euro_filter_sequence(skel_50, fps=fps, min_cutoff=1.5, beta=0.09)
    face_34_smooth = one_euro_filter_sequence(face_34_raw, fps=fps, min_cutoff=1.2, beta=0.04)

    # 3. Chuẩn hóa không gian 3D & tính 12 đặc trưng FaceMesh NMM
    norm_skel = normalize_skeleton_50(skel_50_smooth)
    nmm_12 = compute_face_nmm_features(face_34_smooth)

    # Thống kê tay trước khi cắt pha nghỉ
    lh_frames = int(np.sum(np.linalg.norm(norm_skel[:, 8, :], axis=-1) > 1e-4))
    rh_frames = int(np.sum(np.linalg.norm(norm_skel[:, 29, :], axis=-1) > 1e-4))
    any_hand_frames = int(
        np.sum(
            (np.linalg.norm(norm_skel[:, 8, :], axis=-1) > 1e-4)
            | (np.linalg.norm(norm_skel[:, 29, :], axis=-1) > 1e-4)
        )
    )
    face_frames = int(np.sum(nmm_12[:, 11] > 0.5))

    # 4. Cắt pha nghỉ đầu/cuối tự động (Stroke Phase Trimming)
    if trim_idle and T_raw > 10:
        s_idx, e_idx = trim_idle_phases(norm_skel, min_keep_frames=8)
    else:
        s_idx, e_idx = 0, T_raw

    active_skel = norm_skel[s_idx:e_idx]
    active_nmm = nmm_12[s_idx:e_idx]

    # 5. Nội suy đồng đều về T = 32 khung hình cho ST-GCN + Transformer
    skel_32 = resample_sequence(active_skel, TARGET_SEQ_LEN)
    nmm_32 = resample_sequence(active_nmm, TARGET_SEQ_LEN)

    stgcn_tensor = build_multistream_skeleton_tensor(skel_32)      # (12, 32, 50)
    face_tensor = build_face_temporal_tensor(nmm_32)               # (32, 24)
    lh_desc, lh_valid = compute_hand_canonical_descriptor(skel_32[:, 8:29, :])
    rh_desc, rh_valid = compute_hand_canonical_descriptor(skel_32[:, 29:50, :])

    # Xác định tay chủ đạo thông minh
    dom = "none"
    if lh_frames >= 4 and rh_frames >= 4:
        ratio = min(lh_frames, rh_frames) / max(lh_frames, rh_frames)
        dom = "both" if ratio >= 0.45 else ("left" if lh_frames > rh_frames else "right")
    elif rh_frames >= 4:
        dom = "right"
    elif lh_frames >= 4:
        dom = "left"

    # Tính mức độ hoạt động biểu cảm FaceMesh (NMM variance)
    valid_face = active_nmm[:, 11] > 0.5
    if np.sum(valid_face) >= 4:
        nmm_activity = float(np.mean(np.std(active_nmm[valid_face, :11], axis=0)))
    else:
        nmm_activity = 0.0

    # Động năng cử chỉ tổng
    motion_energy = float(np.mean(np.linalg.norm(stgcn_tensor[6:9, :, 8:], axis=0)))

    return {
        "stgcn_tensor": stgcn_tensor,            # (12, 32, 50)
        "face_tensor": face_tensor,              # (32, 24)
        "skel_32": skel_32,                      # (32, 50, 3)
        "nmm_32": nmm_32,                        # (32, 12)
        "lh_desc": lh_desc,                      # (32, 23)
        "rh_desc": rh_desc,                      # (32, 23)
        "lh_valid": lh_valid,                    # (32,)
        "rh_valid": rh_valid,                    # (32,)
        "active_span": (int(s_idx), int(e_idx)),
        "raw_frames": int(T_raw),
        "lh_frames": lh_frames,
        "rh_frames": rh_frames,
        "any_hand_frames": any_hand_frames,
        "face_frames": face_frames,
        "dominant_hand": dom,
        "nmm_activity": nmm_activity,
        "motion_energy": motion_energy,
    }
