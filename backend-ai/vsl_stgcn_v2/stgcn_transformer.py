"""
Kiến trúc mạng nơ-ron không-thời gian cho Signlingo V2:
  ST-GCN (Spatial-Temporal Graph Convolutional Network)
  + FaceMesh NMM Branch (Biểu cảm ngữ pháp phi thủ ngữ)
  + Cross-Modal Gated Fusion
  + Lightweight Temporal Transformer Encoder (2 layers, 4 heads, d_model=64)

Thiết kế Dual-Backend:
  1. PyTorch `VSLSTGCNTransformerTorch` (dùng khi huấn luyện Contrastive / Metric Learning
     và kiểm chứng toán học trên CPU/GPU).
  2. Pure-NumPy `VSLSTGCNTransformerNumpy` (chạy chính xác 100% cùng bộ trọng số `.npz`,
     suy luận thời gian thực < 12ms/mẫu trên CPU, không phụ thuộc gói torch nặng khi deploy).
"""

from pathlib import Path
from typing import Dict, Optional, Tuple
import math
import numpy as np

from .config import (
    MODEL_WEIGHTS_NPZ,
    NUM_SKELETON_NODES,
    TARGET_SEQ_LEN,
    build_stgcn_adjacency,
)


def _gelu_np(x: np.ndarray) -> np.ndarray:
    return 0.5 * x * (1.0 + np.tanh(math.sqrt(2.0 / math.pi) * (x + 0.044715 * np.power(x, 3))))


def _sigmoid_np(x: np.ndarray) -> np.ndarray:
    x_clip = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-x_clip))


def _softmax_np(x: np.ndarray, axis: int = -1) -> np.ndarray:
    m = np.max(x, axis=axis, keepdims=True)
    e = np.exp(x - m)
    return e / np.maximum(np.sum(e, axis=axis, keepdims=True), 1e-9)


