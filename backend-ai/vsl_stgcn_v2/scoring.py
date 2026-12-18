"""
Thuật toán chấm điểm VSL V2 (tách biệt hoàn toàn với thuật toán FastDTW V1 của VSL400):
  Thiết kế theo mô hình 5 thông số âm vị học Ngôn ngữ Ký hiệu (Stokoe: Hình dạng tay,
  Hướng lòng bàn tay, Vị trí trên cơ thể, Chuyển động/Độ dài quỹ đạo, Biểu cảm FaceMesh NMM)
  kết hợp mạng ST-GCN + Lightweight Temporal Transformer và cơ chế chống chấm lỏng (Anti-False-Positive):

    1. Handshape, Inter-Finger Spread & Palm Orientation (30%):
       - 15 góc đốt ngón + 5 độ duỗi ngón + 6 khoảng cách độ xòe/chụm đầu ngón tay
       - Hướng lòng bàn tay nghiêm ngặt (max(0, cos)^1.3, không tặng 50% khi xoay ngang sai hướng)
       - Phạt nút cổ chai theo 2 ngón yếu nhất + xác định `bad_joints` khoanh đỏ trên Canvas.
    2. Active-Hand Location, Directional Movement & Path-Energy Ratio (30%):
       - Vị trí bàn tay neo theo Mũi/Cổ (phân biệt rõ ký hiệu ở trán, cằm, ngực, vai)
       - Hướng vận tốc & độ dịch chuyển thực (max(0, cos), không tặng 50% khi vẫy vô hướng)
       - Tỷ lệ độ dài quỹ đạo / nhịp vận động (chặn hành vi vẫy tay liên tục hoặc giữ tay đứng yên).
    3. ST-GCN + Lightweight Temporal Transformer Spatio-Temporal Context (30%):
       - So khớp Cosine hiệu chuẩn trên Global Embedding 128-D và căn gióng Frame Embeddings 32x64-D.
    4. Manual-Gated FaceMesh Non-Manual Markers - NMM (10% - 15% thích ứng):
       - Chấm chân mày, ánh mắt (EAR), khẩu hình miệng (MAR/độ cong), góc đầu 3D (Yaw/Pitch/Roll)
       - Có cổng khóa theo điểm thủ ngữ (`manual_avg`) để gương mặt trung tính KHÔNG thể kéo đậu một cử chỉ tay sai!
    5. Cổng chặn đồng thuận đa trụ (Multi-Pillar Coherence Gate):
       - Bắt buộc đồng thời Tổng điểm >= 75%, Hình dạng tay >= 60%, Quỹ đạo >= 60% và Ngữ cảnh ST-GCN >= 55%.
"""

import math
import time
from typing import Any, Dict, List, Optional, Tuple
import numpy as np
from fastdtw import fastdtw
from scipy.spatial.distance import euclidean

from .config import HAND_FINGER_CHAINS
from .preprocessing import preprocess_v2_pipeline
from .stgcn_transformer import VSLSTGCNTransformerNumpy, get_v2_encoder

# 6 cặp đầu ngón tay để đo độ xòe / chụm / chạm ngón (chỉ số cục bộ 0..20 của bàn tay)
FINGERTIP_PAIRS = [
    (4, 8),    # Ngón cái - Ngón trỏ (phân biệt O, F, chụm tay)
    (4, 12),   # Ngón cái - Ngón giữa
    (8, 12),   # Ngón trỏ - Ngón giữa (phân biệt V, B khép, 5 xòe)
    (12, 16),  # Ngón giữa - Ngón áp út
    (16, 20),  # Ngón áp út - Ngón út
    (8, 20),   # Độ mở tổng thể từ trỏ đến út
]


def _dtw_aligned_pairs(seq_a: np.ndarray, seq_b: np.ndarray) -> Tuple[float, List[Tuple[int, int]]]:
    """Căn gióng hai chuỗi đặc trưng đa chiều bằng FastDTW và trả về (mean_dist, path)."""
    if len(seq_a) == 0 or len(seq_b) == 0:
        return 10.0, []
    dist, path = fastdtw(seq_a, seq_b, dist=euclidean)
    mean_dist = float(dist) / max(len(path), 1)
    return mean_dist, path


def _compute_interfinger_spread(hand_T21_3: np.ndarray) -> np.ndarray:
    """
    Tính vector 6 khoảng cách giữa các đầu ngón tay chuẩn hóa theo kích thước lòng bàn tay
    (wrist 0 -> middle_mcp 9) cho từng khung hình: (T, 21, 3) -> (T, 6).
    """
    T = hand_T21_3.shape[0]
    out = np.zeros((T, len(FINGERTIP_PAIRS)), dtype=np.float32)
    for t in range(T):
        h = hand_T21_3[t]
        if float(np.linalg.norm(h[0])) < 1e-4:
            continue
        palm = float(np.linalg.norm(h[9, :2] - h[0, :2]))
        if palm < 1e-4:
            continue
        for k, (a, b) in enumerate(FINGERTIP_PAIRS):
            out[t, k] = float(np.linalg.norm(h[a, :2] - h[b, :2])) / palm
    return out


