import json
import os
import sys
import numpy as np
import pytest
from fastapi.testclient import TestClient

BACKEND_AI_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_AI_DIR not in sys.path:
    sys.path.insert(0, BACKEND_AI_DIR)

import main as ai_main  # noqa: E402
from tests.test_ai_service import (  # noqa: E402
    build_75_sequence,
    make_open_hand_landmarks,
    make_curled_fist_landmarks,
)


@pytest.fixture()
def camera_test_env(tmp_path, monkeypatch):
    """Môi trường cô lập chứa mẫu chuẩn 1 tay ('cam_on') và 2 tay ('gia_dinh') cho kiểm thử điều kiện camera."""
    bench_dir = tmp_path / "benchmarks"
    bench_dir.mkdir()
    monkeypatch.setattr(ai_main, "BENCHMARKS_DIR", str(bench_dir))
    monkeypatch.setattr(ai_main, "BENCHMARK_CACHE", {})

    ref_cam_on = build_75_sequence(
        num_frames=20,
        right_start=(0.52, 0.30),
        right_end=(0.70, 0.46),
    )
    np.save(bench_dir / "cam_on_benchmark.npy", ref_cam_on)
    (bench_dir / "cam_on_meta.json").write_text(
        json.dumps({"word": "Cảm ơn", "slug": "cam_on", "fps": 25.0}, ensure_ascii=False),
        encoding="utf-8",
    )

    ref_two_hand = build_75_sequence(
        num_frames=20,
        right_start=(0.52, 0.35),
        right_end=(0.78, 0.42),
        left_start=(0.48, 0.35),
        left_end=(0.22, 0.42),
    )
    np.save(bench_dir / "gia_dinh_benchmark.npy", ref_two_hand)
    (bench_dir / "gia_dinh_meta.json").write_text(
        json.dumps({"word": "Gia đình", "slug": "gia_dinh", "fps": 25.0}, ensure_ascii=False),
        encoding="utf-8",
    )

    return {
        "client": TestClient(ai_main.app),
        "ref_cam_on": ref_cam_on,
        "ref_two_hand": ref_two_hand,
    }


def transform_person_in_frame(seq: np.ndarray, scale: float = 1.0, dx: float = 0.0, dy: float = 0.0) -> np.ndarray:
    """Biến đổi tỷ lệ (ngồi gần/xa) và dịch chuyển (ngồi lệch trái/phải/trên/dưới) quanh tâm vai (0.50, 0.45)."""
    out = seq.copy()
    center = np.array([0.50, 0.45, 0.0], dtype=np.float32)
    shift = np.array([dx, dy, 0.0], dtype=np.float32)
    for t in range(out.shape[0]):
        mask = np.any(out[t] != 0, axis=1)
        out[t, mask] = (out[t, mask] - center) * scale + center + shift
    return out


# =============================================================================
# NHÓM 1: CAMERA NHIỄU (NOISE / JITTER / IMPULSE SPIKES)
# =============================================================================

def test_tc_aicam_01_mild_camera_noise_jitter_still_passes(camera_test_env):
    """TC-AICAM-01: Nhiễu hạt webcam mức nhẹ (sigma=0.005) — người học làm đúng vẫn phải Đạt (>= 80%)."""
    rng = np.random.default_rng(42)
    noisy = camera_test_env["ref_cam_on"].copy()
    mask = np.any(noisy != 0, axis=2)
    noise = rng.normal(0.0, 0.005, size=noisy.shape).astype(np.float32)
    noisy[mask] += noise[mask]

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": noisy.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 80.0


def test_tc_aicam_02_severe_camera_noise_degrades_score_safely(camera_test_env):
    """TC-AICAM-02: Nhiễu cực mạnh (sigma=0.12) làm vỡ khung ngón tay — không crash, hạ điểm và cảnh báo."""
    rng = np.random.default_rng(99)
    heavy_noise = camera_test_env["ref_cam_on"].copy()
    mask = np.any(heavy_noise != 0, axis=2)
    heavy_noise[mask] += rng.normal(0.0, 0.12, size=heavy_noise.shape).astype(np.float32)[mask]

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": heavy_noise.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert np.isfinite(body["overall_score"])
    assert body["angle_score"] < 85.0
    assert len(body["feedbacks"]) > 0


