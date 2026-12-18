"""
FastAPI Router cho Signlingo V2 (ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM).
Hoàn toàn tách biệt với router V1 VSL400 (backend-ai/main.py) dưới tiền tố `/api/v2/*`.
Stream video trực tiếp từ thư mục cục bộ `C:\\Users\\green\\Videos\\DanhMucNNKH\\videos` (hỗ trợ HTTP Range).
"""

import json
import os
import pathlib
import time
import unicodedata
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel

from .config import (
    CATALOG_JSON_PATH,
    DANHMUC_VIDEOS_DIR,
    FEATURES_DIR,
    MODEL_WEIGHTS_NPZ,
    THUMBS_CACHE_DIR,
)
from .extract_all_danhmuc import build_or_refresh_catalog, extract_single_video_on_demand
from .scoring import evaluate_v2_sign
from .stgcn_transformer import get_v2_encoder

router = APIRouter(prefix="/api/v2", tags=["Signlingo V2 - ST-GCN + Transformer + FaceMesh"])

# Bộ nhớ đệm in-memory cho Catalog & các tệp `.npz` thường dùng
_CATALOG_CACHE: Optional[Dict[str, Any]] = None
_CATALOG_MTIME: float = 0.0
_NPZ_CACHE: Dict[str, Tuple[Dict[str, np.ndarray], Dict[str, Any]]] = {}
_NPZ_CACHE_MAX = 128


def _strip_accents(text: str) -> str:
    s = unicodedata.normalize("NFD", text or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("đ", "d").replace("Đ", "D")
    return unicodedata.normalize("NFC", s).lower().strip()


def _get_catalog() -> Dict[str, Any]:
    global _CATALOG_CACHE, _CATALOG_MTIME
    if not CATALOG_JSON_PATH.exists():
        _CATALOG_CACHE = build_or_refresh_catalog()
        _CATALOG_MTIME = CATALOG_JSON_PATH.stat().st_mtime if CATALOG_JSON_PATH.exists() else time.time()
        return _CATALOG_CACHE

    mtime = CATALOG_JSON_PATH.stat().st_mtime
    if _CATALOG_CACHE is None or mtime != _CATALOG_MTIME:
        _CATALOG_CACHE = json.loads(CATALOG_JSON_PATH.read_text(encoding="utf-8"))
        _CATALOG_MTIME = mtime
    return _CATALOG_CACHE


def _safe_video_path(filename: str) -> pathlib.Path:
    """Chống Path Traversal: chỉ cho phép đọc video hợp lệ nằm trực tiếp trong DANHMUC_VIDEOS_DIR."""
    clean_name = os.path.basename(filename or "").strip()
    if not clean_name or clean_name in (".", ".."):
        raise HTTPException(status_code=400, detail="Tên tệp video không hợp lệ.")
    ext = os.path.splitext(clean_name)[1].lower()
    if ext not in (".webm", ".mp4", ".mov"):
        raise HTTPException(status_code=400, detail="Định dạng video không được hỗ trợ.")

    base_resolved = DANHMUC_VIDEOS_DIR.resolve()
    target = (base_resolved / clean_name).resolve()
    try:
        target.relative_to(base_resolved)
    except ValueError:
        raise HTTPException(status_code=403, detail="Truy cập đường dẫn không được phép.")
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail=f"Không tìm thấy tệp video cục bộ: {clean_name}")
    return target