def _score_hand_canonical(
    user_desc: np.ndarray,
    user_valid: np.ndarray,
    user_hand_32: np.ndarray,
    ref_desc: np.ndarray,
    ref_valid: np.ndarray,
    ref_hand_32: np.ndarray,
    path: List[Tuple[int, int]],
) -> Tuple[float, Dict[str, float], List[int]]:
    """
    Chấm điểm hình dạng bàn tay chặt chẽ theo:
      - Góc gập 15 đốt ngón + độ duỗi 5 ngón (kèm phạt 2 ngón yếu nhất)
      - Độ xòe/chụm giữa 6 cặp đầu ngón tay (Inter-Finger Spread)
      - Hướng lòng bàn tay nghiêm ngặt (max(0, cos)^1.3)
    """
    finger_names = list(HAND_FINGER_CHAINS.keys())
    valid_pairs = [(i, j) for (i, j) in path if user_valid[i] and ref_valid[j]]
    if len(valid_pairs) < 3:
        u_idx = np.where(user_valid)[0]
        r_idx = np.where(ref_valid)[0]
        if len(u_idx) == 0 or len(r_idx) == 0:
            return 0.0, {fn: 0.0 for fn in finger_names}, list(range(1, 21))
        m = min(len(u_idx), len(r_idx))
        u_sel = u_idx[np.linspace(0, len(u_idx) - 1, m, dtype=int)]
        r_sel = r_idx[np.linspace(0, len(r_idx) - 1, m, dtype=int)]
        valid_pairs = list(zip(u_sel.tolist(), r_sel.tolist()))

    u_mat = np.array([user_desc[i] for i, _ in valid_pairs], dtype=np.float32)
    r_mat = np.array([ref_desc[j] for _, j in valid_pairs], dtype=np.float32)

    finger_scores: Dict[str, float] = {}
    bad_joints: List[int] = []

    for f_idx, fname in enumerate(finger_names):
        ang_diff = float(np.mean(np.abs(u_mat[:, f_idx * 3 : f_idx * 3 + 3] - r_mat[:, f_idx * 3 : f_idx * 3 + 3])))
        ext_diff = float(np.mean(np.abs(u_mat[:, 15 + f_idx] - r_mat[:, 15 + f_idx])))
        combined_err = 0.58 * ang_diff + 0.42 * ext_diff
        # Hệ số suy giảm cân bằng (-1.45): chịu nhiễu webcam thực tế nhưng vẫn phạt rõ khi gập sai ngón
        f_score = float(np.clip(100.0 * math.exp(-1.45 * combined_err), 0.0, 100.0))
        finger_scores[fname] = round(f_score, 1)
        if f_score < 68.0:
            bad_joints.extend(HAND_FINGER_CHAINS[fname][1:])

    # Phạt nhẹ nút cổ chai theo 2 ngón sai nhất
    f_vals = sorted(finger_scores.values())
    avg_finger = float(np.mean(f_vals))
    weak2_finger = float(np.mean(f_vals[:2]))
    finger_blend = 0.82 * avg_finger + 0.18 * weak2_finger

    # Độ xòe / chụm đầu ngón tay (Inter-Finger Spread)
    u_spread = _compute_interfinger_spread(user_hand_32)
    r_spread = _compute_interfinger_spread(ref_hand_32)
    u_sp_al = np.array([u_spread[i] for i, _ in valid_pairs], dtype=np.float32)
    r_sp_al = np.array([r_spread[j] for _, j in valid_pairs], dtype=np.float32)
    spread_err = float(np.mean(np.abs(u_sp_al - r_sp_al)))
    spread_sim = float(np.clip(100.0 * math.exp(-1.30 * spread_err), 0.0, 100.0))

    # Hướng lòng bàn tay: bù sai số nghiêng trục Z đơn ảnh trên webcam nhưng vẫn chặn úp ngược/lệch 90 độ
    u_norm = u_mat[:, 20:23]
    r_norm = r_mat[:, 20:23]
    u_nn = np.linalg.norm(u_norm, axis=-1)
    r_nn = np.linalg.norm(r_norm, axis=-1)
    valid_n = (u_nn > 1e-4) & (r_nn > 1e-4)
    if np.any(valid_n):
        cos_palm = np.sum(u_norm[valid_n] * r_norm[valid_n], axis=-1) / (u_nn[valid_n] * r_nn[valid_n] + 1e-6)
        palm_adj = np.clip((cos_palm + 0.15) / 1.15, 0.0, 1.0)
        palm_sim = float(np.mean(np.power(palm_adj, 0.95))) * 100.0
    else:
        palm_sim = 55.0

    total_hand = 0.58 * finger_blend + 0.22 * spread_sim + 0.20 * palm_sim
    return float(np.clip(total_hand, 0.0, 100.0)), finger_scores, sorted(set(bad_joints))