def test_tc_aicam_03_impulse_tracking_spikes_do_not_crash(camera_test_env):
    """TC-AICAM-03: Nhiễu gai đột biến (2 khung hình tay văng sát mép [0.99, 0.99]) — hệ thống vẫn ổn định."""
    spiky = camera_test_env["ref_cam_on"].copy()
    spiky[5, 54:75] = np.array([0.99, 0.99, 0.0], dtype=np.float32)
    spiky[12, 54:75] = np.array([0.01, 0.98, 0.0], dtype=np.float32)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": spiky.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert 0.0 <= body["overall_score"] <= 100.0
    assert isinstance(body["feedbacks"], list)


# =============================================================================
# NHÓM 2: CAMERA MỜ / RỚT KHUNG HÌNH / TỐC ĐỘ NHANH-CHẬM
# =============================================================================

def test_tc_aicam_04_moderate_blur_35_percent_hand_drop_still_recovers(camera_test_env):
    """TC-AICAM-04: Camera hơi mờ / giật lag trên Android mất 35% khung tay rải rác — vẫn lọc frame hợp lệ và chấm Đạt."""
    blurred = camera_test_env["ref_cam_on"].copy()
    for t in [2, 4, 7, 10, 13, 16, 18]:
        blurred[t, 54:75] = 0.0  # Rớt mất dấu tay ở 7/20 frames (35%)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": blurred.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 80.0


def test_tc_aicam_05_extreme_blur_90_percent_drop_rejected_with_guidance(camera_test_env):
    """TC-AICAM-05: Camera mờ nặng mất 90% khung tay (chỉ còn 2/20 frame thấy tay) — phải chấm Trượt (0đ) và nhắc ánh sáng/độ nét."""
    severely_blurred = camera_test_env["ref_cam_on"].copy()
    for t in range(20):
        if t not in (8, 9):
            severely_blurred[t, 54:75] = 0.0

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": severely_blurred.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert body["overall_score"] == 0.0
    assert len(body["bad_joints"]) == 21
    assert any("Không phát hiện bàn tay" in fb for fb in body["feedbacks"])


def test_tc_aicam_06_fast_and_slow_signing_speed_invariance(camera_test_env):
    """TC-AICAM-06: Thực hiện cử chỉ rất nhanh (8 frames) hoặc rất chậm (50 frames) — đều bất biến thời lượng và Đạt."""
    fast_seq = build_75_sequence(num_frames=8, right_start=(0.52, 0.30), right_end=(0.70, 0.46))
    slow_seq = build_75_sequence(num_frames=50, right_start=(0.52, 0.30), right_end=(0.70, 0.46))

    r_fast = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": fast_seq.tolist()})
    r_slow = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": slow_seq.tolist()})

    assert r_fast.status_code == 200 and r_fast.json()["passed"] is True
    assert r_slow.status_code == 200 and r_slow.json()["passed"] is True


# =============================================================================
# NHÓM 3: CAMERA TỐI ĐEN / CHE ỐNG KÍNH / ÁNH SÁNG YẾU KHÔNG THẤY TAY
# =============================================================================

def test_tc_aicam_07_pitch_dark_all_zero_frames_returns_zero_fail(camera_test_env):
    """TC-AICAM-07: Camera tối đen / bị che hoàn toàn (20 frames toàn số 0) — tuyệt đối không chấm đậu oan, trả 0.0."""
    dark_seq = np.zeros((20, 75, 3), dtype=np.float32)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": dark_seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert body["overall_score"] == 0.0
    assert body["bad_joints"] == list(range(21))
    assert any("tối" in fb.lower() or "không phát hiện bàn tay" in fb.lower() for fb in body["feedbacks"])


def test_tc_aicam_08_dim_lighting_pose_visible_but_no_hands_detected(camera_test_env):
    """TC-AICAM-08: Phòng tối chỉ nhận bóng thân người (Pose có), mất sạch 2 bàn tay — trả 0.0 và không cho qua."""
    no_hands = build_75_sequence(num_frames=20, right_start=None, right_end=None, left_start=None, left_end=None)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": no_hands.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert body["overall_score"] == 0.0
    assert any("bàn tay" in fb.lower() for fb in body["feedbacks"])


# =============================================================================
# NHÓM 4: KHOẢNG CÁCH NGỒI — QUÁ GẦN / QUÁ XA CAMERA
# =============================================================================

def test_tc_aicam_09_sitting_close_but_shoulders_visible_scale_invariant(camera_test_env):
    """TC-AICAM-09: Ngồi gần camera (phóng to 1.9x, d_shoulder=0.57 vẫn trong khung) — bất biến tỷ lệ và Đạt (>= 85%)."""
    close_seq = transform_person_in_frame(camera_test_env["ref_cam_on"], scale=1.9)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": close_seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 85.0


