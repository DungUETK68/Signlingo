"""
Pipeline trích xuất đặc trưng đa tiến trình cho toàn bộ 4.364 video bộ dữ liệu DanhMucNNKH:
  - Đọc trực tiếp từ C:\\Users\\green\\Videos\\DanhMucNNKH\\videos (KHÔNG copy video vào dự án).
  - Khử trùng lặp theo MD5 hash nội dung (chỉ chạy MediaPipe trên 3.998 video duy nhất,
    tự động nhân bản đặc trưng sang 366 video trùng lặp nội dung giữa các phương ngữ).
  - Sử dụng MediaPipe HolisticLandmarker (RunningMode.VIDEO) trích xuất đồng thời:
      + 33 khớp Pose + 21 khớp Tay trái + 21 khớp Tay phải -> Đồ thị 50 nút ST-GCN
      + 34 điểm mốc FaceMesh -> 12 đặc trưng biểu cảm ngữ pháp phi thủ ngữ (NMM)
  - Tiền xử lý One-Euro Filter + Cắt pha nghỉ Stroke Phase Trimming + Tensor Đa dòng 12 kênh.
  - Tính sẵn Embedding từ mạng ST-GCN + Lightweight Temporal Transformer và lưu gọn vào `.npz`.
  - Hỗ trợ tự động tiếp tục (resume) nếu bị gián đoạn và lưu danh mục `catalog_v2.json`.
"""

import argparse
import csv
import hashlib
import json
import os
import pathlib
import re
import shutil
import sys
import time
import unicodedata
from concurrent.futures import ProcessPoolExecutor, as_completed
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

# Đảm bảo import được package vsl_stgcn_v2 khi chạy trực tiếp
CURRENT_DIR = pathlib.Path(__file__).resolve().parent
BACKEND_AI_DIR = CURRENT_DIR.parent
if str(BACKEND_AI_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_AI_DIR))

from vsl_stgcn_v2.config import (
    CATALOG_JSON_PATH,
    DANHMUC_MAPPING_CSV,
    DANHMUC_VIDEOS_DIR,
    FACE_NMM_INDICES,
    FEATURES_DIR,
    HOLISTIC_TASK_PATH,
    TOPIC_LABEL_MAP,
    TOPICS_V2,
)
from vsl_stgcn_v2.preprocessing import preprocess_v2_pipeline
from vsl_stgcn_v2.stgcn_transformer import get_v2_encoder


# Biến toàn cục cho từng worker process
_WORKER_DETECTOR = None
_WORKER_TS_MS = 0


def _strip_accents(text: str) -> str:
    s = unicodedata.normalize("NFD", text or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("đ", "d").replace("Đ", "D")
    return unicodedata.normalize("NFC", s).lower().strip()


def _init_worker(task_path_str: str):
    """Khởi tạo 1 instance MediaPipe HolisticLandmarker VIDEO mode cho mỗi worker process."""
    global _WORKER_DETECTOR, _WORKER_TS_MS
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision as mp_vision

    buf = pathlib.Path(task_path_str).read_bytes()
    _WORKER_DETECTOR = mp_vision.HolisticLandmarker.create_from_options(
        mp_vision.HolisticLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_buffer=buf),
            running_mode=mp_vision.RunningMode.VIDEO,
            output_face_blendshapes=False,
        )
    )
    _WORKER_TS_MS = 0


