/**
 * vslV2Api.js
 * Client gọi API riêng biệt cho bộ dữ liệu DanhMucNNKH (3.324 từ / 4.364 video)
 * và thuật toán chấm điểm V2 (ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM).
 * Hoàn toàn tách biệt với API V1 VSL400 (api.js).
 */

import { AI_API_URL } from './api';

const V2_BASE_URL = `${AI_API_URL}/v2`;

/**
 * Chuẩn hóa đường dẫn media trả về từ backend-ai V2 (`/api/v2/videos/...` hoặc `/api/v2/thumbnail/...`)
 * để tương thích đồng thời cả Vite Dev (`http://localhost:8000/api/v2/...`) và Nginx Production (`/ai/v2/...`).
 */
export function resolveV2MediaUrl(path) {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('blob:')) {
    return path;
  }
  if (path.startsWith('/api/v2/')) {
    return `${V2_BASE_URL}${path.slice('/api/v2'.length)}`;
  }
  if (path.startsWith('/v2/')) {
    return `${V2_BASE_URL}${path.slice('/v2'.length)}`;
  }
  return `${V2_BASE_URL}/${path.replace(/^\/+/, '')}`;
}

export const vslV2Api = {
  async getStats() {
    const res = await fetch(`${V2_BASE_URL}/stats`);
    if (!res.ok) throw new Error('Không thể kết nối máy chủ AI V2 (cổng 8000)');
    return res.json();
  },

  async getTopics() {
    const res = await fetch(`${V2_BASE_URL}/topics`);
    if (!res.ok) throw new Error('Không thể tải danh sách 21 chủ đề V2');
    return res.json();
  },

  async getCatalog({
    search = '',
    topic = 'all',
    region = 'all',
    pos = 'all',
    featureOnly = false,
    page = 1,
    pageSize = 24,
  } = {}) {
    const params = new URLSearchParams();
    if (search) params.append('search', search);
    if (topic && topic !== 'all') params.append('topic', topic);
    if (region && region !== 'all') params.append('region', region);
    if (pos && pos !== 'all') params.append('pos', pos);
    if (featureOnly) params.append('feature_only', 'true');
    params.append('page', String(page));
    params.append('page_size', String(pageSize));

    const res = await fetch(`${V2_BASE_URL}/catalog?${params.toString()}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Không thể tải danh mục từ điển DanhMucNNKH');
    }
    return res.json();
  },

  async getConceptDetail(conceptId) {
    const res = await fetch(`${V2_BASE_URL}/concepts/${encodeURIComponent(conceptId)}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Không tìm thấy chi tiết từ vựng');
    }
    return res.json();
  },

  async evaluateSignV2({
    conceptId = null,
    origStem = null,
    videoFile = null,
    landmarks75 = [],
    faceLandmarks = [],
    fps = 15.0,
  }) {
    const res = await fetch(`${V2_BASE_URL}/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept_id: conceptId,
        orig_stem: origStem,
        video_file: videoFile,
        landmarks_75: landmarks75,
        face_landmarks: faceLandmarks,
        fps,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || 'Lỗi chấm điểm trên động cơ AI V2');
    }
    return data;
  },
};

export default vslV2Api;