def test_tc_aicam_10_sitting_too_close_cropped_shoulders_and_head_gives_framing_hint(camera_test_env):
    """TC-AICAM-10: Ngồi quá sát camera cắt mất hoàn toàn 2 vai & đầu (Pose=0), tay lệch mép — không crash và nhắc lùi lại."""
    extreme_close = transform_person_in_frame(camera_test_env["ref_cam_on"], scale=2.6, dx=0.25, dy=0.25)
    extreme_close[:, :33, :] = 0.0  # Mất toàn bộ Pose do ngồi quá sát ống kính

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": extreme_close.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert np.isfinite(body["overall_score"])
    assert any("hai vai" in fb.lower() or "quá gần" in fb.lower() for fb in body["feedbacks"])


def test_tc_aicam_11_sitting_moderately_far_scale_invariant(camera_test_env):
    """TC-AICAM-11: Ngồi xa vừa (thu nhỏ 0.5x, d_shoulder=0.15 > 0.08) — chuẩn hóa vai giữ đúng độ chính xác (Đạt)."""
    far_ok_seq = transform_person_in_frame(camera_test_env["ref_cam_on"], scale=0.5)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": far_ok_seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 85.0


def test_tc_aicam_12_sitting_too_far_below_shoulder_threshold_warns_user(camera_test_env):
    """TC-AICAM-12: Ngồi quá xa camera (thu nhỏ 0.2x -> d_shoulder=0.06 < 0.08) — phát hiện quá xa và nhắc tiến lại gần."""
    too_far = transform_person_in_frame(camera_test_env["ref_cam_on"], scale=0.20, dy=0.18)

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": too_far.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert np.isfinite(body["overall_score"])
    if not body["passed"]:
        assert any("quá xa" in fb.lower() or "tiến lại gần" in fb.lower() for fb in body["feedbacks"])


# =============================================================================
# NHÓM 5: NGỒI LỆCH KHUNG HÌNH / BỊ CẮT 1 BÊN VAI / TAY VƯỢT BIÊN
# =============================================================================

def test_tc_aicam_13_sitting_off_center_left_and_right_translation_invariant(camera_test_env):
    """TC-AICAM-13: Ngồi lệch hẳn sang mép trái (dx=-0.22) hoặc mép phải (dx=+0.22) nhưng đủ 2 vai — bất biến dịch chuyển và Đạt."""
    shifted_left = transform_person_in_frame(camera_test_env["ref_cam_on"], dx=-0.22, dy=-0.05)
    shifted_right = transform_person_in_frame(camera_test_env["ref_cam_on"], dx=0.22, dy=0.05)

    r_l = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": shifted_left.tolist()})
    r_r = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": shifted_right.tolist()})

    assert r_l.status_code == 200 and r_l.json()["passed"] is True
    assert r_r.status_code == 200 and r_r.json()["passed"] is True


def test_tc_aicam_14_off_center_one_shoulder_cropped_falls_back_to_nose(camera_test_env):
    """TC-AICAM-14: Ngồi lệch mép bị cắt mất vai trái (frame[11]=0), chỉ còn vai phải và mũi — fallback theo mũi an toàn."""
    one_shoulder = transform_person_in_frame(camera_test_env["ref_cam_on"], dx=-0.28)
    one_shoulder[:, 11, :] = 0.0  # Cắt mất vai trái ra khỏi mép khung hình

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": one_shoulder.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert 0.0 <= body["overall_score"] <= 100.0
    assert np.isfinite(body["angle_score"]) and np.isfinite(body["position_score"])


def test_tc_aicam_15_hand_leaves_frame_mid_gesture_and_out_of_bounds_coords(camera_test_env):
    """TC-AICAM-15: Tay vung ra ngoài biên khung hình (x > 1.15 hoặc mất nửa cuối chuỗi) — không lỗi, phản ánh đúng sụt giảm."""
    cropped_hand = camera_test_env["ref_cam_on"].copy()
    # 5 frame cuối tay văng khỏi khung hình (mất dấu) và 3 frame trước đó vượt biên x > 1.15
    cropped_hand[12:15, 54:75, 0] += 0.55
    cropped_hand[15:, 54:75, :] = 0.0

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": cropped_hand.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert 0.0 <= body["overall_score"] <= 100.0


# =============================================================================
# NHÓM 6: KHÔNG ĐỦ KHUNG XƯƠNG / KHUẤT NGÓN / DỮ LIỆU HỎNG (NaN, Inf, SAI SHAPE)
# =============================================================================

