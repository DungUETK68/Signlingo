"""
Bộ kiểm thử tự động cho Signlingo V2:
  - Đồ thị khung xương 50 nút ST-GCN & Ma trận kề 3 phân vùng
  - Tiền xử lý One-Euro Filter, nội suy mất tay ngắn, cắt pha nghỉ, 12 đặc trưng FaceMesh NMM
  - Suy luận mạng ST-GCN + Lightweight Temporal Transformer (Pure-NumPy)
  - Thuật toán chấm điểm V2 (4 trục + chống đậu oan + độ nhạy biểu cảm FaceMesh + bất biến tốc độ)
  - FastAPI Router `/api/v2/*` (catalog, search không dấu, HTTP Range streaming, path traversal, evaluate)
  - Đảm bảo không làm hỏng thuật toán VSL400 V1 cũ (`/api/evaluate`).
"""

import pathlib
import sys
import numpy as np
import pytest

BACKEND_AI_DIR = pathlib.Path(__file__).resolve().parent.parent
if str(BACKEND_AI_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_AI_DIR))

from fastapi.testclient import TestClient
from vsl_stgcn_v2.config import (
    DANHMUC_VIDEOS_DIR,
    FEATURES_DIR,
    NUM_FACE_NMM_FEATURES,
    NUM_FACE_NMM_POINTS,
    NUM_SKELETON_NODES,
    TARGET_SEQ_LEN,
    build_stgcn_adjacency,
)
from vsl_stgcn_v2.preprocessing import (
    compute_face_nmm_features,
    interpolate_short_gaps,
    preprocess_v2_pipeline,
    resample_sequence,
)
from vsl_stgcn_v2.scoring import evaluate_v2_sign
from vsl_stgcn_v2.stgcn_transformer import VSLSTGCNTransformerNumpy


def _make_synthetic_sign(num_frames: int = 36, handedness: str = "right", smile_boost: float = 0.0, wave_dir: float = 1.0):
    """Sinh chuỗi khung xương 75 điểm + FaceMesh 34 điểm mô phỏng cử chỉ ký hiệu thực tế."""
    t_arr = np.linspace(0.0, 1.0, num_frames, dtype=np.float32)
    seq_75 = np.zeros((num_frames, 75, 3), dtype=np.float32)
    face_34 = np.zeros((num_frames, NUM_FACE_NMM_POINTS, 3), dtype=np.float32)

    for idx, u in enumerate(t_arr):
        # Upper body pose
        seq_75[idx, 0] = [0.50, 0.24, 0.0]   # Nose
        seq_75[idx, 11] = [0.62, 0.45, 0.0]  # Left shoulder
        seq_75[idx, 12] = [0.38, 0.45, 0.0]  # Right shoulder
        seq_75[idx, 13] = [0.68, 0.65, 0.0]
        seq_75[idx, 14] = [0.32, 0.65, 0.0]
        seq_75[idx, 15] = [0.64, 0.55, 0.0]
        seq_75[idx, 16] = [0.36 + 0.12 * wave_dir * np.sin(np.pi * u), 0.42 - 0.08 * u, -0.05]

        # Right hand (indices 54..74)
        if handedness in ("right", "both"):
            wx = 0.36 + 0.12 * wave_dir * np.sin(np.pi * u)
            wy = 0.42 - 0.08 * u
            seq_75[idx, 54] = [wx, wy, -0.05]
            for f_i in range(5):
                base_x = wx + (f_i - 2) * 0.015
                for seg in range(1, 5):
                    seq_75[idx, 54 + f_i * 4 + seg] = [base_x, wy - seg * 0.022, -0.05 - seg * 0.005]

        # Left hand (indices 33..53)
        if handedness in ("left", "both"):
            wx = 0.64 - 0.10 * wave_dir * np.sin(np.pi * u)
            wy = 0.44 - 0.06 * u
            seq_75[idx, 33] = [wx, wy, -0.05]
            for f_i in range(5):
                base_x = wx + (f_i - 2) * 0.015
                for seg in range(1, 5):
                    seq_75[idx, 33 + f_i * 4 + seg] = [base_x, wy - seg * 0.022, -0.05]

        # 34 FaceMesh NMM points
        # Left/Right eyes (10..15, 16..21)
        face_34[idx, 10] = [0.44, 0.21, 0.0]
        face_34[idx, 11] = [0.455, 0.202, 0.0]
        face_34[idx, 12] = [0.47, 0.202, 0.0]
        face_34[idx, 13] = [0.48, 0.21, 0.0]
        face_34[idx, 14] = [0.47, 0.218, 0.0]
        face_34[idx, 15] = [0.455, 0.218, 0.0]

        face_34[idx, 16] = [0.52, 0.21, 0.0]
        face_34[idx, 17] = [0.53, 0.202, 0.0]
        face_34[idx, 18] = [0.545, 0.202, 0.0]
        face_34[idx, 19] = [0.56, 0.21, 0.0]
        face_34[idx, 20] = [0.545, 0.218, 0.0]
        face_34[idx, 21] = [0.53, 0.218, 0.0]

        # Eyebrows (0..4, 5..9)
        brow_lift = smile_boost * 0.02 * np.sin(np.pi * u)
        for k in range(5):
            face_34[idx, k] = [0.44 + k * 0.01, 0.18 - brow_lift, 0.0]
            face_34[idx, 5 + k] = [0.52 + k * 0.01, 0.18 - brow_lift, 0.0]

        # Mouth (22..29)
        open_mouth = 0.006 + smile_boost * 0.025 * np.sin(np.pi * u)
        face_34[idx, 22] = [0.47, 0.28 - smile_boost * 0.012 * np.sin(np.pi * u), 0.0]
        face_34[idx, 23] = [0.53, 0.28 - smile_boost * 0.012 * np.sin(np.pi * u), 0.0]
        face_34[idx, 24] = [0.50, 0.278 - open_mouth * 0.4, 0.0]
        face_34[idx, 25] = [0.50, 0.282 + open_mouth * 0.6, 0.0]
        face_34[idx, 26] = [0.475, 0.28, 0.0]
        face_34[idx, 27] = [0.525, 0.28, 0.0]
        face_34[idx, 28] = [0.50, 0.273, 0.0]
        face_34[idx, 29] = [0.50, 0.288 + open_mouth * 0.5, 0.0]

        # Head pose anchors (30..33): nose, chin, left_cheek, right_cheek
        face_34[idx, 30] = [0.50, 0.24, -0.02]
        face_34[idx, 31] = [0.50, 0.33, 0.0]
        face_34[idx, 32] = [0.41, 0.25, 0.02]
        face_34[idx, 33] = [0.59, 0.25, 0.02]

    return seq_75, face_34


