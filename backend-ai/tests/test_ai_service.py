import json
import io
import os
import sys
import numpy as np
import pytest
from fastapi.testclient import TestClient

# Đảm bảo import được main.py từ thư mục backend-ai
BACKEND_AI_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_AI_DIR not in sys.path:
    sys.path.insert(0, BACKEND_AI_DIR)

import main as ai_main  # noqa: E402


def make_open_hand_landmarks(wrist_xy=(0.65, 0.35), hand_scale=0.12):
    """Sinh 21 điểm bàn tay mở thẳng tự nhiên (Open-B) có tỷ lệ duỗi ~1.0."""
    wx, wy = wrist_xy
    pts = np.zeros((21, 3), dtype=np.float32)
    pts[0] = [wx, wy, 0.0]
    finger_angles = [-0.45, -0.20, 0.0, 0.20, 0.42]
    chains = [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
        [17, 18, 19, 20],
    ]
    for angle, chain in zip(finger_angles, chains):
        dx = float(np.sin(angle)) * hand_scale * 0.25
        dy = -float(np.cos(angle)) * hand_scale * 0.25
        for step_idx, joint_idx in enumerate(chain, start=1):
            pts[joint_idx] = [wx + dx * step_idx, wy + dy * step_idx, 0.0]
    return pts


def make_curled_fist_landmarks(wrist_xy=(0.65, 0.35), hand_scale=0.12):
    """Sinh 21 điểm bàn tay nắm gập lại (tỷ lệ duỗi < 0.55) để test bắt lỗi ngón tay."""
    wx, wy = wrist_xy
    pts = np.zeros((21, 3), dtype=np.float32)
    pts[0] = [wx, wy, 0.0]
    chains = [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
        [17, 18, 19, 20],
    ]
    for f_i, chain in enumerate(chains):
        base_x = wx + (f_i - 2) * 0.015
        pts[chain[0]] = [base_x, wy - hand_scale * 0.35, 0.0]
        pts[chain[1]] = [base_x + 0.02, wy - hand_scale * 0.65, 0.0]
        pts[chain[2]] = [base_x - 0.02, wy - hand_scale * 0.45, 0.0]
        pts[chain[3]] = [base_x, wy - hand_scale * 0.36, 0.0]  # Đầu ngón gập sát gốc MCP
    return pts


def build_75_sequence(
    num_frames=20,
    right_start=(0.55, 0.35),
    right_end=(0.72, 0.48),
    left_start=None,
    left_end=None,
    curled=False,
    include_shoulders=True,
    include_nose=True,
):
    """Tạo chuỗi (T, 75, 3) mô phỏng dữ liệu MediaPipe Holistic chuẩn của Signlingo."""
    seq = np.zeros((num_frames, 75, 3), dtype=np.float32)
    hand_fn = make_curled_fist_landmarks if curled else make_open_hand_landmarks

    for t in range(num_frames):
        alpha = t / max(1, num_frames - 1)
        if include_nose:
            seq[t, 0] = [0.50, 0.22, 0.0]
        if include_shoulders:
            seq[t, 11] = [0.35, 0.45, 0.0]  # Vai trái
            seq[t, 12] = [0.65, 0.45, 0.0]  # Vai phải (d_shoulder = 0.30)

        if right_start is not None and right_end is not None:
            rx = right_start[0] + alpha * (right_end[0] - right_start[0])
            ry = right_start[1] + alpha * (right_end[1] - right_start[1])
            seq[t, 54:75] = hand_fn((rx, ry))

        if left_start is not None and left_end is not None:
            lx = left_start[0] + alpha * (left_end[0] - left_start[0])
            ly = left_start[1] + alpha * (left_end[1] - left_start[1])
            seq[t, 33:54] = hand_fn((lx, ly))

    return seq