def test_tc_aicam_16_partial_finger_occlusion_inside_hand_no_div_by_zero(camera_test_env):
    """TC-AICAM-16: Khuất 2 ngón tay (ngón áp út & ngón út bị về [0,0,0]) — không chia cho 0 và bắt đúng bad_joints."""
    partial_hand = camera_test_env["ref_cam_on"].copy()
    # Che khuất ngón áp út (13..16) và ngón út (17..20) trong tay phải (offset 54)
    partial_hand[:, 54 + 13 : 54 + 21, :] = 0.0

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": partial_hand.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert np.isfinite(body["angle_score"])
    assert 16 in body["bad_joints"] and 20 in body["bad_joints"]
    assert any("Ngón áp út" in fb or "Ngón út" in fb for fb in body["feedbacks"])


def test_tc_aicam_17_missing_pose_and_intermittent_hand_drop_over_50_percent(camera_test_env):
    """TC-AICAM-17: Mất sạch thân trên (Pose=0) kèm rơi 60% khung tay + sai tư thế ngón — báo đủ cảnh báo vai & tín hiệu ngắt quãng."""
    broken = build_75_sequence(
        num_frames=20,
        right_start=(0.80, 0.80),
        right_end=(0.85, 0.85),
        curled=True,
        include_shoulders=False,
        include_nose=False,
    )
    # Rơi 12/20 frames tay (60% > 45%) nhưng vẫn còn 8 frames >= 3
    for t in range(0, 12):
        broken[t, 54:75, :] = 0.0

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": broken.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    joined = " | ".join(body["feedbacks"]).lower()
    assert "hai vai" in joined
    assert "ngắt quãng" in joined


def test_tc_aicam_18_nan_and_inf_landmarks_sanitized_no_500_error(camera_test_env):
    """TC-AICAM-18: Dữ liệu lỗi chứa NaN / +Inf / -Inf từ MediaPipe WASM — được làm sạch, không gây HTTP 500."""
    corrupted = camera_test_env["ref_cam_on"].copy()
    corrupted[3, 11, 0] = np.nan
    corrupted[4, 54, 1] = np.inf
    corrupted[6, 62, 2] = -np.inf

    # Gọi trực tiếp process_evaluation (vì JSON chuẩn không truyền được NaN literal qua mạng, nhưng WASM/internal có thể tạo ra)
    body = ai_main.process_evaluation(corrupted.tolist(), word_slug="cam_on")
    assert np.isfinite(body["overall_score"])
    assert np.isfinite(body["angle_score"])
    assert np.isfinite(body["position_score"])
    assert 0.0 <= body["overall_score"] <= 100.0


def test_tc_aicam_19_malformed_skeleton_shape_returns_safe_fail_not_500(camera_test_env):
    """TC-AICAM-19: Mảng không đủ 75 điểm mốc (VD chỉ có 33 điểm Pose, không có mảng tay) hoặc rỗng — trả 0.0 an toàn, không crash IndexError."""
    client = camera_test_env["client"]

    only_33_pose = np.zeros((15, 33, 3), dtype=np.float32).tolist()
    r_33 = client.post("/api/evaluate/cam_on", json={"landmarks": only_33_pose})
    assert r_33.status_code == 200
    assert r_33.json()["passed"] is False
    assert r_33.json()["overall_score"] == 0.0
    assert any("75 điểm mốc" in fb for fb in r_33.json()["feedbacks"])

    # Chuỗi 2D (x, y thiếu z) vẫn tự đệm z=0 an toàn và chấm điểm bình thường
    only_xy = camera_test_env["ref_cam_on"][:, :, :2].tolist()
    r_2d = client.post("/api/evaluate/cam_on", json={"landmarks": only_xy})
    assert r_2d.status_code == 200
    assert r_2d.json()["passed"] is True


def test_tc_aicam_20_background_second_hand_jitter_does_not_confuse_dominant_hand(camera_test_env):
    """TC-AICAM-20: Tay không thuận rung nhẹ ở nền (biên độ nhỏ < 0.05) không làm sai nhận diện tay chủ đạo."""
    seq = camera_test_env["ref_cam_on"].copy()
    # Tay trái đặt tĩnh ở mép dưới rung nhẹ 0.01
    for t in range(len(seq)):
        seq[t, 33:54] = make_open_hand_landmarks(wrist_xy=(0.25 + (t % 2) * 0.008, 0.78))

    res = camera_test_env["client"].post("/api/evaluate/cam_on", json={"landmarks": seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 85.0