def test_stgcn_adjacency_structure():
    A = build_stgcn_adjacency()
    assert A.shape == (3, NUM_SKELETON_NODES, NUM_SKELETON_NODES)
    assert np.all(np.isfinite(A))
    assert np.allclose(A[0], np.eye(NUM_SKELETON_NODES))
    # Kiểm tra cầu nối cổ tay trái (8 -> 5) và cổ tay phải (29 -> 6)
    assert A[1, 8, 5] > 0.0
    assert A[1, 29, 6] > 0.0


def test_occlusion_interpolation_and_facemesh_nmm():
    seq_75, face_34 = _make_synthetic_sign(num_frames=30)
    # Giả lập mất tín hiệu bàn tay phải trong 2 khung hình liên tiếp
    rh = seq_75[:, 54:75, :].copy()
    rh[12:14] = 0.0
    recovered = interpolate_short_gaps(rh, max_gap=3)
    assert np.linalg.norm(recovered[12, 0]) > 0.1
    assert np.linalg.norm(recovered[13, 0]) > 0.1

    nmm = compute_face_nmm_features(face_34)
    assert nmm.shape == (30, NUM_FACE_NMM_FEATURES)
    assert np.all(nmm[:, 11] == 1.0)
    assert np.all(np.isfinite(nmm))