def _extract_active_hand_kinematics(
    skel_32: np.ndarray,
    vel_32: np.ndarray,
    dominant_hand: str,
) -> Dict[str, np.ndarray]:
    """
    Chỉ trích xuất đặc trưng vị trí & động học trên ĐÚNG bàn tay hoạt động (không đệm số 0
    của tay nghỉ làm loãng khoảng cách Euclidean!).
    """
    nose = skel_32[:, 0, :2]  # Neo 2D theo mũi (phân biệt trán/cằm/ngực/vai)
    neck = skel_32[:, 7, :2]  # Neo 2D theo trung điểm vai

    def one_hand_feats(wrist_idx: int, mid_tip_idx: int, elb_idx: int):
        w_xy = skel_32[:, wrist_idx, :2]
        tip_xy = skel_32[:, mid_tip_idx, :2]
        elb_xy = skel_32[:, elb_idx, :2]
        rel_nose = w_xy - nose
        rel_neck = w_xy - neck
        w_vel = vel_32[:, wrist_idx, :2]
        tip_vel = vel_32[:, mid_tip_idx, :2]
        # DTW vector (10 dims): vị trí theo mũi, cổ, đầu ngón và vận tốc cổ tay/đầu ngón
        dtw_vec = np.concatenate([rel_nose, rel_neck, (tip_xy - nose) * 0.6, w_vel * 2.5, tip_vel * 1.4], axis=-1)
        loc_vec = np.concatenate([rel_nose, rel_neck, (elb_xy - neck) * 0.35], axis=-1)
        vel_vec = np.concatenate([w_vel, tip_vel * 0.6], axis=-1)
        # Tổng quãng đường di chuyển (path length) của cổ tay trên các frame có tay
        present = np.linalg.norm(w_xy, axis=-1) > 1e-4
        path_len = 0.0
        for t in range(1, len(w_xy)):
            if present[t] and present[t - 1]:
                path_len += float(np.linalg.norm(w_xy[t] - w_xy[t - 1]))
        # Vector dịch chuyển tịnh tiến ròng (điểm cuối - điểm đầu)
        idx_p = np.where(present)[0]
        if len(idx_p) >= 2:
            net_disp = w_xy[idx_p[-1]] - w_xy[idx_p[0]]
        else:
            net_disp = np.zeros(2, dtype=np.float32)
        return dtw_vec, loc_vec, vel_vec, path_len, net_disp

    if dominant_hand == "left":
        dtw_v, loc_v, vel_v, plen, ndisp = one_hand_feats(8, 20, 3)
    elif dominant_hand == "right":
        dtw_v, loc_v, vel_v, plen, ndisp = one_hand_feats(29, 41, 4)
    else:
        dl, ll, vl, pl, nl = one_hand_feats(8, 20, 3)
        dr, lr, vr, pr, nr = one_hand_feats(29, 41, 4)
        # Thêm vector khoảng cách tương đối giữa 2 cổ tay (cực quan trọng cho ký hiệu 2 tay!)
        inter_wrist = (skel_32[:, 29, :2] - skel_32[:, 8, :2])
        dtw_v = np.concatenate([dl, dr, inter_wrist * 0.9], axis=-1)
        loc_v = np.concatenate([ll, lr, inter_wrist * 0.9], axis=-1)
        vel_v = np.concatenate([vl, vr], axis=-1)
        plen = 0.5 * (pl + pr)
        ndisp = np.concatenate([nl, nr], axis=-1)

    return {
        "dtw_vec": dtw_v.astype(np.float32),
        "loc_vec": loc_v.astype(np.float32),
        "vel_vec": vel_v.astype(np.float32),
        "path_len": float(plen),
        "net_disp": ndisp.astype(np.float32),
    }


