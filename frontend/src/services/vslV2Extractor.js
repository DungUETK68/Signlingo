/**
 * vslV2Extractor.js
 * Bộ trích xuất đặc trưng phía trình duyệt dành riêng cho Thuật toán V2:
 *   - 75 điểm khung xương Holistic (33 Pose + 21 Tay trái + 21 Tay phải)
 *   - 34 điểm mốc FaceMesh NMM (lông mày, mắt, khẩu hình miệng, trục định hướng đầu 3D)
 *   - Tính toán trạng thái biểu cảm trực quan theo thời gian thực để hiển thị trên phòng tập AI V2.
 *
 * Tất cả chỉ số FaceMesh khớp 1-1 với `backend-ai/vsl_stgcn_v2/config.py` (tất cả đều < 468).
 */

export const FACE_NMM_INDICES = [
  // Lông mày trái (0..4)
  70, 63, 105, 66, 107,
  // Lông mày phải (5..9)
  336, 296, 334, 293, 300,
  // Mắt trái (10..15)
  33, 160, 158, 133, 153, 144,
  // Mắt phải (16..21)
  362, 385, 387, 263, 373, 380,
  // Miệng ngoài & trong (22..29)
  61, 291, 13, 14, 78, 308, 0, 17,
  // Khung định vị góc đầu 3D (30..33): nose, chin, left_cheek, right_cheek
  1, 152, 234, 454,
];

// Các đường nối vẽ trực quan FaceMesh NMM trên Canvas V2 (dùng chỉ số cục bộ 0..33)
export const FACE_NMM_CONTOURS = {
  leftBrow: [0, 1, 2, 3, 4],
  rightBrow: [5, 6, 7, 8, 9],
  leftEye: [10, 11, 12, 13, 14, 15, 10],
  rightEye: [16, 17, 18, 19, 20, 21, 16],
  mouthOuter: [22, 28, 23, 29, 22],
  mouthInner: [26, 24, 27, 25, 26],
};

/**
 * Trích xuất đồng thời 75 điểm khung xương & 34 điểm FaceMesh NMM từ kết quả MediaPipe Holistic.
 */
export function extractV2Frame(results) {
  if (!results) return null;
  const { poseLandmarks, leftHandLandmarks, rightHandLandmarks, faceLandmarks } = results;
  if (!poseLandmarks && !leftHandLandmarks && !rightHandLandmarks && !faceLandmarks) {
    return null;
  }

  const frame75 = [];
  for (let i = 0; i < 33; i++) {
    const lm = poseLandmarks ? poseLandmarks[i] : null;
    frame75.push(lm ? [lm.x, lm.y, lm.z || 0] : [0, 0, 0]);
  }
  for (let i = 0; i < 21; i++) {
    const lm = leftHandLandmarks ? leftHandLandmarks[i] : null;
    frame75.push(lm ? [lm.x, lm.y, lm.z || 0] : [0, 0, 0]);
  }
  for (let i = 0; i < 21; i++) {
    const lm = rightHandLandmarks ? rightHandLandmarks[i] : null;
    frame75.push(lm ? [lm.x, lm.y, lm.z || 0] : [0, 0, 0]);
  }

  const face34 = [];
  const hasFace = !!(faceLandmarks && faceLandmarks.length >= 468);
  for (let i = 0; i < FACE_NMM_INDICES.length; i++) {
    const lm = hasFace ? faceLandmarks[FACE_NMM_INDICES[i]] : null;
    face34.push(lm ? [lm.x, lm.y, lm.z || 0] : [0, 0, 0]);
  }

  return {
    frame75,
    face34,
    hasFace,
    hasLeftHand: !!(leftHandLandmarks && leftHandLandmarks.length >= 21),
    hasRightHand: !!(rightHandLandmarks && rightHandLandmarks.length >= 21),
  };
}

/**
 * Trích mảng điểm object `{x, y, z}` cho CanvasSkeletonV2 vẽ lưới biểu cảm FaceMesh.
 */
export function extractFaceNmmPointsForCanvas(faceLandmarks) {
  if (!faceLandmarks || faceLandmarks.length < 468) return null;
  return FACE_NMM_INDICES.map((idx) => {
    const lm = faceLandmarks[idx];
    return lm ? { x: lm.x, y: lm.y, z: lm.z || 0 } : null;
  });
}

/**
 * Ước lượng nhanh chỉ số biểu cảm phi thủ ngữ (hiển thị realtime telemetry cho người học).
 */
export function computeLiveNmmTelemetry(faceLandmarks) {
  if (!faceLandmarks || faceLandmarks.length < 468) {
    return { detected: false, browState: 'Chưa thấy mặt', mouthState: '--', headState: '--' };
  }
  const p = (idx) => faceLandmarks[idx];
  const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  const lOuter = p(33);
  const rOuter = p(263);
  const iod = Math.max(dist2(lOuter, rOuter), 1e-4);

  const lEyeMidY = (p(33).y + p(133).y) * 0.5;
  const rEyeMidY = (p(362).y + p(263).y) * 0.5;
  const browRaise = ((lEyeMidY - p(105).y) + (rEyeMidY - p(334).y)) * 0.5 / iod;

  const mouthW = Math.max(dist2(p(61), p(291)), 1e-4);
  const mouthH = dist2(p(13), p(14));
  const mar = mouthH / mouthW;

  const nose = p(1);
  const lCheek = p(234);
  const rCheek = p(454);
  const faceW = Math.max(dist2(lCheek, rCheek), 1e-4);
  const yaw = (dist2(nose, lCheek) - dist2(rCheek, nose)) / faceW;
  const rollDeg = (Math.atan2(rOuter.y - lOuter.y, rOuter.x - lOuter.x) * 180) / Math.PI;

  let browState = 'Tự nhiên';
  if (browRaise > 0.24) browState = 'Nhướn mày';
  else if (browRaise < 0.14) browState = 'Nhíu mày';

  let mouthState = 'Khép nhẹ';
  if (mar > 0.28) mouthState = 'Mở khẩu hình';
  else if (mar > 0.12) mouthState = 'Hơi mở';

  let headState = 'Chính diện';
  if (Math.abs(yaw) > 0.18) headState = yaw > 0 ? 'Xoay phải' : 'Xoay trái';
  else if (Math.abs(rollDeg) > 10) headState = 'Nghiêng đầu';

  return {
    detected: true,
    browState,
    mouthState,
    headState,
  };
}
