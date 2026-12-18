"""
Huấn luyện Contrastive Metric Learning (InfoNCE / SimCLR-Style Spatio-Temporal Augmentation)
cho mạng VSLSTGCNTransformerTorch trên tập đặc trưng `.npz` của bộ DanhMucNNKH (4.364 video).

Mục tiêu huấn luyện:
  - Tạo các cặp tích cực (positive pairs) từ cùng một ký hiệu qua biến đổi tốc độ (temporal speed warp),
    dịch pha thời gian (phase shift), nhiễu camera (Gaussian landmark jitter), biến đổi tỷ lệ nhẹ (scale)
    và nhiễu biểu cảm nhẹ -> ép mạng ST-GCN + Lightweight Temporal Transformer học biểu diễn bất biến
    người ký hiệu/tốc độ nhưng phân biệt sắc nét giữa các từ khác nhau trong 3.324 khái niệm!
  - Sau khi huấn luyện xong, tự động xuất trọng số chuẩn sang `weights/stgcn_transformer_v2.npz`
    cho động cơ suy luận Pure-NumPy CPU siêu nhanh và cập nhật embedding trong các tệp `.npz`.
"""

import argparse
import pathlib
import sys
import time
from typing import List, Tuple

import numpy as np

CURRENT_DIR = pathlib.Path(__file__).resolve().parent
BACKEND_AI_DIR = CURRENT_DIR.parent
if str(BACKEND_AI_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_AI_DIR))

from vsl_stgcn_v2.config import (
    FEATURES_DIR,
    MODEL_WEIGHTS_NPZ,
    MODEL_WEIGHTS_PT,
    TARGET_SEQ_LEN,
    WEIGHTS_DIR,
)
from vsl_stgcn_v2.preprocessing import (
    build_face_temporal_tensor,
    build_multistream_skeleton_tensor,
    resample_sequence,
)
from vsl_stgcn_v2.stgcn_transformer import TORCH_AVAILABLE, VSLSTGCNTransformerNumpy, VSLSTGCNTransformerTorch


def augment_sample(skel_32: np.ndarray, nmm_32: np.ndarray, rng: np.random.Generator) -> Tuple[np.ndarray, np.ndarray]:
    """
    Tăng cường dữ liệu mô phỏng sát khoảng cách miền (Domain Gap) giữa Video Studio và Webcam thực tế:
      - Biến đổi tốc độ & cắt lệch pha mạnh (68%..100%)
      - Xoay góc camera 2D (±10 độ), co giãn tỷ lệ cơ thể (0.78x..1.22x), dịch vị trí ngồi
      - Biến đổi tỷ lệ trục sâu Z (kháng chênh lệch giữa Python HolisticLandmarker & JS Holistic Lite)
      - Rớt khung hình tay ngắn ngẫu nhiên (motion blur) & nhiễu landmark
      - Biến đổi nền khuôn mặt (kháng khác biệt danh tính khuôn mặt giữa các người học)
    """
    T = skel_32.shape[0]
    # 1. Temporal speed warp & phase shift (68%..100%)
    crop_len = int(rng.integers(max(14, int(T * 0.68)), T + 1))
    start = int(rng.integers(0, T - crop_len + 1))
    s_crop = resample_sequence(skel_32[start : start + crop_len], TARGET_SEQ_LEN)
    f_crop = resample_sequence(nmm_32[start : start + crop_len], TARGET_SEQ_LEN)

    # 2. Biến đổi tư thế ngồi / đứng, tỷ lệ cơ thể, xoay nhẹ camera (roll ±10°) và nhiễu Z
    valid = np.linalg.norm(s_crop, axis=-1, keepdims=True) > 1e-4
    s_aug = s_crop.copy()

    # Xoay nhẹ trong mặt phẳng (x, y)
    angle = float(rng.uniform(-0.17, 0.17))  # ~ ±10 deg
    ca, sa = float(np.cos(angle)), float(np.sin(angle))
    x_old, y_old = s_aug[:, :, 0].copy(), s_aug[:, :, 1].copy()
    s_aug[:, :, 0] = ca * x_old - sa * y_old
    s_aug[:, :, 1] = sa * x_old + ca * y_old

    # Co giãn thân trên & tay, dịch vị trí ngồi gần/xa camera
    scale_xy = float(rng.uniform(0.80, 1.20))
    scale_z = float(rng.uniform(0.30, 1.70))
    s_aug[:, :, :2] *= scale_xy
    s_aug[:, :, 2] *= scale_z

    # Dịch vị trí vai/khuỷu tay độc lập (ngồi bàn học vs đứng trong studio)
    pose_shift = rng.normal(0.0, 0.055, size=(1, 8, 2)).astype(np.float32)
    hand_shift = rng.normal(0.0, 0.045, size=(1, 1, 2)).astype(np.float32)
    s_aug[:, :8, :2] += pose_shift
    s_aug[:, 8:, :2] += hand_shift

    # Nhiễu camera + rớt frame bàn tay ngắn (5-12% khung hình)
    s_aug += rng.normal(0.0, 0.020, size=s_aug.shape).astype(np.float32)
    if rng.random() < 0.35:
        drop_n = int(rng.integers(1, 4))
        drop_idx = rng.choice(TARGET_SEQ_LEN, size=drop_n, replace=False)
        s_aug[drop_idx, 8:, :] = 0.0

    s_aug = np.where(valid, s_aug, 0.0).astype(np.float32)

    # 3. Biến đổi danh tính khuôn mặt mạnh (offset cố định theo người + nhiễu biểu cảm)
    f_aug = f_crop.copy()
    person_face_bias = rng.normal(0.0, 0.15, size=(1, 11)).astype(np.float32)
    expr_noise = rng.normal(0.0, 0.018, size=(TARGET_SEQ_LEN, 11)).astype(np.float32)
    f_aug[:, :11] += person_face_bias + expr_noise

    return build_multistream_skeleton_tensor(s_aug), build_face_temporal_tensor(f_aug)