def _extract_raw_landmarks_with_detector(
    detector,
    video_path: str,
    ts_start_ms: int = 0,
    max_samples: int = 24,
    resize_wh: Tuple[int, int] = (384, 216),
) -> Tuple[np.ndarray, np.ndarray, float, int, int]:
    """
    Đọc video `.webm` và trích xuất chuỗi:
      - seq_75: (M, 75, 3) float32 [33 pose + 21 lh + 21 rh]
      - face_34: (M, 34, 3) float32 [34 điểm FaceMesh NMM]
      - effective_fps: float
      - raw_total_frames: int
      - next_ts_ms: int
    """
    import cv2
    import mediapipe as mp

    cap = cv2.VideoCapture(video_path)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
    if fps <= 1.0 or fps > 120.0:
        fps = 25.0
    total_est = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

    # Tính bước nhảy để lấy khoảng ~20-26 khung hình đều khắp video (~8-10 FPS)
    step = max(2, int(round(total_est / max_samples))) if total_est > max_samples else 2
    if step > 5:
        step = 4

    frames_75: List[List[List[float]]] = []
    frames_face34: List[List[List[float]]] = []
    idx = 0
    ts = ts_start_ms
    dt_ms = max(20, int(round(1000.0 * step / fps)))

    while True:
        ok = cap.grab()
        if not ok:
            break
        idx += 1
        if (idx - 1) % step != 0:
            continue
        ret, frame = cap.retrieve()
        if not ret or frame is None:
            continue

        small = cv2.resize(frame, resize_wh, interpolation=cv2.INTER_AREA)
        rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
        mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

        ts += dt_ms
        res = detector.detect_for_video(mp_img, ts)

        # 33 Pose
        f75 = []
        if res.pose_landmarks and len(res.pose_landmarks) >= 33:
            for lm in res.pose_landmarks[:33]:
                f75.append([float(lm.x), float(lm.y), float(lm.z)])
        else:
            f75.extend([[0.0, 0.0, 0.0]] * 33)

        # 21 Left Hand
        if res.left_hand_landmarks and len(res.left_hand_landmarks) >= 21:
            for lm in res.left_hand_landmarks[:21]:
                f75.append([float(lm.x), float(lm.y), float(lm.z)])
        else:
            f75.extend([[0.0, 0.0, 0.0]] * 21)

        # 21 Right Hand
        if res.right_hand_landmarks and len(res.right_hand_landmarks) >= 21:
            for lm in res.right_hand_landmarks[:21]:
                f75.append([float(lm.x), float(lm.y), float(lm.z)])
        else:
            f75.extend([[0.0, 0.0, 0.0]] * 21)

        # 34 FaceMesh NMM landmarks
        fface = []
        if res.face_landmarks and len(res.face_landmarks) >= 468:
            for f_idx in FACE_NMM_INDICES:
                lm = res.face_landmarks[f_idx]
                fface.append([float(lm.x), float(lm.y), float(lm.z)])
        else:
            fface.extend([[0.0, 0.0, 0.0]] * len(FACE_NMM_INDICES))

        frames_75.append(f75)
        frames_face34.append(fface)

    cap.release()
    # Nhảy khoảng timestamp lớn giữa 2 video để reset bộ bám ROI của MediaPipe VIDEO mode
    next_ts = ts + 10000
    eff_fps = fps / float(step)
    seq_75 = np.asarray(frames_75, dtype=np.float32) if frames_75 else np.zeros((1, 75, 3), dtype=np.float32)
    face_34 = (
        np.asarray(frames_face34, dtype=np.float32)
        if frames_face34
        else np.zeros((1, len(FACE_NMM_INDICES), 3), dtype=np.float32)
    )
    return seq_75, face_34, eff_fps, idx, next_ts