@pytest.fixture()
def isolated_ai_env(tmp_path, monkeypatch):
    """Cô lập hoàn toàn thư mục benchmarks, uploads và custom_words.json trong mỗi test."""
    bench_dir = tmp_path / "benchmarks"
    bench_dir.mkdir()
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir()
    custom_words_file = tmp_path / "custom_words.json"

    monkeypatch.setattr(ai_main, "BENCHMARKS_DIR", str(bench_dir))
    monkeypatch.setattr(ai_main, "FRONTEND_UPLOADS_DIR", str(uploads_dir))
    monkeypatch.setattr(ai_main, "CUSTOM_WORDS_FILE", str(custom_words_file))
    monkeypatch.setattr(ai_main, "BENCHMARK_CACHE", {})

    # Tạo 1 mẫu chuẩn 1 tay ("cam_on") và 1 mẫu chuẩn 2 tay ("gia_dinh")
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

    client = TestClient(ai_main.app)
    return {
        "client": client,
        "bench_dir": bench_dir,
        "uploads_dir": uploads_dir,
        "ref_cam_on": ref_cam_on,
        "ref_two_hand": ref_two_hand,
    }


def test_tc_ai_01_root_health_and_benchmarks_endpoints(isolated_ai_env):
    """TC-AI-01: Kiểm tra endpoints /, /api/health và /api/benchmarks."""
    client = isolated_ai_env["client"]

    r_root = client.get("/")
    assert r_root.status_code == 200
    assert r_root.json()["status"] == "online"
    assert r_root.json()["benchmarks_loaded"] == 2
    assert r_root.json()["passing_threshold"] == 80.0

    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "healthy"
    assert r_health.json()["benchmarks"] == 2

    r_bench = client.get("/api/benchmarks")
    assert r_bench.status_code == 200
    assert r_bench.json()["total"] == 2


def test_tc_ai_02_spatial_normalization_and_fallbacks():
    """TC-AI-02: Kiểm tra chuẩn hóa tọa độ theo 2 vai, fallback theo mũi và fallback mặc định."""
    # 1. Có đủ 2 vai
    seq_shoulders = build_75_sequence(num_frames=3, include_shoulders=True)
    norm_s = ai_main.normalize_spatial(seq_shoulders)
    # Tâm hai vai (0.50, 0.45) sau chuẩn hóa phải dịch về (0, 0) trung bình giữa vai trái (-0.5) & vai phải (+0.5)
    assert np.isclose(norm_s[0, 11, 0], -0.5, atol=1e-4)
    assert np.isclose(norm_s[0, 12, 0], 0.5, atol=1e-4)
    # Các điểm bằng 0 (tay trái không có trong khung) vẫn giữ nguyên 0
    assert np.all(norm_s[0, 33:54] == 0)

    # 2. Vai bị khuất -> fallback dựa vào mũi (frame[0])
    seq_nose = build_75_sequence(num_frames=3, include_shoulders=False, include_nose=True)
    norm_n = ai_main.normalize_spatial(seq_nose)
    assert np.isfinite(norm_n).all()

    # 3. Cả vai và mũi đều bằng 0 -> fallback tâm (0.5, 0.5)
    seq_none = build_75_sequence(num_frames=3, include_shoulders=False, include_nose=False)
    norm_z = ai_main.normalize_spatial(seq_none)
    assert np.isfinite(norm_z).all()


def test_tc_ai_03_helper_kinematics_functions():
    """TC-AI-03: Kiểm tra tính độ duỗi ngón, đếm dao động vẫy tay và phát hiện khoảng chuyển động."""
    open_h = make_open_hand_landmarks()
    curled_h = make_curled_fist_landmarks()
    chain_index = ai_main.FINGER_CHAINS["Ngón trỏ"]

    assert ai_main.get_finger_extension(open_h, chain_index) >= 0.95
    assert ai_main.get_finger_extension(curled_h, chain_index) < 0.50

    wave_signal = np.array([0.0, 0.15, -0.05, 0.18, -0.02, 0.16], dtype=np.float32)
    assert ai_main.count_macro_oscillations(wave_signal, min_amplitude=0.08) >= 3

    short_hand = np.zeros((3, 21, 3), dtype=np.float32)
    s_f, e_f, _, _ = ai_main.detect_active_motion_range(short_hand)
    assert (s_f, e_f) == (0, 2)