def _load_or_extract_reference(
    orig_stem: Optional[str],
    video_file: Optional[str],
    concept_id: Optional[str],
) -> Tuple[Dict[str, np.ndarray], Dict[str, Any], Dict[str, Any]]:
    """Tìm đúng biến thể video chuẩn (ưu tiên orig_stem -> video_file -> concept_id) và nạp đặc trưng `.npz`."""
    cat = _get_catalog()
    matched_concept = None
    matched_variant = None

    if concept_id:
        for c in cat["concepts"]:
            if c["id"].lower() == concept_id.strip().lower():
                matched_concept = c
                break

    if matched_concept:
        if orig_stem:
            for v in matched_concept["variants"]:
                if v["origStem"].lower() == orig_stem.strip().lower():
                    matched_variant = v
                    break
        if not matched_variant and video_file:
            for v in matched_concept["variants"]:
                if v["file"].lower() == video_file.strip().lower():
                    matched_variant = v
                    break
        if not matched_variant and matched_concept["variants"]:
            matched_variant = matched_concept["variants"][0]
    else:
        # Tìm theo orig_stem hoặc video_file trên toàn catalog
        for c in cat["concepts"]:
            for v in c["variants"]:
                if orig_stem and v["origStem"].lower() == orig_stem.strip().lower():
                    matched_concept, matched_variant = c, v
                    break
                if video_file and v["file"].lower() == video_file.strip().lower():
                    matched_concept, matched_variant = c, v
                    break
            if matched_variant:
                break

    if not matched_variant or not matched_concept:
        raise HTTPException(status_code=404, detail="Không tìm thấy từ vựng chuẩn trong bộ dữ liệu DanhMucNNKH V2.")

    stem = matched_variant["origStem"]
    if stem in _NPZ_CACHE:
        data, meta = _NPZ_CACHE[stem]
        return data, meta, {"concept": matched_concept, "variant": matched_variant}

    npz_path = FEATURES_DIR / f"{stem}.npz"
    if npz_path.exists():
        with np.load(npz_path, allow_pickle=False) as z:
            data = {k: z[k] for k in z.files if k != "meta_json"}
            meta = json.loads(str(z["meta_json"])) if "meta_json" in z else {}
    else:
        # Trích xuất tức thì on-demand nếu video chưa nằm trong lô batch đã xong
        vpath = _safe_video_path(matched_variant["file"])
        data, meta = extract_single_video_on_demand(vpath, npz_path, stem)

    if len(_NPZ_CACHE) >= _NPZ_CACHE_MAX:
        _NPZ_CACHE.pop(next(iter(_NPZ_CACHE)))
    _NPZ_CACHE[stem] = (data, meta)
    return data, meta, {"concept": matched_concept, "variant": matched_variant}


def _enrich_concept_urls(concept: Dict[str, Any]) -> Dict[str, Any]:
    """Gắn đường dẫn stream video cục bộ & thumbnail cho từng biến thể phương ngữ."""
    item = dict(concept)
    enriched_variants = []
    for v in concept.get("variants", []):
        v2 = dict(v)
        encoded_name = quote(v["file"], safe="")
        v2["videoUrl"] = f"/api/v2/videos/{encoded_name}"
        v2["thumbnailUrl"] = f"/api/v2/thumbnail/{encoded_name}"
        # Cập nhật trạng thái featureReady theo thời gian thực trên đĩa
        v2["featureReady"] = (FEATURES_DIR / f"{v['origStem']}.npz").exists()
        enriched_variants.append(v2)
    item["variants"] = enriched_variants
    if enriched_variants:
        item["primaryVideoUrl"] = enriched_variants[0]["videoUrl"]
        item["primaryThumbnailUrl"] = enriched_variants[0]["thumbnailUrl"]
        item["featureReadyCount"] = sum(1 for x in enriched_variants if x["featureReady"])
        item["featureReady"] = item["featureReadyCount"] == len(enriched_variants)
    return item


@router.get("/stats")
def get_v2_stats():
    cat = _get_catalog()
    enc = get_v2_encoder()
    ready_on_disk = len(list(FEATURES_DIR.glob("*.npz"))) if FEATURES_DIR.exists() else 0
    return {
        "engine": "VSL-V2 (ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM)",
        "dataset": cat.get("dataset", "DanhMucNNKH"),
        "videosDir": str(DANHMUC_VIDEOS_DIR),
        "videosDirAvailable": DANHMUC_VIDEOS_DIR.exists(),
        "totalConcepts": cat["totalConcepts"],
        "totalVideos": cat["totalVideos"],
        "featureReadyVideos": ready_on_disk,
        "featureProgressPercent": round(ready_on_disk * 100.0 / max(cat["totalVideos"], 1), 1),
        "weightsTrained": enc.is_trained_weights,
        "weightsPath": str(MODEL_WEIGHTS_NPZ),
        "topicsCount": len(cat["topics"]),
        "skeletonNodes": 50,
        "faceNmmPoints": 34,
        "faceNmmFeatures": 12,
    }