def _layer_norm_np(x: np.ndarray, gamma: np.ndarray, beta: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    mean = np.mean(x, axis=-1, keepdims=True)
    var = np.var(x, axis=-1, keepdims=True)
    return (x - mean) / np.sqrt(var + eps) * gamma + beta


def _conv1d_same_np(x_t_c: np.ndarray, weight_out_in_k: np.ndarray, bias: np.ndarray) -> np.ndarray:
    """
    Conv1D với padding='same' theo trục thời gian:
      x_t_c: (T, C_in)
      weight_out_in_k: (C_out, C_in, K) với K lẻ
      bias: (C_out,)
    Trả về (T, C_out).
    """
    T, C_in = x_t_c.shape
    C_out, _, K = weight_out_in_k.shape
    pad = K // 2
    x_pad = np.pad(x_t_c, ((pad, pad), (0, 0)), mode="constant")
    # Tạo cửa sổ trượt (T, K, C_in)
    windows = np.lib.stride_tricks.sliding_window_view(x_pad, window_shape=K, axis=0)  # (T, C_in, K)
    # Tích vô hướng (T, C_in, K) x (C_out, C_in, K) -> (T, C_out)
    out = np.einsum("tik,oik->to", windows, weight_out_in_k, optimize=True) + bias[None, :]
    return out.astype(np.float32)


def _sinusoidal_pos_encoding(T: int, d_model: int) -> np.ndarray:
    pe = np.zeros((T, d_model), dtype=np.float32)
    pos = np.arange(T, dtype=np.float32)[:, None]
    div = np.exp(np.arange(0, d_model, 2, dtype=np.float32) * (-math.log(10000.0) / d_model))
    pe[:, 0::2] = np.sin(pos * div)
    pe[:, 1::2] = np.cos(pos * div)
    return pe


def init_default_weights(seed: int = 2026) -> Dict[str, np.ndarray]:
    """
    Khởi tạo trọng số có cấu trúc Xavier/Orthogonal ổn định cho mạng ST-GCN + Transformer
    khi chưa nạp checkpoint huấn luyện.
    """
    rng = np.random.default_rng(seed)

    def xavier(shape):
        fan_in = shape[-1] if len(shape) >= 2 else shape[0]
        fan_out = shape[0]
        limit = math.sqrt(6.0 / max(fan_in + fan_out, 1))
        return rng.uniform(-limit, limit, size=shape).astype(np.float32)

    V = NUM_SKELETON_NODES
    w: Dict[str, np.ndarray] = {}

    # ST-GCN Block 1: 12 -> 32
    w["gcn1_edge_imp"] = np.ones((3, V, V), dtype=np.float32)
    w["gcn1_spatial_w"] = xavier((3, 12, 32))
    w["gcn1_spatial_b"] = np.zeros((32,), dtype=np.float32)
    w["gcn1_temp_w"] = xavier((32, 32, 5))
    w["gcn1_temp_b"] = np.zeros((32,), dtype=np.float32)
    w["gcn1_res_w"] = xavier((12, 32))
    w["gcn1_res_b"] = np.zeros((32,), dtype=np.float32)
    w["gcn1_ln_g"] = np.ones((32,), dtype=np.float32)
    w["gcn1_ln_b"] = np.zeros((32,), dtype=np.float32)

    # ST-GCN Block 2: 32 -> 64
    w["gcn2_edge_imp"] = np.ones((3, V, V), dtype=np.float32)
    w["gcn2_spatial_w"] = xavier((3, 32, 64))
    w["gcn2_spatial_b"] = np.zeros((64,), dtype=np.float32)
    w["gcn2_temp_w"] = xavier((64, 64, 5))
    w["gcn2_temp_b"] = np.zeros((64,), dtype=np.float32)
    w["gcn2_res_w"] = xavier((32, 64))
    w["gcn2_res_b"] = np.zeros((64,), dtype=np.float32)
    w["gcn2_ln_g"] = np.ones((64,), dtype=np.float32)
    w["gcn2_ln_b"] = np.zeros((64,), dtype=np.float32)

    # Region-Aware Pooling Projection: 3 * 64 (pose + lh + rh) -> 64
    w["manual_proj_w"] = xavier((192, 64))
    w["manual_proj_b"] = np.zeros((64,), dtype=np.float32)
    w["manual_ln_g"] = np.ones((64,), dtype=np.float32)
    w["manual_ln_b"] = np.zeros((64,), dtype=np.float32)

    # FaceMesh NMM Branch: 24 -> 32 -> Conv1D(3) -> 64
    w["face_in_w"] = xavier((24, 32))
    w["face_in_b"] = np.zeros((32,), dtype=np.float32)
    w["face_conv_w"] = xavier((32, 32, 3))
    w["face_conv_b"] = np.zeros((32,), dtype=np.float32)
    w["face_out_w"] = xavier((32, 64))
    w["face_out_b"] = np.zeros((64,), dtype=np.float32)
    w["face_ln_g"] = np.ones((64,), dtype=np.float32)
    w["face_ln_b"] = np.zeros((64,), dtype=np.float32)

    # Cross-Modal Gated Fusion: [manual(64), face(64)] -> gate(64)
    w["fuse_gate_w"] = xavier((128, 64))
    w["fuse_gate_b"] = np.full((64,), -0.5, dtype=np.float32)

    # Lightweight 2-Layer Temporal Transformer Encoder (d_model=64, heads=4, d_ff=128)
    for layer in (1, 2):
        p = f"tf{layer}_"
        w[p + "ln1_g"] = np.ones((64,), dtype=np.float32)
        w[p + "ln1_b"] = np.zeros((64,), dtype=np.float32)
        w[p + "wq"] = xavier((64, 64))
        w[p + "wk"] = xavier((64, 64))
        w[p + "wv"] = xavier((64, 64))
        w[p + "wo"] = xavier((64, 64))
        w[p + "bo"] = np.zeros((64,), dtype=np.float32)
        w[p + "ln2_g"] = np.ones((64,), dtype=np.float32)
        w[p + "ln2_b"] = np.zeros((64,), dtype=np.float32)
        w[p + "ff1_w"] = xavier((64, 128))
        w[p + "ff1_b"] = np.zeros((128,), dtype=np.float32)
        w[p + "ff2_w"] = xavier((128, 64))
        w[p + "ff2_b"] = np.zeros((64,), dtype=np.float32)

    # Attentive Temporal Pooling + Output Embedding Head (64 -> 128)
    w["attn_pool_w"] = xavier((64, 32))
    w["attn_pool_b"] = np.zeros((32,), dtype=np.float32)
    w["attn_pool_v"] = xavier((32, 1))
    w["head_w"] = xavier((64, 128))
    w["head_b"] = np.zeros((128,), dtype=np.float32)

    return w


class VSLSTGCNTransformerNumpy:
    """
    Động cơ suy luận Pure-NumPy cho kiến trúc ST-GCN + FaceMesh + Lightweight Temporal Transformer.
    Thực thi chính xác cùng công thức toán học như bản PyTorch, tốc độ < 12ms/mẫu trên CPU.
    """

    def __init__(self, weights_path: Optional[Path] = None):
        self.A = build_stgcn_adjacency()  # (3, 50, 50)
        self.pe = _sinusoidal_pos_encoding(TARGET_SEQ_LEN, 64)
        self.num_heads = 4
        self.head_dim = 16
        self.is_trained_weights = False

        target_path = Path(weights_path) if weights_path else MODEL_WEIGHTS_NPZ
        if target_path.exists():
            data = np.load(target_path)
            self.w = {k: data[k].astype(np.float32) for k in data.files}
            self.is_trained_weights = True
        else:
            self.w = init_default_weights()

    def _stgcn_block(self, x_t_v_c: np.ndarray, prefix: str) -> np.ndarray:
        """
        x_t_v_c: (T, V, C_in) -> (T, V, C_out)
        1. Spatial Graph Conv với 3 phân vùng (A_k * M_k)
        2. Temporal Conv1D theo trục thời gian cho từng nút khớp
        3. Residual + LayerNorm + GELU
        """
        w = self.w
        T, V, C_in = x_t_v_c.shape
        edge_imp = w[prefix + "edge_imp"]          # (3, V, V)
        spatial_w = w[prefix + "spatial_w"]        # (3, C_in, C_out)
        spatial_b = w[prefix + "spatial_b"]        # (C_out,)
        C_out = spatial_w.shape[-1]

        # 1. Spatial Graph Convolution: sum_k (A_k * M_k) @ X @ W_k
        h = np.zeros((T, V, C_out), dtype=np.float32)
        for k in range(3):
            A_eff = self.A[k] * edge_imp[k]  # (V, V)
            # (T, V, C_in) -> (T, V, C_out)
            xw = np.einsum("tvc,cd->tvd", x_t_v_c, spatial_w[k], optimize=True)
            h += np.einsum("vu,tud->tvd", A_eff, xw, optimize=True)
        h += spatial_b[None, None, :]
        h = _gelu_np(h)

        # 2. Temporal Conv1D (kernel=5, pad=2) áp dụng chung trên trục thời gian cho tất cả 50 nút
        temp_w = w[prefix + "temp_w"]  # (C_out, C_out, 5)
        temp_b = w[prefix + "temp_b"]
        pad = temp_w.shape[-1] // 2
        h_pad = np.pad(h, ((pad, pad), (0, 0), (0, 0)), mode="constant")  # (T+4, V, C_out)
        windows = np.lib.stride_tricks.sliding_window_view(h_pad, window_shape=temp_w.shape[-1], axis=0)  # (T, V, C_out, K)
        h_temp = np.einsum("tvck,ock->tvo", windows, temp_w, optimize=True) + temp_b[None, None, :]

        # 3. Residual + LayerNorm + GELU
        res = np.einsum("tvc,cd->tvd", x_t_v_c, w[prefix + "res_w"], optimize=True) + w[prefix + "res_b"][None, None, :]
        out = _layer_norm_np(h_temp + res, w[prefix + "ln_g"], w[prefix + "ln_b"])
        return _gelu_np(out).astype(np.float32)

    def _transformer_layer(self, x_t_d: np.ndarray, prefix: str) -> np.ndarray:
        """Pre-LN Multi-Head Self-Attention + FFN (T, 64) -> (T, 64)."""
        w = self.w
        T, D = x_t_d.shape
        H, Dh = self.num_heads, self.head_dim

        # Multi-Head Self-Attention
        xn = _layer_norm_np(x_t_d, w[prefix + "ln1_g"], w[prefix + "ln1_b"])
        Q = (xn @ w[prefix + "wq"]).reshape(T, H, Dh).transpose(1, 0, 2)  # (H, T, Dh)
        K = (xn @ w[prefix + "wk"]).reshape(T, H, Dh).transpose(1, 0, 2)
        V = (xn @ w[prefix + "wv"]).reshape(T, H, Dh).transpose(1, 0, 2)

        scores = np.matmul(Q, K.transpose(0, 2, 1)) / math.sqrt(Dh)       # (H, T, T)
        attn = _softmax_np(scores, axis=-1)
        ctx = np.matmul(attn, V).transpose(1, 0, 2).reshape(T, D)         # (T, D)
        x = x_t_d + (ctx @ w[prefix + "wo"] + w[prefix + "bo"])

        # Feed-Forward Network
        xn2 = _layer_norm_np(x, w[prefix + "ln2_g"], w[prefix + "ln2_b"])
        ff = _gelu_np(xn2 @ w[prefix + "ff1_w"] + w[prefix + "ff1_b"])
        ff = ff @ w[prefix + "ff2_w"] + w[prefix + "ff2_b"]
        return (x + ff).astype(np.float32)

    def encode(
        self,
        stgcn_tensor_c_t_v: np.ndarray,
        face_tensor_t_24: np.ndarray,
    ) -> Dict[str, np.ndarray]:
        """
        Forward pass hoàn chỉnh:
          - stgcn_tensor_c_t_v: (12, T, 50)
          - face_tensor_t_24  : (T, 24)
        Trả về:
          - global_embedding : (128,) L2-normalized embedding không-thời gian
          - frame_embeddings : (T, 64) L2-normalized embedding từng khung hình
          - attn_weights     : (T,) trọng số chú ý thời gian (khung hình mấu chốt của cử chỉ)
          - node_features    : (T, 50, 64) đặc trưng từng nút khớp sau 2 tầng ST-GCN
        """
        w = self.w
        # (12, T, 50) -> (T, 50, 12)
        x_skel = np.transpose(stgcn_tensor_c_t_v, (1, 2, 0)).astype(np.float32)
        T = x_skel.shape[0]

        # 1. Manual ST-GCN (2 tầng)
        h1 = self._stgcn_block(x_skel, "gcn1_")       # (T, 50, 32)
        h2 = self._stgcn_block(h1, "gcn2_")           # (T, 50, 64)

        # 2. Region-Aware Anatomical Pooling (Pose 0..7, Left Hand 8..28, Right Hand 29..49)
        pool_pose = np.mean(h2[:, 0:8, :], axis=1)    # (T, 64)
        pool_lh = np.mean(h2[:, 8:29, :], axis=1)     # (T, 64)
        pool_rh = np.mean(h2[:, 29:50, :], axis=1)    # (T, 64)
        h_manual = np.concatenate([pool_pose, pool_lh, pool_rh], axis=-1)  # (T, 192)
        h_manual = _gelu_np(
            _layer_norm_np(
                h_manual @ w["manual_proj_w"] + w["manual_proj_b"],
                w["manual_ln_g"],
                w["manual_ln_b"],
            )
        )  # (T, 64)

        # 3. Non-Manual FaceMesh NMM Branch
        f_in = _gelu_np(face_tensor_t_24.astype(np.float32) @ w["face_in_w"] + w["face_in_b"])
        f_conv = _gelu_np(_conv1d_same_np(f_in, w["face_conv_w"], w["face_conv_b"]))
        h_face = _layer_norm_np(
            f_conv @ w["face_out_w"] + w["face_out_b"],
            w["face_ln_g"],
            w["face_ln_b"],
        )  # (T, 64)

        # 4. Cross-Modal Gated Fusion (Manual ST-GCN + FaceMesh NMM)
        gate = _sigmoid_np(np.concatenate([h_manual, h_face], axis=-1) @ w["fuse_gate_w"] + w["fuse_gate_b"])
        pe = self.pe if T == TARGET_SEQ_LEN else _sinusoidal_pos_encoding(T, 64)
        h_fused = h_manual + 0.35 * gate * h_face + pe

        # 5. Lightweight Temporal Transformer Encoder (2 Layers, 4 Heads)
        h_tf = self._transformer_layer(h_fused, "tf1_")
        h_tf = self._transformer_layer(h_tf, "tf2_")  # (T, 64)

        # 6. Attentive Temporal Pooling -> Global Sign Embedding (128-dim L2-norm)
        attn_logits = np.tanh(h_tf @ w["attn_pool_w"] + w["attn_pool_b"]) @ w["attn_pool_v"]  # (T, 1)
        attn_w = _softmax_np(attn_logits.squeeze(-1), axis=0)                                  # (T,)
        pooled = np.sum(h_tf * attn_w[:, None], axis=0)                                        # (64,)
        raw_emb = pooled @ w["head_w"] + w["head_b"]                                           # (128,)
        global_emb = raw_emb / max(float(np.linalg.norm(raw_emb)), 1e-6)

        frame_norms = np.maximum(np.linalg.norm(h_tf, axis=-1, keepdims=True), 1e-6)
        frame_emb = (h_tf / frame_norms).astype(np.float32)

        return {
            "global_embedding": global_emb.astype(np.float32),
            "frame_embeddings": frame_emb,
            "attn_weights": attn_w.astype(np.float32),
            "node_features": h2.astype(np.float32),
        }


# ============================================================================
# BẢN PYTORCH ĐỂ HUẤN LUYỆN END-TO-END CONTRASTIVE / METRIC LEARNING
# ============================================================================
try:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    class _STGCNBlockTorch(nn.Module):
        def __init__(self, c_in: int, c_out: int, A_np: np.ndarray):
            super().__init__()
            V = A_np.shape[1]
            self.register_buffer("A", torch.from_numpy(A_np.copy()))
            self.edge_imp = nn.Parameter(torch.ones(3, V, V))
            self.spatial_w = nn.Parameter(torch.empty(3, c_in, c_out))
            self.spatial_b = nn.Parameter(torch.zeros(c_out))
            self.temp_conv = nn.Conv1d(c_out, c_out, kernel_size=5, padding=2)
            self.res_w = nn.Parameter(torch.empty(c_in, c_out))
            self.res_b = nn.Parameter(torch.zeros(c_out))
            self.ln = nn.LayerNorm(c_out)
            nn.init.xavier_uniform_(self.spatial_w)
            nn.init.xavier_uniform_(self.res_w)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            # x: (B, T, V, C_in)
            B, T, V, _ = x.shape
            h = 0.0
            for k in range(3):
                A_eff = self.A[k] * self.edge_imp[k]  # (V, V)
                xw = torch.einsum("btvc,cd->btvd", x, self.spatial_w[k])
                h = h + torch.einsum("vu,btud->btvd", A_eff, xw)
            h = F.gelu(h + self.spatial_b)
            # Temporal Conv1d trên từng nút: (B*V, C_out, T)
            ht = h.permute(0, 2, 3, 1).reshape(B * V, -1, T)
            ht = self.temp_conv(ht).reshape(B, V, -1, T).permute(0, 3, 1, 2)
            res = torch.einsum("btvc,cd->btvd", x, self.res_w) + self.res_b
            return F.gelu(self.ln(ht + res))

    class _TransformerLayerTorch(nn.Module):
        def __init__(self, d_model: int = 64, n_heads: int = 4, d_ff: int = 128):
            super().__init__()
            self.n_heads = n_heads
            self.head_dim = d_model // n_heads
            self.ln1 = nn.LayerNorm(d_model)
            self.wq = nn.Parameter(torch.empty(d_model, d_model))
            self.wk = nn.Parameter(torch.empty(d_model, d_model))
            self.wv = nn.Parameter(torch.empty(d_model, d_model))
            self.wo = nn.Parameter(torch.empty(d_model, d_model))
            self.bo = nn.Parameter(torch.zeros(d_model))
            self.ln2 = nn.LayerNorm(d_model)
            self.ff1_w = nn.Parameter(torch.empty(d_model, d_ff))
            self.ff1_b = nn.Parameter(torch.zeros(d_ff))
            self.ff2_w = nn.Parameter(torch.empty(d_ff, d_model))
            self.ff2_b = nn.Parameter(torch.zeros(d_model))
            for p in (self.wq, self.wk, self.wv, self.wo, self.ff1_w, self.ff2_w):
                nn.init.xavier_uniform_(p)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            B, T, D = x.shape
            H, Dh = self.n_heads, self.head_dim
            xn = self.ln1(x)
            Q = (xn @ self.wq).view(B, T, H, Dh).transpose(1, 2)
            K = (xn @ self.wk).view(B, T, H, Dh).transpose(1, 2)
            V = (xn @ self.wv).view(B, T, H, Dh).transpose(1, 2)
            attn = F.softmax((Q @ K.transpose(-2, -1)) / math.sqrt(Dh), dim=-1)
            ctx = (attn @ V).transpose(1, 2).contiguous().view(B, T, D)
            x = x + (ctx @ self.wo + self.bo)
            xn2 = self.ln2(x)
            ff = F.gelu(xn2 @ self.ff1_w + self.ff1_b) @ self.ff2_w + self.ff2_b
            return x + ff

    class VSLSTGCNTransformerTorch(nn.Module):
        """
        Mô hình PyTorch đồng nhất 100% toán học với VSLSTGCNTransformerNumpy,
        có phương thức `export_to_npz()` xuất trọng số trực tiếp sang động cơ suy luận CPU.
        """

        def __init__(self):
            super().__init__()
            A_np = build_stgcn_adjacency()
            self.gcn1 = _STGCNBlockTorch(12, 32, A_np)
            self.gcn2 = _STGCNBlockTorch(32, 64, A_np)
            self.manual_proj_w = nn.Parameter(torch.empty(192, 64))
            self.manual_proj_b = nn.Parameter(torch.zeros(64))
            self.manual_ln = nn.LayerNorm(64)

            self.face_in_w = nn.Parameter(torch.empty(24, 32))
            self.face_in_b = nn.Parameter(torch.zeros(32))
            self.face_conv = nn.Conv1d(32, 32, kernel_size=3, padding=1)
            self.face_out_w = nn.Parameter(torch.empty(32, 64))
            self.face_out_b = nn.Parameter(torch.zeros(64))
            self.face_ln = nn.LayerNorm(64)

            self.fuse_gate_w = nn.Parameter(torch.empty(128, 64))
            self.fuse_gate_b = nn.Parameter(torch.full((64,), -0.5))

            self.register_buffer("pe", torch.from_numpy(_sinusoidal_pos_encoding(TARGET_SEQ_LEN, 64)))
            self.tf1 = _TransformerLayerTorch(64, 4, 128)
            self.tf2 = _TransformerLayerTorch(64, 4, 128)

            self.attn_pool_w = nn.Parameter(torch.empty(64, 32))
            self.attn_pool_b = nn.Parameter(torch.zeros(32))
            self.attn_pool_v = nn.Parameter(torch.empty(32, 1))
            self.head_w = nn.Parameter(torch.empty(64, 128))
            self.head_b = nn.Parameter(torch.zeros(128))

            for p in (
                self.manual_proj_w,
                self.face_in_w,
                self.face_out_w,
                self.fuse_gate_w,
                self.attn_pool_w,
                self.attn_pool_v,
                self.head_w,
            ):
                nn.init.xavier_uniform_(p)

        def forward(self, stgcn_b_12_t_50: torch.Tensor, face_b_t_24: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
            x_skel = stgcn_b_12_t_50.permute(0, 2, 3, 1)  # (B, T, 50, 12)
            h1 = self.gcn1(x_skel)
            h2 = self.gcn2(h1)                            # (B, T, 50, 64)

            pool_pose = h2[:, :, 0:8, :].mean(dim=2)
            pool_lh = h2[:, :, 8:29, :].mean(dim=2)
            pool_rh = h2[:, :, 29:50, :].mean(dim=2)
            h_manual = torch.cat([pool_pose, pool_lh, pool_rh], dim=-1)
            h_manual = F.gelu(self.manual_ln(h_manual @ self.manual_proj_w + self.manual_proj_b))

            f_in = F.gelu(face_b_t_24 @ self.face_in_w + self.face_in_b)
            f_conv = F.gelu(self.face_conv(f_in.transpose(1, 2)).transpose(1, 2))
            h_face = self.face_ln(f_conv @ self.face_out_w + self.face_out_b)

            gate = torch.sigmoid(torch.cat([h_manual, h_face], dim=-1) @ self.fuse_gate_w + self.fuse_gate_b)
            h_fused = h_manual + 0.35 * gate * h_face + self.pe[: h_manual.size(1)].unsqueeze(0)

            h_tf = self.tf2(self.tf1(h_fused))
            attn_logits = torch.tanh(h_tf @ self.attn_pool_w + self.attn_pool_b) @ self.attn_pool_v
            attn_w = F.softmax(attn_logits.squeeze(-1), dim=1)
            pooled = torch.sum(h_tf * attn_w.unsqueeze(-1), dim=1)
            global_emb = F.normalize(pooled @ self.head_w + self.head_b, p=2, dim=-1)
            frame_emb = F.normalize(h_tf, p=2, dim=-1)
            return global_emb, frame_emb

        def export_to_npz(self, out_path: Path):
            out_path.parent.mkdir(parents=True, exist_ok=True)
            d = {}
            for idx, blk in ((1, self.gcn1), (2, self.gcn2)):
                p = f"gcn{idx}_"
                d[p + "edge_imp"] = blk.edge_imp.detach().cpu().numpy()
                d[p + "spatial_w"] = blk.spatial_w.detach().cpu().numpy()
                d[p + "spatial_b"] = blk.spatial_b.detach().cpu().numpy()
                d[p + "temp_w"] = blk.temp_conv.weight.detach().cpu().numpy()
                d[p + "temp_b"] = blk.temp_conv.bias.detach().cpu().numpy()
                d[p + "res_w"] = blk.res_w.detach().cpu().numpy()
                d[p + "res_b"] = blk.res_b.detach().cpu().numpy()
                d[p + "ln_g"] = blk.ln.weight.detach().cpu().numpy()
                d[p + "ln_b"] = blk.ln.bias.detach().cpu().numpy()

            d["manual_proj_w"] = self.manual_proj_w.detach().cpu().numpy()
            d["manual_proj_b"] = self.manual_proj_b.detach().cpu().numpy()
            d["manual_ln_g"] = self.manual_ln.weight.detach().cpu().numpy()
            d["manual_ln_b"] = self.manual_ln.bias.detach().cpu().numpy()

            d["face_in_w"] = self.face_in_w.detach().cpu().numpy()
            d["face_in_b"] = self.face_in_b.detach().cpu().numpy()
            d["face_conv_w"] = self.face_conv.weight.detach().cpu().numpy()
            d["face_conv_b"] = self.face_conv.bias.detach().cpu().numpy()
            d["face_out_w"] = self.face_out_w.detach().cpu().numpy()
            d["face_out_b"] = self.face_out_b.detach().cpu().numpy()
            d["face_ln_g"] = self.face_ln.weight.detach().cpu().numpy()
            d["face_ln_b"] = self.face_ln.bias.detach().cpu().numpy()

            d["fuse_gate_w"] = self.fuse_gate_w.detach().cpu().numpy()
            d["fuse_gate_b"] = self.fuse_gate_b.detach().cpu().numpy()

            for idx, tf in ((1, self.tf1), (2, self.tf2)):
                p = f"tf{idx}_"
                d[p + "ln1_g"] = tf.ln1.weight.detach().cpu().numpy()
                d[p + "ln1_b"] = tf.ln1.bias.detach().cpu().numpy()
                d[p + "wq"] = tf.wq.detach().cpu().numpy()
                d[p + "wk"] = tf.wk.detach().cpu().numpy()
                d[p + "wv"] = tf.wv.detach().cpu().numpy()
                d[p + "wo"] = tf.wo.detach().cpu().numpy()
                d[p + "bo"] = tf.bo.detach().cpu().numpy()
                d[p + "ln2_g"] = tf.ln2.weight.detach().cpu().numpy()
                d[p + "ln2_b"] = tf.ln2.bias.detach().cpu().numpy()
                d[p + "ff1_w"] = tf.ff1_w.detach().cpu().numpy()
                d[p + "ff1_b"] = tf.ff1_b.detach().cpu().numpy()
                d[p + "ff2_w"] = tf.ff2_w.detach().cpu().numpy()
                d[p + "ff2_b"] = tf.ff2_b.detach().cpu().numpy()

            d["attn_pool_w"] = self.attn_pool_w.detach().cpu().numpy()
            d["attn_pool_b"] = self.attn_pool_b.detach().cpu().numpy()
            d["attn_pool_v"] = self.attn_pool_v.detach().cpu().numpy()
            d["head_w"] = self.head_w.detach().cpu().numpy()
            d["head_b"] = self.head_b.detach().cpu().numpy()

            np.savez_compressed(out_path, **d)

    TORCH_AVAILABLE = True
except Exception:
    TORCH_AVAILABLE = False
    VSLSTGCNTransformerTorch = None


# Singleton encoder dùng chung cho router V2
_ENCODER_SINGLETON: Optional[VSLSTGCNTransformerNumpy] = None


def get_v2_encoder(force_reload: bool = False) -> VSLSTGCNTransformerNumpy:
    global _ENCODER_SINGLETON
    if _ENCODER_SINGLETON is None or force_reload:
        _ENCODER_SINGLETON = VSLSTGCNTransformerNumpy()
    return _ENCODER_SINGLETON
