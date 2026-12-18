import React, { useEffect, useRef } from 'react';
import { FACE_NMM_CONTOURS } from '../../services/vslV2Extractor';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const POSE_UPPER_CONNECTIONS = [
  [11, 12],
  [11, 13], [13, 15],
  [12, 14], [14, 16],
];
const POSE_UPPER_JOINTS = [11, 12, 13, 14, 15, 16];
const FINGERTIP_SET = new Set([4, 8, 12, 16, 20]);

/**
 * CanvasSkeletonV2
 * Vẽ đồng thời ở 60 FPS:
 *   1. Khung xương thân trên + Hai bàn tay (21 khớp/tay, khoanh đỏ các khớp lỗi `badJoints`)
 *   2. Lưới điểm mốc Biểu cảm Ngữ pháp Phi Thủ Ngữ FaceMesh NMM (lông mày, mắt, khẩu hình miệng, trục đầu)
 */
export default function CanvasSkeletonV2({
  width = 640,
  height = 480,
  landmarksRef = null,
  badJoints = [],
  showFaceMesh = true,
  isRecording = false,
}) {
  const canvasRef = useRef(null);
  const badJointsRef = useRef(badJoints);
  const showFaceRef = useRef(showFaceMesh);
  const isRecRef = useRef(isRecording);

  badJointsRef.current = badJoints;
  showFaceRef.current = showFaceMesh;
  isRecRef.current = isRecording;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let animId;

    const drawContour = (pts, indices, color, lineWidth = 2) => {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < indices.length; i++) {
        const p = pts[indices[i]];
        if (!p) continue;
        const x = p.x * width;
        const y = p.y * height;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    };

    const drawFaceNmm = (facePts) => {
      if (!facePts || facePts.length < 34 || !showFaceRef.current) return;

      // Lông mày (vàng hổ phách nổi bật cho biểu cảm câu hỏi/nhấn mạnh)
      drawContour(facePts, FACE_NMM_CONTOURS.leftBrow, '#f59e0b', 2.4);
      drawContour(facePts, FACE_NMM_CONTOURS.rightBrow, '#f59e0b', 2.4);
      // Viền mắt (tím nhạt)
      drawContour(facePts, FACE_NMM_CONTOURS.leftEye, '#a855f7', 1.6);
      drawContour(facePts, FACE_NMM_CONTOURS.rightEye, '#a855f7', 1.6);
      // Khẩu hình miệng (hồng san hô)
      drawContour(facePts, FACE_NMM_CONTOURS.mouthOuter, '#fb7185', 2.0);
      drawContour(facePts, FACE_NMM_CONTOURS.mouthInner, '#fda4af', 1.4);

      // Trục định vị góc đầu 3D (mũi - cằm - hai má)
      const nose = facePts[30];
      const chin = facePts[31];
      const lCheek = facePts[32];
      const rCheek = facePts[33];
      if (nose && chin && lCheek && rCheek) {
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(lCheek.x * width, lCheek.y * height);
        ctx.lineTo(nose.x * width, nose.y * height);
        ctx.lineTo(rCheek.x * width, rCheek.y * height);
        ctx.moveTo(nose.x * width, nose.y * height);
        ctx.lineTo(chin.x * width, chin.y * height);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Chấm các điểm mốc NMM chính
      for (let i = 0; i < facePts.length; i++) {
        const p = facePts[i];
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, i >= 30 ? 3.2 : 2.1, 0, Math.PI * 2);
        ctx.fillStyle = i < 10 ? '#fbbf24' : i < 22 ? '#c084fc' : i < 30 ? '#fb7185' : '#38bdf8';
        ctx.fill();
      }
    };

    const drawHand = (hand) => {
      if (!hand || hand.length < 21) return;
      const badSet = new Set(badJointsRef.current || []);

      ctx.beginPath();
      for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
        const [a, b] = HAND_CONNECTIONS[i];
        const p1 = hand[a];
        const p2 = hand[b];
        if (!p1 || !p2) continue;
        ctx.moveTo(p1.x * width, p1.y * height);
        ctx.lineTo(p2.x * width, p2.y * height);
      }
      ctx.strokeStyle = isRecRef.current ? '#22c55e' : '#10b981';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.stroke();

      for (let i = 0; i < hand.length; i++) {
        const p = hand[i];
        if (!p) continue;
        const isBad = badSet.has(i);
        const radius = isBad ? 5.5 : FINGERTIP_SET.has(i) ? 4.3 : 3.2;
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, radius, 0, Math.PI * 2);
        ctx.fillStyle = isBad ? '#ef4444' : '#ffffff';
        ctx.fill();
        ctx.lineWidth = isBad ? 2.2 : 1.8;
        ctx.strokeStyle = isBad ? '#fecaca' : '#059669';
        ctx.stroke();
      }
    };

    const drawPose = (pose) => {
      if (!pose || pose.length < 17) return;
      ctx.beginPath();
      for (let i = 0; i < POSE_UPPER_CONNECTIONS.length; i++) {
        const [a, b] = POSE_UPPER_CONNECTIONS[i];
        const p1 = pose[a];
        const p2 = pose[b];
        if (!p1 || !p2) continue;
        if ((p1.visibility ?? 1) < 0.3 || (p2.visibility ?? 1) < 0.3) continue;
        ctx.moveTo(p1.x * width, p1.y * height);
        ctx.lineTo(p2.x * width, p2.y * height);
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      for (let i = 0; i < POSE_UPPER_JOINTS.length; i++) {
        const p = pose[POSE_UPPER_JOINTS[i]];
        if (!p || (p.visibility ?? 1) < 0.3) continue;
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
      }
    };

    const render = () => {
      ctx.clearRect(0, 0, width, height);
      const data = landmarksRef?.current;
      if (data) {
        drawPose(data.poseLandmarks);
        drawFaceNmm(data.faceNmmPoints);
        drawHand(data.leftHandLandmarks);
        drawHand(data.rightHandLandmarks);
      }
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      if (animId) cancelAnimationFrame(animId);
    };
  }, [width, height, landmarksRef]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 3,
      }}
    />
  );
}