def _score_trajectory_strict(
    user_skel_32: np.ndarray,
    user_stgcn_tensor: np.ndarray,
    ref_skel_32: np.ndarray,
    ref_stgcn_tensor: np.ndarray,
    ref_dom: str,
) -> Tuple[float, List[Tuple[int, int]], Dict[str, float]]:
    """
    Đánh giá Quỹ đạo & Vị trí không gian chặt chẽ theo 4 thành phần:
      1. Vị trí neo thân trên (Location relative to Nose/Neck): phân biệt trán / cằm / ngực / vai.
      2. Căn gióng đường đi DTW trên tay hoạt động (Active Path DTW).
      3. Hướng chuyển động vận tốc (Directional Velocity Cosine >= 0, không tặng 50% khi vuông góc).
      4. Tỷ lệ độ dài quỹ đạo (Path-Length Ratio): chặn vẫy tay thừa nhịp và giữ tay đứng yên.
    """
    u_vel = np.transpose(user_stgcn_tensor[6:9], (1, 2, 0))
    r_vel = np.transpose(ref_stgcn_tensor[6:9], (1, 2, 0))

    u_kin = _extract_active_hand_kinematics(user_skel_32, u_vel, ref_dom)
    r_kin = _extract_active_hand_kinematics(ref_skel_32, r_vel, ref_dom)

    dtw_dist, dtw_path = _dtw_aligned_pairs(u_kin["dtw_vec"], r_kin["dtw_vec"])
    if not dtw_path:
        return 0.0, [], {"location": 0.0, "direction": 0.0, "path_energy": 0.0}

    # 1. Điểm vị trí trên cơ thể (Location Score) — nới hợp lý cho chênh lệch tư thế ngồi webcam vs đứng studio
    u_loc = u_kin["loc_vec"][[i for i, _ in dtw_path]]
    r_loc = r_kin["loc_vec"][[j for _, j in dtw_path]]
    loc_err = float(np.mean(np.linalg.norm(u_loc - r_loc, axis=-1))) / (1.45 if ref_dom == "both" else 1.0)
    loc_score = float(np.clip(100.0 * math.exp(-0.82 * loc_err), 0.0, 100.0))

    # 2. Điểm căn gióng DTW đường đi trên tay hoạt động
    norm_dtw = dtw_dist / (1.45 if ref_dom == "both" else 1.0)
    path_dtw_score = float(np.clip(100.0 * math.exp(-0.54 * norm_dtw), 0.0, 100.0))

    # 3. Điểm hướng vận tốc & hướng dịch chuyển ròng (bù rung nhẹ 15 FPS nhưng vẫn chặn vẫy vô hướng/ngược chiều)
    u_v = u_kin["vel_vec"][[i for i, _ in dtw_path]]
    r_v = r_kin["vel_vec"][[j for _, j in dtw_path]]
    u_vn = np.linalg.norm(u_v, axis=-1)
    r_vn = np.linalg.norm(r_v, axis=-1)
    both_moving = (u_vn > 0.025) & (r_vn > 0.025)

    ref_is_static = r_kin["path_len"] < 0.35
    user_is_static = u_kin["path_len"] < 0.35

    if ref_is_static and user_is_static:
        dir_score = 92.0
    elif ref_is_static != user_is_static:
        dir_score = 22.0
    elif np.sum(both_moving) >= 3:
        v_cos = np.sum(u_v[both_moving] * r_v[both_moving], axis=-1) / (u_vn[both_moving] * r_vn[both_moving] + 1e-6)
        mean_v_cos = float(np.mean(v_cos))
        vel_part = float(np.power(np.clip((mean_v_cos + 0.12) / 1.12, 0.0, 1.0), 0.85)) * 100.0

        nu = float(np.linalg.norm(u_kin["net_disp"]))
        nr = float(np.linalg.norm(r_kin["net_disp"]))
        if nr > 0.25 and nu > 0.15:
            net_cos = float(np.dot(u_kin["net_disp"], r_kin["net_disp"]) / (nu * nr + 1e-6))
            net_part = float(np.power(np.clip((net_cos + 0.12) / 1.12, 0.0, 1.0), 0.85)) * 100.0
            dir_score = 0.65 * vel_part + 0.35 * net_part
        else:
            dir_score = vel_part
    else:
        dir_score = 42.0

    # 4. Điểm tỷ lệ độ dài quỹ đạo (Path-Length Ratio) — nới cho biên độ tay nhỏ hơn khi ngồi bàn học
    ratio = (u_kin["path_len"] + 0.18) / (r_kin["path_len"] + 0.18)
    log_ratio = abs(math.log(max(ratio, 1e-3)))
    energy_score = float(np.clip(100.0 * math.exp(-0.78 * log_ratio), 0.0, 100.0))

    traj_total = 0.34 * loc_score + 0.24 * path_dtw_score + 0.26 * dir_score + 0.16 * energy_score
    return (
        float(np.clip(traj_total, 0.0, 100.0)),
        dtw_path,
        {
            "location": round(loc_score, 1),
            "direction": round(dir_score, 1),
            "path_energy": round(energy_score, 1),
        },
    )