def test_tc_ai_04_evaluate_exact_match_passes_high_score(isolated_ai_env):
    """TC-AI-04: Cử chỉ khớp mẫu chuẩn đạt >= 90 điểm, passed = True, không có khớp lỗi."""
    client = isolated_ai_env["client"]
    landmarks = isolated_ai_env["ref_cam_on"].tolist()

    res = client.post("/api/evaluate/cam-on", json={"landmarks": landmarks})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 90.0
    assert body["bad_joints"] == []
    assert any("Tuyệt vời" in fb for fb in body["feedbacks"])


def test_tc_ai_05_evaluate_left_handed_mirror_equivalence(isolated_ai_env):
    """TC-AI-05: Người thuận tay trái thực hiện đối xứng gương vẫn được đồng bộ trục X và chấm Đạt."""
    client = isolated_ai_env["client"]
    # Đối xứng gương qua tâm cơ thể x = 0.50: (0.52 -> 0.48), (0.70 -> 0.30)
    left_mirror_seq = build_75_sequence(
        num_frames=20,
        right_start=None,
        right_end=None,
        left_start=(0.48, 0.30),
        left_end=(0.30, 0.46),
    )
    # Đảo dấu dx của các ngón tay trái cho đúng đối xứng gương
    for t in range(len(left_mirror_seq)):
        wx = left_mirror_seq[t, 33, 0]
        left_mirror_seq[t, 33:54, 0] = 2 * wx - left_mirror_seq[t, 33:54, 0]

    res = client.post("/api/evaluate/cam_on", json={"landmarks": left_mirror_seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is True
    assert body["overall_score"] >= 85.0


def test_tc_ai_06_evaluate_curled_fingers_wrong_location_and_reverse_direction(isolated_ai_env):
    """TC-AI-06: Bắt lỗi đầy đủ khi gập sai ngón tay, đặt tay sai vị trí và đi ngược hướng mẫu."""
    client = isolated_ai_env["client"]
    wrong_seq = build_75_sequence(
        num_frames=20,
        right_start=(0.82, 0.85),  # Hạ tay lệch hẳn xuống hông và đi ngược lên
        right_end=(0.55, 0.65),
        curled=True,
    )

    res = client.post("/api/evaluate/cam_on", json={"landmarks": wrong_seq.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert body["passed"] is False
    assert body["angle_score"] < 60.0
    assert body["position_score"] < 60.0
    assert len(body["bad_joints"]) > 0
    joined_fb = " | ".join(body["feedbacks"])
    assert "tư thế ngón tay" in joined_fb
    assert "vị trí" in joined_fb.lower()
    assert "hướng" in joined_fb.lower()


def test_tc_ai_07_evaluate_two_handed_sign_missing_second_hand(isolated_ai_env):
    """TC-AI-07: Ký hiệu 2 tay ("Gia đình") nhưng người học chỉ giơ 1 tay phải bị trừ điểm và nhắc nhở."""
    client = isolated_ai_env["client"]
    one_hand_only = build_75_sequence(
        num_frames=20,
        right_start=(0.52, 0.35),
        right_end=(0.78, 0.42),
        left_start=None,
        left_end=None,
    )

    res = client.post("/api/evaluate/gia_dinh", json={"landmarks": one_hand_only.tolist()})
    assert res.status_code == 200
    body = res.json()
    assert any("CẢ 2 BÀN TAY" in fb for fb in body["feedbacks"])


def test_tc_ai_08_evaluate_too_short_sequence_and_empty_benchmarks(tmp_path, monkeypatch):
    """TC-AI-08: Xử lý an toàn khi chuỗi dưới 5 khung hình hoặc khi thư mục benchmark trống."""
    empty_dir = tmp_path / "empty_bench"
    empty_dir.mkdir()
    monkeypatch.setattr(ai_main, "BENCHMARKS_DIR", str(empty_dir))
    monkeypatch.setattr(ai_main, "BENCHMARK_CACHE", {})

    client = TestClient(ai_main.app)
    seq_valid = build_75_sequence(num_frames=10).tolist()
    r_missing = client.post("/api/evaluate/unknown_word", json={"landmarks": seq_valid})
    assert r_missing.status_code == 200
    assert r_missing.json()["overall_score"] == 0.0
    assert r_missing.json()["passed"] is False

    # Khi có benchmark nhưng chuỗi đầu vào quá ngắn (< 5 frames)
    np.save(empty_dir / "cam_on_benchmark.npy", build_75_sequence(num_frames=12))
    (empty_dir / "cam_on_meta.json").write_text(json.dumps({"word": "Cảm ơn"}), encoding="utf-8")
    short_seq = build_75_sequence(num_frames=3).tolist()
    r_short = client.post("/api/evaluate/cam_on", json={"landmarks": short_seq})
    assert r_short.status_code == 200
    assert r_short.json()["passed"] is False
    assert len(r_short.json()["bad_joints"]) == 21


def test_tc_ai_09_upload_video_and_custom_words_crud(isolated_ai_env):
    """TC-AI-09: Kiểm thử upload video MP4 và toàn bộ vòng đời CRUD /api/words trên Backend AI."""
    client = isolated_ai_env["client"]
    uploads_dir = isolated_ai_env["uploads_dir"]

    # 1. Upload video
    fake_mp4 = io.BytesIO(b"\x00\x00\x00\x18ftypmp42fakevideodata")
    up_res = client.post(
        "/api/upload_video",
        files={"file": ("demo_sign.mp4", fake_mp4, "video/mp4")},
    )
    assert up_res.status_code == 200
    up_json = up_res.json()
    assert up_json["success"] is True
    assert up_json["videoUrl"].startswith("/uploads/video_")
    assert (uploads_dir / up_json["filename"]).exists()

    # 2. Thêm từ tùy chỉnh mới
    add_res = client.post(
        "/api/words",
        json={
            "id": "w-custom-test-1",
            "word": "Trà Đá",
            "topic": "food",
            "topicLabel": "Ẩm thực",
            "dialect": "Miền Bắc",
            "description": "Ký hiệu gọi trà đá",
            "videoFront": up_json["videoUrl"],
        },
    )
    assert add_res.status_code == 200
    assert add_res.json()["word"]["word"] == "Trà Đá"

    # 3. Đọc danh sách & Cập nhật đè theo cùng ID (không bị nhân đôi)
    client.post(
        "/api/words",
        json={
            "id": "w-custom-test-1",
            "word": "Trà Đá Hà Nội",
            "topic": "food",
            "topicLabel": "Ẩm thực",
            "dialect": "Miền Bắc",
            "description": "Đã cập nhật mô tả",
            "videoFront": up_json["videoUrl"],
        },
    )
    list_res = client.get("/api/words")
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1
    assert list_res.json()[0]["word"] == "Trà Đá Hà Nội"

    # 4. Xóa từ tùy chỉnh
    del_res = client.delete("/api/words/w-custom-test-1")
    assert del_res.status_code == 200
    assert del_res.json()["deleted_id"] == "w-custom-test-1"
    assert client.get("/api/words").json() == []


def test_tc_ai_10_benchmark_cache_fuzzy_slug_and_fallback(isolated_ai_env):
    """TC-AI-10: Kiểm tra bộ nhớ đệm BENCHMARK_CACHE, khớp mờ theo chuỗi con và fallback mẫu đầu tiên."""
    # Gọi lần 1 nạp từ ổ đĩa, lần 2 lấy trực tiếp từ BENCHMARK_CACHE
    seq1, meta1 = ai_main.get_word_benchmark("cam_on")
    seq2, meta2 = ai_main.get_word_benchmark("cam_on")
    assert seq1 is seq2
    assert meta1["word"] == "Cảm ơn"

    # Khớp mờ theo chuỗi con ("vsl_cam_on_chuan" chứa "cam_on")
    _, meta_fuzzy = ai_main.get_word_benchmark("vsl_cam_on_chuan")
    assert meta_fuzzy["slug"] == "cam_on"

    # Từ chưa có file riêng nhưng thư mục có benchmark -> fallback về mẫu đầu tiên có sẵn
    seq_fb, _ = ai_main.get_word_benchmark("tu_hoan_toan_khac_biet")
    assert seq_fb is not None


def test_tc_ai_11_static_sign_and_intermediate_scoring_tiers(tmp_path, monkeypatch):
    """TC-AI-11: Kiểm tra chấm điểm ký hiệu tĩnh (đứng yên giữ dáng tay) và các bậc điểm trung gian."""
    bench_dir = tmp_path / "static_bench"
    bench_dir.mkdir()
    monkeypatch.setattr(ai_main, "BENCHMARKS_DIR", str(bench_dir))
    monkeypatch.setattr(ai_main, "BENCHMARK_CACHE", {})

    # Tạo mẫu ký hiệu tĩnh "Số 5" (cổ tay đứng yên tại (0.60, 0.35), không vung tay)
    static_ref = build_75_sequence(
        num_frames=16,
        right_start=(0.60, 0.35),
        right_end=(0.60, 0.35),
    )
    np.save(bench_dir / "so_5_benchmark.npy", static_ref)
    (bench_dir / "so_5_meta.json").write_text(
        json.dumps({"word": "Số 5", "slug": "so_5", "fps": 25.0}, ensure_ascii=False),
        encoding="utf-8",
    )

    client = TestClient(ai_main.app)

    # 1. Người học giữ tĩnh đúng vị trí -> Đạt
    r_good_static = client.post("/api/evaluate/so_5", json={"landmarks": static_ref.tolist()})
    assert r_good_static.status_code == 200
    assert r_good_static.json()["passed"] is True

    # 2. Người học lệch nhẹ vị trí (bậc trung gian 0.16..0.26) và vung tay quá mạnh cho một từ tĩnh
    noisy_static = build_75_sequence(
        num_frames=16,
        right_start=(0.60, 0.42),
        right_end=(0.82, 0.52),
    )
    r_noisy = client.post("/api/evaluate/so_5", json={"landmarks": noisy_static.tolist()})
    assert r_noisy.status_code == 200
    assert r_noisy.json()["position_score"] < 90.0


def test_tc_ai_12_corrupted_meta_resilience_and_validation_422(isolated_ai_env):
    """TC-AI-12: Bỏ qua an toàn file _meta.json hỏng, tự sinh ID từ mới, file không đuôi .mp4 & chặn HTTP 422."""
    client = isolated_ai_env["client"]
    bench_dir = isolated_ai_env["bench_dir"]

    # Ghi 1 file _meta.json bị lỗi cú pháp JSON -> /api/benchmarks vẫn hoạt động bình thường
    (bench_dir / "broken_meta.json").write_text("{invalid_json", encoding="utf-8")
    r_bench = client.get("/api/benchmarks")
    assert r_bench.status_code == 200
    assert r_bench.json()["total"] == 2

    # Upload file không có phần mở rộng -> tự động gắn .mp4
    r_up = client.post(
        "/api/upload_video",
        files={"file": ("webcam_blob", io.BytesIO(b"rawbytes"), "video/mp4")},
    )
    assert r_up.status_code == 200
    assert r_up.json()["filename"].endswith(".mp4")

    # Thêm từ mới không truyền id -> tự sinh id dạng w-custom-...
    r_word = client.post(
        "/api/words",
        json={
            "word": "Tự Sinh ID",
            "topic": "daily",
            "topicLabel": "Đời sống",
            "dialect": "Toàn quốc",
            "description": "Kiểm tra sinh mã tự động",
            "videoFront": "/uploads/test.mp4",
        },
    )
    assert r_word.status_code == 200
    assert r_word.json()["word"]["id"].startswith("w-custom-")

    # Gửi body thiếu trường landmarks bắt buộc -> Pydantic trả HTTP 422
    r_invalid = client.post("/api/evaluate/cam_on", json={"wrong_field": []})
    assert r_invalid.status_code == 422