def main():
    if not TORCH_AVAILABLE:
        raise SystemExit("PyTorch chưa được cài trong môi trường Python này. Hãy chạy bằng Python có cài torch.")

    import torch
    import torch.nn.functional as F

    parser = argparse.ArgumentParser(description="Huấn luyện Contrastive Metric Learning cho VSL ST-GCN + Transformer V2")
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--lr", type=float, default=1.5e-3)
    parser.add_argument("--max-samples", type=int, default=4500)
    parser.add_argument("--recompute-embeddings", action="store_true", help="Cập nhật lại embedding trong toàn bộ file .npz sau khi train")
    args = parser.parse_args()

    npz_files = sorted(FEATURES_DIR.glob("*.npz"))[: args.max_samples]
    if len(npz_files) < 16:
        raise SystemExit(f"Cần ít nhất 16 tệp đặc trưng trong {FEATURES_DIR} (hiện có {len(npz_files)}).")

    print(f"[Train V2] Đang nạp {len(npz_files)} tệp đặc trưng từ {FEATURES_DIR}...", flush=True)
    skels: List[np.ndarray] = []
    nmms: List[np.ndarray] = []
    valid_paths: List[pathlib.Path] = []
    for p in npz_files:
        try:
            with np.load(p, allow_pickle=False) as z:
                skels.append(z["skel_32"].astype(np.float32))
                nmms.append(z["nmm_32"].astype(np.float32))
                valid_paths.append(p)
        except Exception:
            continue

    N = len(skels)
    print(f"[Train V2] Đã nạp thành công {N} mẫu hợp lệ. Bắt đầu huấn luyện ST-GCN + Transformer ({args.epochs} epochs)...", flush=True)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = VSLSTGCNTransformerTorch().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, args.epochs))

    rng = np.random.default_rng(2026)
    temperature = 0.22
    t0 = time.time()

    for epoch in range(1, args.epochs + 1):
        model.train()
        perm = rng.permutation(N)
        total_loss = 0.0
        steps = 0

        for start in range(0, N - args.batch_size + 1, args.batch_size):
            batch_idx = perm[start : start + args.batch_size]
            x1_s, x1_f, x2_s, x2_f = [], [], [], []
            for idx in batch_idx:
                s1, f1 = augment_sample(skels[idx], nmms[idx], rng)
                s2, f2 = augment_sample(skels[idx], nmms[idx], rng)
                x1_s.append(s1)
                x1_f.append(f1)
                x2_s.append(s2)
                x2_f.append(f2)

            t1_s = torch.from_numpy(np.stack(x1_s)).to(device)
            t1_f = torch.from_numpy(np.stack(x1_f)).to(device)
            t2_s = torch.from_numpy(np.stack(x2_s)).to(device)
            t2_f = torch.from_numpy(np.stack(x2_f)).to(device)

            z1, _ = model(t1_s, t1_f)
            z2, _ = model(t2_s, t2_f)

            # Symmetric NT-Xent / InfoNCE Contrastive Loss
            logits = (z1 @ z2.T) / temperature
            labels = torch.arange(z1.size(0), device=device)
            loss = 0.5 * (F.cross_entropy(logits, labels) + F.cross_entropy(logits.T, labels))

            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.5)
            optimizer.step()

            total_loss += float(loss.item())
            steps += 1

        scheduler.step()
        avg_loss = total_loss / max(steps, 1)
        print(f"  Epoch {epoch:02d}/{args.epochs} | InfoNCE Loss: {avg_loss:.4f} | Elapsed: {time.time() - t0:.1f}s", flush=True)

    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), MODEL_WEIGHTS_PT)
    model.eval()
    model.export_to_npz(MODEL_WEIGHTS_NPZ)
    print(f"[Train V2] Đã lưu trọng số PyTorch ({MODEL_WEIGHTS_PT}) & NumPy ({MODEL_WEIGHTS_NPZ})!", flush=True)

    if args.recompute_embeddings:
        print(f"[Train V2] Đang chuẩn hóa lại tensor & cập nhật ST-GCN + Transformer embeddings cho {len(valid_paths)} tệp `.npz`...", flush=True)
        np_enc = VSLSTGCNTransformerNumpy(weights_path=MODEL_WEIGHTS_NPZ)
        for i, p in enumerate(valid_paths, start=1):
            with np.load(p, allow_pickle=False) as z:
                items = {k: z[k] for k in z.files}
            s32 = items["skel_32"].astype(np.float32)
            n32 = items["nmm_32"].astype(np.float32)
            stgcn_t = build_multistream_skeleton_tensor(s32)
            face_t = build_face_temporal_tensor(n32)
            out = np_enc.encode(stgcn_t, face_t)
            items["stgcn_tensor"] = stgcn_t.astype(np.float16)
            items["face_tensor"] = face_t.astype(np.float16)
            items["stgcn_global_emb"] = out["global_embedding"].astype(np.float32)
            items["stgcn_frame_emb"] = out["frame_embeddings"].astype(np.float16)
            np.savez_compressed(p, **items)
            if i % 500 == 0 or i == len(valid_paths):
                print(f"  Đã cập nhật embedding: {i}/{len(valid_paths)}", flush=True)
        print("[Train V2] Hoàn tất cập nhật embeddings!", flush=True)


if __name__ == "__main__":
    main()