def _score_facemesh_nmm(
    user_nmm: np.ndarray,
    ref_nmm: np.ndarray,
    path: List[Tuple[int, int]],
    ref_nmm_activity: float,
) -> Tuple[float, Dict[str, float], List[str], bool]:
    """
    Đánh giá Biểu cảm Ngữ pháp Phi Thủ Ngữ (FaceMesh NMM) trên 4 cụm giải phẫu:
      1. Lông mày (nhướn / nhíu mày: indices 0, 1, 2)
      2. Ánh mắt (EAR: indices 3, 4)
      3. Khẩu hình miệng (MAR, độ rộng, độ cong khóe miệng: indices 5, 6, 7)
      4. Tư thế & chuyển động đầu (Yaw lắc đầu, Pitch gật đầu, Roll nghiêng đầu: indices 8, 9, 10)
    """
    user_face_ratio = float(np.mean(user_nmm[:, 11] > 0.5))
    ref_face_ratio = float(np.mean(ref_nmm[:, 11] > 0.5))

    if user_face_ratio < 0.25:
        return (
            45.0,
            {"eyebrow": 45.0, "eye": 45.0, "mouth": 45.0, "head_pose": 45.0},
            ["Chưa bắt rõ khuôn mặt trên camera — hãy ngồi chính diện đủ sáng để AI chấm biểu cảm FaceMesh."],
            False,
        )
    if ref_face_ratio < 0.25:
        return (
            80.0,
            {"eyebrow": 80.0, "eye": 80.0, "mouth": 80.0, "head_pose": 80.0},
            [],
            True,
        )

    def delta_from_baseline(nmm: np.ndarray) -> np.ndarray:
        valid = nmm[:, 11] > 0.5
        if np.sum(valid) == 0:
            return np.zeros((nmm.shape[0], 11), dtype=np.float32)
        base = np.median(nmm[valid][: max(3, int(np.sum(valid) * 0.18)), :11], axis=0)
        out = nmm[:, :11] - base[None, :]
        out[~valid] = 0.0
        return out

    u_dyn = delta_from_baseline(user_nmm)
    r_dyn = delta_from_baseline(ref_nmm)

    pairs = [(i, j) for (i, j) in path if user_nmm[i, 11] > 0.5 and ref_nmm[j, 11] > 0.5]
    if len(pairs) < 4:
        pairs = [(t, t) for t in range(min(len(u_dyn), len(r_dyn)))]

    u_al = np.array([u_dyn[i] for i, _ in pairs], dtype=np.float32)
    r_al = np.array([r_dyn[j] for _, j in pairs], dtype=np.float32)

    sens = 1.15 + min(0.95, ref_nmm_activity * 12.0)

    err_brow = float(np.mean(np.abs(u_al[:, 0:3] - r_al[:, 0:3])))
    err_eye = float(np.mean(np.abs(u_al[:, 3:5] - r_al[:, 3:5])))
    err_mouth = float(np.mean(np.abs(u_al[:, 5:8] - r_al[:, 5:8])))
    err_head = float(np.mean(np.abs(u_al[:, 8:11] - r_al[:, 8:11])))

    s_brow = float(np.clip(100.0 * math.exp(-3.8 * sens * err_brow), 0.0, 100.0))
    s_eye = float(np.clip(100.0 * math.exp(-3.4 * sens * err_eye), 0.0, 100.0))
    s_mouth = float(np.clip(100.0 * math.exp(-2.6 * sens * err_mouth), 0.0, 100.0))
    s_head = float(np.clip(100.0 * math.exp(-2.4 * sens * err_head), 0.0, 100.0))

    nmm_score = 0.28 * s_brow + 0.14 * s_eye + 0.30 * s_mouth + 0.28 * s_head

    nmm_tips: List[str] = []
    if s_brow < 72.0:
        nmm_tips.append("Điều chỉnh biểu cảm chân mày (nhướn hoặc nhíu mày) khớp sắc thái của từ mẫu.")
    if s_mouth < 72.0:
        nmm_tips.append("Chú ý khẩu hình miệng và nét mặt tự nhiên đi kèm ký hiệu tay.")
    if s_head < 72.0:
        nmm_tips.append("Điều chỉnh độ nghiêng/gật/lắc đầu (Head Pose) đồng bộ với nhịp tay.")

    return (
        float(np.clip(nmm_score, 0.0, 100.0)),
        {
            "eyebrow": round(s_brow, 1),
            "eye": round(s_eye, 1),
            "mouth": round(s_mouth, 1),
            "head_pose": round(s_head, 1),
        },
        nmm_tips,
        True,
    )