def save_feature_npz(
    out_npz_path: pathlib.Path,
    seq_75: np.ndarray,
    face_34: np.ndarray,
    eff_fps: float,
    orig_stem: str,
    video_file: str,
    raw_total_frames: int,
) -> Dict[str, Any]:
    """Chạy tiền xử lý V2 + ST-GCN/Transformer và lưu tệp đặc trưng nén `.npz`."""
    prep = preprocess_v2_pipeline(seq_75=seq_75, face_landmarks=face_34, fps=eff_fps, trim_idle=True)
    enc = get_v2_encoder()
    enc_out = enc.encode(prep["stgcn_tensor"], prep["face_tensor"])

    meta = {
        "orig_stem": orig_stem,
        "video_file": video_file,
        "raw_total_frames": int(raw_total_frames),
        "sampled_frames": int(prep["raw_frames"]),
        "effective_fps": round(float(eff_fps), 2),
        "active_span": list(prep["active_span"]),
        "dominant_hand": prep["dominant_hand"],
        "lh_frames": int(prep["lh_frames"]),
        "rh_frames": int(prep["rh_frames"]),
        "any_hand_frames": int(prep["any_hand_frames"]),
        "face_frames": int(prep["face_frames"]),
        "nmm_activity": round(float(prep["nmm_activity"]), 4),
        "motion_energy": round(float(prep["motion_energy"]), 4),
    }

    out_npz_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        out_npz_path,
        stgcn_tensor=prep["stgcn_tensor"].astype(np.float16),
        face_tensor=prep["face_tensor"].astype(np.float16),
        skel_32=prep["skel_32"].astype(np.float16),
        nmm_32=prep["nmm_32"].astype(np.float16),
        lh_desc=prep["lh_desc"].astype(np.float16),
        rh_desc=prep["rh_desc"].astype(np.float16),
        lh_valid=prep["lh_valid"].astype(np.bool_),
        rh_valid=prep["rh_valid"].astype(np.bool_),
        stgcn_global_emb=enc_out["global_embedding"].astype(np.float32),
        stgcn_frame_emb=enc_out["frame_embeddings"].astype(np.float16),
        meta_json=np.array(json.dumps(meta, ensure_ascii=False)),
    )
    return meta


def extract_single_video_on_demand(
    video_path: pathlib.Path,
    out_npz_path: pathlib.Path,
    orig_stem: str,
) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    """
    Trích xuất on-the-fly cho 1 video duy nhất nếu người dùng mở thực hành 1 từ chưa kịp
    trích xuất trong lô batch. Thời gian thực thi ~0.9 - 1.2 giây và tự cache vào `.npz`.
    """
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision as mp_vision

    buf = HOLISTIC_TASK_PATH.read_bytes()
    detector = mp_vision.HolisticLandmarker.create_from_options(
        mp_vision.HolisticLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_buffer=buf),
            running_mode=mp_vision.RunningMode.VIDEO,
            output_face_blendshapes=False,
        )
    )
    seq_75, face_34, eff_fps, raw_n, _ = _extract_raw_landmarks_with_detector(
        detector, str(video_path), ts_start_ms=0
    )
    meta = save_feature_npz(
        out_npz_path=out_npz_path,
        seq_75=seq_75,
        face_34=face_34,
        eff_fps=eff_fps,
        orig_stem=orig_stem,
        video_file=video_path.name,
        raw_total_frames=raw_n,
    )
    npz_obj = np.load(out_npz_path, allow_pickle=False)
    data = {k: npz_obj[k] for k in npz_obj.files if k != "meta_json"}
    return data, meta


def _worker_process_group(task: Tuple[str, str, str, List[Tuple[str, str]]]) -> Dict[str, Any]:
    """
    Xử lý 1 nhóm video có cùng nội dung (1 video đại diện + danh sách các bản sao trùng MD5).
    """
    global _WORKER_DETECTOR, _WORKER_TS_MS
    primary_stem, primary_file, video_path_str, dup_targets = task
    out_primary = FEATURES_DIR / f"{primary_stem}.npz"

    try:
        seq_75, face_34, eff_fps, raw_n, next_ts = _extract_raw_landmarks_with_detector(
            _WORKER_DETECTOR, video_path_str, ts_start_ms=_WORKER_TS_MS
        )
        _WORKER_TS_MS = next_ts
        meta = save_feature_npz(
            out_npz_path=out_primary,
            seq_75=seq_75,
            face_34=face_34,
            eff_fps=eff_fps,
            orig_stem=primary_stem,
            video_file=primary_file,
            raw_total_frames=raw_n,
        )

        # Nhân bản tức thì sang các tệp video có cùng MD5 hash
        copied_metas = {primary_stem: meta}
        for dup_stem, dup_file in dup_targets:
            dup_npz = FEATURES_DIR / f"{dup_stem}.npz"
            shutil.copy2(out_primary, dup_npz)
            dmeta = dict(meta)
            dmeta["orig_stem"] = dup_stem
            dmeta["video_file"] = dup_file
            copied_metas[dup_stem] = dmeta

        return {"ok": True, "count": 1 + len(dup_targets), "metas": copied_metas}
    except Exception as e:
        return {"ok": False, "stem": primary_stem, "error": str(e), "count": 0, "metas": {}}