@router.get("/topics")
def get_v2_topics():
    cat = _get_catalog()
    return {
        "totalConcepts": cat["totalConcepts"],
        "totalVideos": cat["totalVideos"],
        "topics": cat["topics"],
    }


@router.get("/catalog")
def get_v2_catalog(
    search: str = Query(default="", description="Từ khóa tìm kiếm tiếng Việt (có dấu hoặc không dấu)"),
    topic: str = Query(default="all", description="Mã chủ đề T01..T21 hoặc all"),
    region: str = Query(default="all", description="all | CHUNG | B | T | N | MULTI"),
    pos: str = Query(default="all", description="Từ loại hoặc all"),
    feature_only: bool = Query(default=False, description="Chỉ lọc các từ đã trích xuất đặc trưng"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=100),
):
    cat = _get_catalog()
    items = cat["concepts"]

    if topic and topic.lower() != "all":
        t_up = topic.strip().upper()
        items = [c for c in items if c["topic"] == t_up]

    if region and region.lower() != "all":
        r_up = region.strip().upper()
        if r_up == "MULTI":
            items = [c for c in items if any(rg in ("B", "T", "N") for rg in c.get("regions", []))]
        else:
            items = [c for c in items if r_up in c.get("regions", [])]

    if pos and pos.lower() != "all":
        p_low = pos.strip().lower()
        items = [c for c in items if c.get("pos", "").lower() == p_low]

    if feature_only:
        existing_stems = {p.stem for p in FEATURES_DIR.glob("*.npz")} if FEATURES_DIR.exists() else set()
        items = [c for c in items if any(v["origStem"] in existing_stems for v in c.get("variants", []))]

    q_raw = (search or "").strip().lower()
    if q_raw:
        q_norm = _strip_accents(q_raw)
        scored = []
        for c in items:
            w_low = c["word"].lower()
            s_key = c.get("searchKey", "")
            cid_low = c["id"].lower()
            desc_low = _strip_accents(c.get("description", ""))
            if w_low == q_raw or s_key == q_norm or cid_low == q_raw:
                rank = 0
            elif w_low.startswith(q_raw) or s_key.startswith(q_norm):
                rank = 1
            elif q_raw in w_low or q_norm in s_key or q_raw in cid_low:
                rank = 2
            elif q_norm in desc_low:
                rank = 3
            else:
                continue
            scored.append((rank, s_key, c))
        scored.sort(key=lambda x: (x[0], x[1]))
        items = [x[2] for x in scored]

    total = len(items)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    page_items = [_enrich_concept_urls(c) for c in items[start : start + page_size]]

    return {
        "total": total,
        "page": safe_page,
        "pageSize": page_size,
        "totalPages": total_pages,
        "items": page_items,
    }


@router.get("/concepts/{concept_id}")
def get_v2_concept_detail(concept_id: str):
    cat = _get_catalog()
    cid_low = concept_id.strip().lower()
    for c in cat["concepts"]:
        if c["id"].lower() == cid_low:
            return _enrich_concept_urls(c)
    raise HTTPException(status_code=404, detail=f"Không tìm thấy khái niệm {concept_id}")