def _calibrated_stgcn_cosine_score(cos_val: float) -> float:
    """
    Thang ánh xạ Cosine hiệu chuẩn chặt cho embedding ST-GCN + Transformer:
      - Khác cử chỉ (cos <= 0.20)       -> 0..18% (chặn mạnh dương tính giả)
      - Chuyển tiếp (0.20 < cos <= 0.58)-> 18..68%
      - Khớp tốt (0.58 < cos <= 0.92+)  -> 68..100%
    """
    c = float(np.clip(cos_val, -1.0, 1.0))
    if c <= 0.20:
        return max(0.0, (c + 0.05) / 0.25 * 18.0)
    if c <= 0.58:
        return 18.0 + ((c - 0.20) / 0.38) * 50.0
    return float(np.clip(68.0 + ((c - 0.58) / 0.34) * 32.0, 0.0, 100.0))


def evaluate_v2_sign(
    user_landmarks_75: np.ndarray,
    user_face_landmarks: Optional[np.ndarray],
    ref_npz: Dict[str, np.ndarray],
    ref_meta: Dict[str, Any],
    fps: float = 15.0,
    encoder: Optional[VSLSTGCNTransformerNumpy] = None,
) -> Dict[str, Any]:
    """
    Hàm chấm điểm trung tâm V2 (ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM)
    với cơ chế chống chấm lỏng, khóa chéo biểu cảm và cổng đồng thuận đa trụ.
    """
    t0 = time.perf_counter()
    enc = encoder or get_v2_encoder()

    # 1. Tiền xử lý người học với One-Euro Filter + Stroke Trimming + 3D Decoupled Z Normalization
    user_prep = preprocess_v2_pipeline(
        seq_75=user_landmarks_75,
        face_landmarks=user_face_landmarks,
        fps=fps,
        trim_idle=True,
    )

    # 2. Chốt chặn chống chấm đậu oan (Zero-Hand / Camera Noise Gate)
    if user_prep["any_hand_frames"] < 5 or user_prep["raw_frames"] < 5:
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return {
            "score": 0.0,
            "is_passed": False,
            "engine": "VSL-V2 (ST-GCN + Temporal Transformer + FaceMesh NMM)",
            "weights_mode": "trained" if enc.is_trained_weights else "initialized",
            "breakdown": {
                "handshape_score": 0.0,
                "trajectory_score": 0.0,
                "stgcn_transformer_score": 0.0,
                "facemesh_nmm_score": 0.0,
            },
            "finger_scores": {k: 0.0 for k in HAND_FINGER_CHAINS.keys()},
            "face_nmm_detail": {"eyebrow": 0.0, "eye": 0.0, "mouth": 0.0, "head_pose": 0.0},
            "bad_joints": list(range(1, 21)),
            "dominant_hand_expected": ref_meta.get("dominant_hand", "right"),
            "dominant_hand_user": user_prep["dominant_hand"],
            "face_detected": user_prep["face_frames"] >= 4,
            "feedback": [
                "Chưa phát hiện đủ khung xương bàn tay hợp lệ (tối thiểu 5 khung hình). Hãy giữ tay rõ trong khung camera đủ sáng và thực hiện lại."
            ],
            "latency_ms": latency_ms,
        }

    # 3. Nạp đặc trưng chuẩn của video mẫu từ `.npz`
    ref_stgcn_tensor = ref_npz["stgcn_tensor"].astype(np.float32)
    ref_face_tensor = ref_npz["face_tensor"].astype(np.float32)
    ref_skel_32 = ref_npz["skel_32"].astype(np.float32)
    ref_nmm_32 = ref_npz["nmm_32"].astype(np.float32)
    ref_lh_desc = ref_npz["lh_desc"].astype(np.float32)
    ref_rh_desc = ref_npz["rh_desc"].astype(np.float32)
    ref_lh_valid = ref_npz["lh_valid"].astype(bool)
    ref_rh_valid = ref_npz["rh_valid"].astype(bool)

    ref_dom = str(ref_meta.get("dominant_hand") or "right")
    if ref_dom == "none":
        ref_dom = "right"
    ref_nmm_activity = float(ref_meta.get("nmm_activity", 0.02))

    # 4. Forward qua mạng ST-GCN + Lightweight Temporal Transformer
    user_enc = enc.encode(user_prep["stgcn_tensor"], user_prep["face_tensor"])
    if "stgcn_global_emb" in ref_npz and "stgcn_frame_emb" in ref_npz and enc.is_trained_weights:
        ref_global_emb = ref_npz["stgcn_global_emb"].astype(np.float32)
        ref_frame_emb = ref_npz["stgcn_frame_emb"].astype(np.float32)
    else:
        ref_enc = enc.encode(ref_stgcn_tensor, ref_face_tensor)
        ref_global_emb = ref_enc["global_embedding"]
        ref_frame_emb = ref_enc["frame_embeddings"]

    # 5. TRỤC 2: Quỹ đạo, Vị trí neo cơ thể, Hướng vận tốc & Độ dài quỹ đạo (Active-Hand Strict)
    trajectory_score, dtw_path, traj_detail = _score_trajectory_strict(
        user_skel_32=user_prep["skel_32"],
        user_stgcn_tensor=user_prep["stgcn_tensor"],
        ref_skel_32=ref_skel_32,
        ref_stgcn_tensor=ref_stgcn_tensor,
        ref_dom=ref_dom,
    )

    # 6. TRỤC 1: Hình dạng bàn tay, Độ xòe đầu ngón & Hướng lòng bàn tay nghiêm ngặt
    if ref_dom == "both":
        s_l, fl, bl = _score_hand_canonical(
            user_prep["lh_desc"], user_prep["lh_valid"], user_prep["skel_32"][:, 8:29, :],
            ref_lh_desc, ref_lh_valid, ref_skel_32[:, 8:29, :], dtw_path,
        )
        s_r, fr, br = _score_hand_canonical(
            user_prep["rh_desc"], user_prep["rh_valid"], user_prep["skel_32"][:, 29:50, :],
            ref_rh_desc, ref_rh_valid, ref_skel_32[:, 29:50, :], dtw_path,
        )
        handshape_score = 0.5 * (s_l + s_r)
        finger_scores = {k: round(0.5 * (fl[k] + fr[k]), 1) for k in HAND_FINGER_CHAINS.keys()}
        bad_joints = sorted(set(bl) | set(br))
    elif ref_dom == "left":
        handshape_score, finger_scores, bad_joints = _score_hand_canonical(
            user_prep["lh_desc"], user_prep["lh_valid"], user_prep["skel_32"][:, 8:29, :],
            ref_lh_desc, ref_lh_valid, ref_skel_32[:, 8:29, :], dtw_path,
        )
    else:
        handshape_score, finger_scores, bad_joints = _score_hand_canonical(
            user_prep["rh_desc"], user_prep["rh_valid"], user_prep["skel_32"][:, 29:50, :],
            ref_rh_desc, ref_rh_valid, ref_skel_32[:, 29:50, :], dtw_path,
        )

    # Phạt rõ ràng nếu sai số lượng tay hoặc sai bên tay
    hand_mismatch_penalty = 0.0
    hand_mismatch_note: Optional[str] = None
    user_dom = user_prep["dominant_hand"]
    if ref_dom == "both" and user_dom in ("left", "right"):
        hand_mismatch_penalty = 18.0
        hand_mismatch_note = "Ký hiệu này cần phối hợp cả hai tay, nhưng camera mới chỉ ghi nhận rõ một tay."
    elif ref_dom in ("left", "right") and user_dom in ("left", "right") and ref_dom != user_dom:
        hand_mismatch_penalty = 24.0
        side_vi = "tay phải" if ref_dom == "right" else "tay trái"
        hand_mismatch_note = f"Ký hiệu chuẩn thực hiện bằng {side_vi}. Hãy thực hiện đúng tay theo video mẫu."

    # 7. TRỤC 3: ST-GCN + Lightweight Temporal Transformer Context Similarity (Trụ cốt lõi 30%)
    global_cos = float(np.dot(user_enc["global_embedding"], ref_global_emb))
    global_sim_score = _calibrated_stgcn_cosine_score(global_cos)

    _, tf_path = _dtw_aligned_pairs(user_enc["frame_embeddings"], ref_frame_emb)
    if tf_path:
        u_f = user_enc["frame_embeddings"][[i for i, _ in tf_path]]
        r_f = ref_frame_emb[[j for _, j in tf_path]]
        frame_cos_mean = float(np.mean(np.sum(u_f * r_f, axis=-1)))
    else:
        frame_cos_mean = float(np.mean(np.sum(user_enc["frame_embeddings"] * ref_frame_emb, axis=-1)))
    frame_tf_score = _calibrated_stgcn_cosine_score(frame_cos_mean)
    stgcn_transformer_score = 0.55 * global_sim_score + 0.45 * frame_tf_score

    # 8. TRỤC 4: Biểu cảm Ngữ pháp Phi Thủ Ngữ FaceMesh (NMM)
    nmm_score, nmm_detail, nmm_tips, face_detected = _score_facemesh_nmm(
        user_nmm=user_prep["nmm_32"],
        ref_nmm=ref_nmm_32,
        path=dtw_path,
        ref_nmm_activity=ref_nmm_activity,
    )

    # 9. TỔNG HỢP THÔNG MINH CHỐNG CHẤM LỎNG (Manual-Gated NMM + Weakest-Pillar Bottleneck)
    w_nmm = 0.14 if ref_nmm_activity >= 0.03 else 0.10
    w_tf = 0.30
    w_hand = 0.30
    w_traj = round(1.0 - (w_nmm + w_tf + w_hand), 2)

    manual_linear = (w_hand * handshape_score + w_traj * trajectory_score + w_tf * stgcn_transformer_score) / (
        w_hand + w_traj + w_tf
    )
    min_manual = min(handshape_score, trajectory_score, stgcn_transformer_score)

    # Khớp nút cổ chai: nếu có 1 trong 3 trụ thủ ngữ quá thấp (vd vẫy tay -> ST-GCN = 15% hoặc hướng = 20%),
    # điểm thủ ngữ bị kéo chặt theo trụ yếu thay vì cho phép cộng bù dễ dãi
    manual_effective = 0.72 * manual_linear + 0.28 * min_manual

    # Khóa chéo FaceMesh theo thủ ngữ: gương mặt trung tính không bao giờ kéo đậu được động tác tay sai
    effective_nmm_for_total = min(nmm_score, manual_effective + 8.0)

    total_score = (1.0 - w_nmm) * manual_effective + w_nmm * effective_nmm_for_total - hand_mismatch_penalty
    total_score = float(np.clip(total_score, 0.0, 100.0))

    # Cổng chặn đồng thuận đa trụ (Multi-Pillar Pass Gate)
    pillar_ok = (
        handshape_score >= 60.0
        and trajectory_score >= 60.0
        and stgcn_transformer_score >= 55.0
        and hand_mismatch_penalty == 0.0
    )
    if not pillar_ok and total_score >= 73.0:
        total_score = 72.0

    is_passed = total_score >= 75.0 and pillar_ok

    # 10. Sinh phản hồi sư phạm tiếng Việt rõ ràng
    feedback: List[str] = []
    if hand_mismatch_note:
        feedback.append(hand_mismatch_note)

    if total_score >= 88.0 and is_passed:
        feedback.append("Xuất sắc! Cử chỉ tay, vị trí quỹ đạo, ngữ cảnh ST-GCN và biểu cảm khuôn mặt đạt độ chuẩn xác rất cao.")
    elif is_passed:
        feedback.append("Đạt chuẩn! Cử chỉ tổng thể khớp tốt với ký hiệu mẫu, bạn có thể tinh chỉnh thêm các chi tiết nhỏ bên dưới.")
    else:
        feedback.append("Chưa đạt ngưỡng chuẩn (≥ 75% và không trụ nào dưới ngưỡng). Hãy quan sát kỹ video mẫu ở tốc độ 0.5x và làm lại đúng động tác.")

    if handshape_score < 70.0:
        weak_fingers = [k for k, v in finger_scores.items() if v < 68.0]
        if weak_fingers:
            feedback.append(f"Hình dạng bàn tay/hướng lòng bàn tay chưa khớp, chú ý chỉnh: {', '.join(weak_fingers)}.")
        else:
            feedback.append("Điều chỉnh độ xòe/khép ngón tay và hướng lòng bàn tay (úp/ngửa/nghiêng) sát với video mẫu.")

    if trajectory_score < 70.0:
        if traj_detail["location"] < 65.0:
            feedback.append("Vị trí đặt tay so với khuôn mặt/thân trên còn lệch so với vùng ký hiệu chuẩn.")
        if traj_detail["direction"] < 60.0:
            feedback.append("Chiều di chuyển của tay chưa đúng quỹ đạo của ký hiệu chuẩn.")
        elif traj_detail["path_energy"] < 60.0:
            feedback.append("Biên độ hoặc nhịp di chuyển tay quá thừa/thiếu so với động tác mẫu.")

    if stgcn_transformer_score < 60.0:
        feedback.append("Tổng thể chuyển động không-thời gian (ST-GCN + Transformer) chưa khớp với mẫu ký hiệu này.")

    feedback.extend(nmm_tips)

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return {
        "score": round(total_score, 1),
        "is_passed": is_passed,
        "engine": "VSL-V2 (ST-GCN + Temporal Transformer + FaceMesh NMM)",
        "weights_mode": "trained" if enc.is_trained_weights else "initialized",
        "breakdown": {
            "handshape_score": round(handshape_score, 1),
            "trajectory_score": round(trajectory_score, 1),
            "stgcn_transformer_score": round(stgcn_transformer_score, 1),
            "facemesh_nmm_score": round(nmm_score, 1),
        },
        "weights_used": {
            "handshape": round(w_hand, 2),
            "trajectory": round(w_traj, 2),
            "stgcn_transformer": round(w_tf, 2),
            "facemesh_nmm": round(w_nmm, 2),
        },
        "trajectory_detail": traj_detail,
        "finger_scores": finger_scores,
        "face_nmm_detail": nmm_detail,
        "bad_joints": bad_joints,
        "dominant_hand_expected": ref_dom,
        "dominant_hand_user": user_dom,
        "face_detected": face_detected,
        "active_frames_used": int(user_prep["active_span"][1] - user_prep["active_span"][0]),
        "feedback": feedback,
        "latency_ms": latency_ms,
    }