def test_stgcn_transformer_encoder_and_scoring_v2():
    enc = VSLSTGCNTransformerNumpy()
    ref_75, ref_face = _make_synthetic_sign(num_frames=36, handedness="right", smile_boost=0.8, wave_dir=1.0)
    ref_prep = preprocess_v2_pipeline(ref_75, ref_face, fps=15.0, trim_idle=True)
    ref_enc = enc.encode(ref_prep["stgcn_tensor"], ref_prep["face_tensor"])
    assert ref_enc["global_embedding"].shape == (128,)
    assert abs(float(np.linalg.norm(ref_enc["global_embedding"])) - 1.0) < 1e-4

    ref_npz = {
        **ref_prep,
        "stgcn_global_emb": ref_enc["global_embedding"],
        "stgcn_frame_emb": ref_enc["frame_embeddings"],
    }
    ref_meta = {
        "dominant_hand": ref_prep["dominant_hand"],
        "nmm_activity": ref_prep["nmm_activity"],
    }

    # 1. Cử chỉ trùng khớp hoàn toàn -> điểm rất cao (>= 92%)
    res_same = evaluate_v2_sign(ref_75, ref_face, ref_npz, ref_meta, fps=15.0, encoder=enc)
    assert res_same["score"] >= 92.0
    assert res_same["is_passed"] is True
    assert res_same["face_detected"] is True

    # 2. Biến đổi tốc độ chậm hơn (50 frames) + nhiễu nhẹ trên các khớp phát hiện được -> vẫn đạt chuẩn cao
    slow_base = resample_sequence(ref_75, 50)
    nz_mask = np.linalg.norm(slow_base, axis=-1, keepdims=True) > 1e-4
    slow_75 = np.where(
        nz_mask,
        slow_base + np.random.default_rng(1).normal(0, 0.004, (50, 75, 3)).astype(np.float32),
        0.0,
    ).astype(np.float32)
    slow_face = resample_sequence(ref_face, 50)
    res_slow = evaluate_v2_sign(slow_75, slow_face, ref_npz, ref_meta, fps=15.0, encoder=enc)
    assert res_slow["score"] >= 82.0
    assert res_slow["is_passed"] is True

    # 3. Chốt chặn chống đậu oan: camera tối / không có tay -> 0%
    empty_75 = np.zeros((25, 75, 3), dtype=np.float32)
    res_zero = evaluate_v2_sign(empty_75, None, ref_npz, ref_meta, fps=15.0, encoder=enc)
    assert res_zero["score"] == 0.0
    assert res_zero["is_passed"] is False

    # 4. Ngược tay (dùng tay trái thay vì tay phải) -> bị phạt rõ rệt thấp hơn nhiều bản đúng
    wrong_75, wrong_face = _make_synthetic_sign(num_frames=36, handedness="left", smile_boost=0.0, wave_dir=-1.0)
    res_wrong = evaluate_v2_sign(wrong_75, wrong_face, ref_npz, ref_meta, fps=15.0, encoder=enc)
    assert res_wrong["score"] < res_same["score"] - 25.0
    assert res_wrong["is_passed"] is False

    # 5. Chống chấm lỏng: vẫy tay liên tục 4 nhịp ngược chiều ở vùng ngực phải FAIL rõ rệt (< 60%)
    t_w = np.linspace(0.0, 1.0, 40, dtype=np.float32)
    wave_75, wave_face = _make_synthetic_sign(num_frames=40, handedness="right", smile_boost=0.0, wave_dir=1.0)
    for i, u in enumerate(t_w):
        wx = 0.25 + 0.14 * np.sin(5.0 * np.pi * u)
        wy = 0.60 + 0.05 * np.cos(5.0 * np.pi * u)
        dx = wx - wave_75[i, 54, 0]
        dy = wy - wave_75[i, 54, 1]
        wave_75[i, 54:75, 0] += dx
        wave_75[i, 54:75, 1] += dy
    res_wave = evaluate_v2_sign(wave_75, wave_face, ref_npz, ref_meta, fps=15.0, encoder=enc)
    assert res_wave["is_passed"] is False
    assert res_wave["score"] < 65.0


def test_fastapi_v2_router_and_v1_coexistence():
    import main as main_app

    client = TestClient(main_app.app)

    # 1. Kiểm tra V2 stats & topics
    r_stats = client.get("/api/v2/stats")
    assert r_stats.status_code == 200
    st = r_stats.json()
    assert st["totalConcepts"] == 3324
    assert st["totalVideos"] == 4364
    assert st["topicsCount"] == 21

    r_topics = client.get("/api/v2/topics")
    assert r_topics.status_code == 200
    assert len(r_topics.json()["topics"]) == 21

    # 2. Kiểm tra tìm kiếm không dấu + lọc vùng miền
    r_cat = client.get("/api/v2/catalog", params={"search": "dia chi", "region": "B", "page_size": 10})
    assert r_cat.status_code == 200
    cat_data = r_cat.json()
    assert cat_data["total"] >= 1
    assert any("địa chỉ" in item["word"].lower() for item in cat_data["items"])

    # 3. Kiểm tra bảo vệ Path Traversal ở video endpoint
    r_trav = client.get("/api/v2/videos/..%2F..%2Fwindows%2Fwin.ini")
    assert r_trav.status_code in (400, 403, 404)

    # 4. Kiểm tra HTTP Range 206 stream trực tiếp từ thư mục cục bộ & chấm điểm POST /api/v2/evaluate
    if DANHMUC_VIDEOS_DIR.exists():
        first_item = cat_data["items"][0]
        first_var = first_item["variants"][0]
        vid_url = first_var["videoUrl"]
        r_range = client.get(vid_url, headers={"Range": "bytes=0-1023"})
        assert r_range.status_code == 206
        assert len(r_range.content) == 1024

        # Gửi thử POST /api/v2/evaluate với khung hình rỗng -> phải kích hoạt chốt chặn 0%
        r_eval = client.post(
            "/api/v2/evaluate",
            json={
                "concept_id": first_item["id"],
                "orig_stem": first_var["origStem"],
                "landmarks_75": [[[0.0, 0.0, 0.0]] * 75] * 10,
                "face_landmarks": [[[0.0, 0.0, 0.0]] * NUM_FACE_NMM_POINTS] * 10,
                "fps": 15.0,
            },
        )
        assert r_eval.status_code == 200
        ev_data = r_eval.json()
        assert ev_data["score"] == 0.0
        assert ev_data["is_passed"] is False
        assert "breakdown" in ev_data and "facemesh_nmm_score" in ev_data["breakdown"]

    # 5. Đảm bảo thuật toán V1 cũ vẫn tồn tại độc lập
    r_v1 = client.post("/api/evaluate/cam_on", json={"landmarks": [[[0.0, 0.0, 0.0]] * 75] * 10})
    assert r_v1.status_code == 200
    assert "overall_score" in r_v1.json()