def parse_topics_from_vocab_md() -> Tuple[Dict[str, str], Dict[str, str], Dict[str, str]]:
    """
    Đọc chủ đề (T01..T21), từ loại chuẩn hóa và mô tả ngắn từ DANHMUC_NNKH_VOCABULARY.md
    (hoặc từ scratch JSON nếu có) để đồng bộ 100% giữa tài liệu MD và Tab Từ điển V2.
    """
    topic_by_id: Dict[str, str] = {}
    pos_by_id: Dict[str, str] = {}
    desc_by_id: Dict[str, str] = {}

    md_path = CURRENT_DIR.parent.parent / "DANHMUC_NNKH_VOCABULARY.md"
    if md_path.exists():
        cur_topic = "T21"
        for line in md_path.read_text(encoding="utf-8").splitlines():
            m_top = re.match(r"^###\s+(T\d{2})\.\s+", line)
            if m_top:
                cur_topic = m_top.group(1)
                continue
            m_row = re.match(r"^\|\s*\d+\s*\|\s*`([^`]+)`\s*\|\s*\*\*(.+?)\*\*\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*(.*?)\s*\|$", line)
            if m_row:
                cid = m_row.group(1).strip()
                pos = m_row.group(3).strip()
                desc = m_row.group(6).strip().replace("\\|", "|")
                topic_by_id[cid] = cur_topic
                pos_by_id[cid] = pos
                desc_by_id[cid] = desc
    return topic_by_id, pos_by_id, desc_by_id