@router.get("/videos/{filename:path}")
def stream_local_video(filename: str, request: Request):
    """
    Stream video `.webm` trực tiếp từ thư mục gốc C:\\Users\\green\\Videos\\DanhMucNNKH\\videos
    với hỗ trợ HTTP Range (206 Partial Content) để trình duyệt tua/phát lại mượt mà, không cần copy video.
    """
    vpath = _safe_video_path(filename)
    file_size = vpath.stat().st_size
    media_type = "video/webm" if vpath.suffix.lower() == ".webm" else "video/mp4"
    range_header = request.headers.get("range")

    if not range_header:
        return FileResponse(
            path=str(vpath),
            media_type=media_type,
            headers={"Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400"},
        )

    # Phân tích header `Range: bytes=start-end`
    try:
        units, _, rng = range_header.partition("=")
        if units.strip().lower() != "bytes":
            raise ValueError("Invalid range unit")
        start_s, _, end_s = rng.split(",")[0].strip().partition("-")
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
        start = max(0, start)
        end = min(file_size - 1, end)
        if start > end or start >= file_size:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})
    except Exception:
        return FileResponse(path=str(vpath), media_type=media_type, headers={"Accept-Ranges": "bytes"})

    chunk_len = end - start + 1

    def file_iterator(path_obj: pathlib.Path, offset: int, length: int, chunk_size: int = 256 * 1024):
        with path_obj.open("rb") as f:
            f.seek(offset)
            remaining = length
            while remaining > 0:
                buf = f.read(min(chunk_size, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    return StreamingResponse(
        file_iterator(vpath, start, chunk_len),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(chunk_len),
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.get("/thumbnail/{filename:path}")
def get_local_thumbnail(filename: str):
    """Tạo và cache ảnh thumbnail JPEG 320x180 từ frame giữa video local."""
    vpath = _safe_video_path(filename)
    THUMBS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    # Tên cache an toàn bằng hash của tên file
    import hashlib

    cache_key = hashlib.md5(vpath.name.encode("utf-8")).hexdigest()[:16]
    thumb_path = THUMBS_CACHE_DIR / f"{cache_key}.jpg"

    if not thumb_path.exists():
        try:
            import cv2
        except ImportError:
            raise HTTPException(status_code=503, detail="OpenCV chưa được cài để tạo ảnh xem trước.")
        cap = cv2.VideoCapture(str(vpath))
        total_f = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 30)
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(total_f * 0.45)))
        ret, frame = cap.read()
        if not ret or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ret, frame = cap.read()
        cap.release()
        if not ret or frame is None:
            raise HTTPException(status_code=500, detail="Không thể tạo ảnh xem trước cho video.")
        small = cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)
        cv2.imwrite(str(thumb_path), small, [cv2.IMWRITE_JPEG_QUALITY, 80])

    return FileResponse(
        path=str(thumb_path),
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=604800"},
    )


class EvaluateV2Request(BaseModel):
    concept_id: Optional[str] = None
    orig_stem: Optional[str] = None
    video_file: Optional[str] = None
    landmarks_75: List[List[List[float]]]              # (M, 75, 3)
    face_landmarks: Optional[List[List[List[float]]]] = None  # (M, 34, 3) hoặc (M, 468, 3)
    fps: Optional[float] = 15.0


@router.post("/evaluate")
def evaluate_v2_endpoint(req: EvaluateV2Request):
    """
    Chấm điểm cử chỉ VSL bằng thuật toán mới V2:
      ST-GCN (50 nút khung xương đa dòng) + Lightweight Temporal Transformer
      + FaceMesh NMM (34 điểm mốc / 12 đặc trưng biểu cảm ngữ pháp phi thủ ngữ)
      + Velocity-Weighted Motion DTW + One-Euro Filter + Stroke Phase Trimming.
    """
    if not req.landmarks_75 or len(req.landmarks_75) == 0:
        raise HTTPException(status_code=400, detail="Chuỗi khung xương đầu vào rỗng.")

    ref_npz, ref_meta, info = _load_or_extract_reference(
        orig_stem=req.orig_stem,
        video_file=req.video_file,
        concept_id=req.concept_id,
    )

    seq_75 = np.asarray(req.landmarks_75, dtype=np.float32)
    face_arr = np.asarray(req.face_landmarks, dtype=np.float32) if req.face_landmarks else None

    result = evaluate_v2_sign(
        user_landmarks_75=seq_75,
        user_face_landmarks=face_arr,
        ref_npz=ref_npz,
        ref_meta=ref_meta,
        fps=float(req.fps or 15.0),
        encoder=get_v2_encoder(),
    )
    result["concept"] = {
        "id": info["concept"]["id"],
        "word": info["concept"]["word"],
        "topic": info["concept"]["topic"],
        "topicLabel": info["concept"]["topicLabel"],
        "region": info["variant"]["region"],
        "regionLabel": info["variant"]["regionLabel"],
        "origStem": info["variant"]["origStem"],
    }
    return result