def build_or_refresh_catalog(extracted_metas: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    """
    Xây dựng / cập nhật `catalog_v2.json` chứa toàn bộ 3.324 khái niệm & 4.364 video
    cùng trạng thái trích xuất đặc trưng ST-GCN + FaceMesh mới nhất.
    """
    topic_by_id, pos_by_id, desc_by_id = parse_topics_from_vocab_md()

    # Quét nhanh tất cả file .npz đã tồn tại
    existing_stems = {p.stem for p in FEATURES_DIR.glob("*.npz")} if FEATURES_DIR.exists() else set()
    metas_cache = extracted_metas or {}

    concepts: Dict[str, Dict[str, Any]] = {}
    reg_order = {"CHUNG": 0, "B": 1, "T": 2, "N": 3}

    with DANHMUC_MAPPING_CSV.open("r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            cid = row["_id"].strip()
            orig_file = row["original_file"].strip()
            orig_stem = pathlib.Path(orig_file).stem
            new_file = row["new_file"].strip()
            region = row["region_code"].strip() or "CHUNG"
            region_label = row["region_label"].strip() or "Ký hiệu chung"

            if cid not in concepts:
                tcode = topic_by_id.get(cid, "T01" if row["type"] == "2" else ("T02" if row["type"] == "1" else "T21"))
                concepts[cid] = {
                    "id": cid,
                    "word": row["word"].strip(),
                    "searchKey": _strip_accents(row["word"].strip()),
                    "pos": pos_by_id.get(cid) or row["tl"].strip() or ("Chữ cái / Dấu" if row["type"] == "2" else "Số từ"),
                    "sourceType": row["type"].strip(),
                    "topic": tcode,
                    "topicLabel": TOPIC_LABEL_MAP.get(tcode, tcode),
                    "description": desc_by_id.get(cid, ""),
                    "note": row["note"].strip(),
                    "variants": [],
                }

            f_ready = orig_stem in existing_stems
            m = metas_cache.get(orig_stem)
            if m is None and f_ready:
                try:
                    with np.load(FEATURES_DIR / f"{orig_stem}.npz", allow_pickle=False) as z:
                        if "meta_json" in z:
                            m = json.loads(str(z["meta_json"]))
                except Exception:
                    m = None

            concepts[cid]["variants"].append(
                {
                    "origStem": orig_stem,
                    "file": new_file,
                    "region": region,
                    "regionLabel": region_label,
                    "sizeBytes": int(row["size_bytes"] or 0),
                    "featureReady": f_ready,
                    "dominantHand": (m or {}).get("dominant_hand", "right"),
                    "nmmActivity": (m or {}).get("nmm_activity", 0.0),
                    "motionEnergy": (m or {}).get("motion_energy", 0.0),
                    "sampledFrames": (m or {}).get("sampled_frames", 0),
                }
            )

    concept_list = []
    total_videos = 0
    total_ready = 0
    for c in concepts.values():
        c["variants"].sort(key=lambda v: reg_order.get(v["region"], 9))
        c["regions"] = [v["region"] for v in c["variants"]]
        c["featureReadyCount"] = sum(1 for v in c["variants"] if v["featureReady"])
        c["featureReady"] = c["featureReadyCount"] == len(c["variants"])
        c["dominantHand"] = c["variants"][0]["dominantHand"] if c["variants"] else "right"
        c["primaryFile"] = c["variants"][0]["file"] if c["variants"] else ""
        c["primaryStem"] = c["variants"][0]["origStem"] if c["variants"] else ""
        total_videos += len(c["variants"])
        total_ready += c["featureReadyCount"]
        concept_list.append(c)

    concept_list.sort(key=lambda c: (c["topic"], c["searchKey"], c["id"]))

    # Thống kê theo từng chủ đề
    topic_stats = []
    for t in TOPICS_V2:
        code = t["code"]
        t_items = [c for c in concept_list if c["topic"] == code]
        t_vids = sum(len(c["variants"]) for c in t_items)
        t_ready = sum(c["featureReadyCount"] for c in t_items)
        topic_stats.append(
            {
                **t,
                "conceptCount": len(t_items),
                "videoCount": t_vids,
                "featureReadyCount": t_ready,
            }
        )

    catalog = {
        "version": "2.0.0",
        "dataset": "DanhMucNNKH",
        "videosDir": str(DANHMUC_VIDEOS_DIR),
        "totalConcepts": len(concept_list),
        "totalVideos": total_videos,
        "featureReadyVideos": total_ready,
        "updatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "topics": topic_stats,
        "concepts": concept_list,
    }
    CATALOG_JSON_PATH.write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")
    return catalog


def main():
    parser = argparse.ArgumentParser(description="Trích xuất đặc trưng ST-GCN + FaceMesh cho 4.364 video DanhMucNNKH")
    parser.add_argument("--workers", type=int, default=4, help="Số worker tiến trình song song (khuyến nghị 3-4 cho CPU 12 luồng)")
    parser.add_argument("--limit", type=int, default=0, help="Giới hạn số video duy nhất (0 = chạy toàn bộ 4.364 video)")
    parser.add_argument("--catalog-only", action="store_true", help="Chỉ xây dựng catalog_v2.json mà không chạy trích xuất")
    args = parser.parse_args()

    FEATURES_DIR.mkdir(parents=True, exist_ok=True)
    if args.catalog_only:
        cat = build_or_refresh_catalog()
        print(
            f"[Catalog] Đã tạo {CATALOG_JSON_PATH}: {cat['totalConcepts']} từ, "
            f"{cat['totalVideos']} video (đã trích xuất: {cat['featureReadyVideos']})"
        )
        return

    print("=" * 74, flush=True)
    print("SIGNLINGO V2 - TRÍCH XUẤT ĐẶC TRƯNG ST-GCN + TRANSFORMER + FACEMESH (4.364 VIDEO)", flush=True)
    print(f"Nguồn video : {DANHMUC_VIDEOS_DIR}", flush=True)
    print(f"Lưu đặc trưng: {FEATURES_DIR}", flush=True)
    print("=" * 74, flush=True)

    # Tạo catalog ban đầu ngay để Frontend/API dùng được tức thì
    cat0 = build_or_refresh_catalog()
    print(
        f"[Bước 1] Đã khởi tạo catalog_v2.json ({cat0['totalConcepts']} từ, "
        f"{cat0['totalVideos']} video, sẵn có: {cat0['featureReadyVideos']})",
        flush=True,
    )

    # Đọc toàn bộ mapping và gom nhóm theo MD5 hash để tránh trích xuất trùng lặp 366 video giống hệt nhau
    rows = []
    with DANHMUC_MAPPING_CSV.open("r", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    existing_stems = {p.stem for p in FEATURES_DIR.glob("*.npz")}
    pending_rows = [r for r in rows if pathlib.Path(r["original_file"]).stem not in existing_stems]
    print(f"[Bước 2] Tổng video: {len(rows)} | Đã có sẵn: {len(rows) - len(pending_rows)} | Cần trích xuất: {len(pending_rows)}", flush=True)

    if not pending_rows:
        print("Tất cả 4.364 video đã được trích xuất đầy đủ!", flush=True)
        return

    # Khử trùng lặp theo (size_bytes, md5)
    t_hash = time.time()
    hash_groups: Dict[str, List[Dict[str, str]]] = {}
    for r in pending_rows:
        vp = DANHMUC_VIDEOS_DIR / r["new_file"]
        if not vp.exists():
            continue
        h = hashlib.md5(vp.read_bytes()).hexdigest()
        hash_groups.setdefault(h, []).append(r)

    tasks: List[Tuple[str, str, str, List[Tuple[str, str]]]] = []
    for _, grp in hash_groups.items():
        first = grp[0]
        p_stem = pathlib.Path(first["original_file"]).stem
        p_file = first["new_file"]
        p_path = str(DANHMUC_VIDEOS_DIR / p_file)
        dups = [(pathlib.Path(x["original_file"]).stem, x["new_file"]) for x in grp[1:]]
        tasks.append((p_stem, p_file, p_path, dups))

    if args.limit > 0:
        tasks = tasks[: args.limit]

    total_vids_in_tasks = sum(1 + len(t[3]) for t in tasks)
    print(
        f"[Bước 3] Khử trùng lặp xong sau {time.time() - t_hash:.1f}s: "
        f"{len(tasks)} video duy nhất đại diện cho {total_vids_in_tasks} tệp video.",
        flush=True,
    )

    t0 = time.time()
    done_unique = 0
    done_vids = 0
    errors = 0
    all_metas: Dict[str, Dict[str, Any]] = {}

    with ProcessPoolExecutor(
        max_workers=max(1, args.workers),
        initializer=_init_worker,
        initargs=(str(HOLISTIC_TASK_PATH),),
    ) as executor:
        futures = [executor.submit(_worker_process_group, t) for t in tasks]
        for fut in as_completed(futures):
            done_unique += 1
            res = fut.result()
            if res.get("ok"):
                done_vids += res["count"]
                all_metas.update(res["metas"])
            else:
                errors += 1
                print(f"  [LỖI] {res.get('stem')}: {res.get('error')}", flush=True)

            if done_unique % 100 == 0 or done_unique == len(tasks):
                el = max(time.time() - t0, 1e-3)
                rate = done_unique / el
                rem_min = ((len(tasks) - done_unique) / rate) / 60.0 if rate > 0 else 0.0
                print(
                    f"  [Tiến độ] Duy nhất: {done_unique}/{len(tasks)} ({done_unique*100/len(tasks):.1f}%) | "
                    f"Tổng video đã xong: {done_vids}/{total_vids_in_tasks} | "
                    f"Tốc độ: {rate:.2f} vid/s | Còn ~{rem_min:.1f} phút | Lỗi: {errors}",
                    flush=True,
                )
            if done_unique % 400 == 0:
                build_or_refresh_catalog(all_metas)

    cat_final = build_or_refresh_catalog(all_metas)
    print("=" * 74, flush=True)
    print(
        f"HOÀN TẤT TRÍCH XUẤT V2 sau {(time.time() - t0)/60:.1f} phút! "
        f"Đã trích xuất: {cat_final['featureReadyVideos']}/{cat_final['totalVideos']} video (Lỗi: {errors}).",
        flush=True,
    )
    print("=" * 74, flush=True)


if __name__ == "__main__":
    main()
