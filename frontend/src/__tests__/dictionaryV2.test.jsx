import { describe, it, expect } from 'vitest';
import {
  FACE_NMM_INDICES,
  extractV2Frame,
  extractFaceNmmPointsForCanvas,
  computeLiveNmmTelemetry,
} from '../services/vslV2Extractor';
import { resolveV2MediaUrl } from '../services/vslV2Api';

describe('Signlingo V2 Extractor & API Helpers (ST-GCN + FaceMesh NMM)', () => {
  it('defines exactly 34 FaceMesh NMM landmark indices all < 468', () => {
    expect(FACE_NMM_INDICES).toHaveLength(34);
    for (const idx of FACE_NMM_INDICES) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(468);
    }
  });

  it('extracts synchronized 75 skeleton landmarks and 34 FaceMesh landmarks', () => {
    const pose = Array.from({ length: 33 }, (_, i) => ({ x: i * 0.01, y: 0.3, z: 0 }));
    const rh = Array.from({ length: 21 }, (_, i) => ({ x: 0.4 + i * 0.005, y: 0.5, z: -0.02 }));
    const face = Array.from({ length: 468 }, (_, i) => ({ x: 0.5, y: 0.2 + (i % 5) * 0.01, z: 0 }));

    const frame = extractV2Frame({
      poseLandmarks: pose,
      leftHandLandmarks: null,
      rightHandLandmarks: rh,
      faceLandmarks: face,
    });

    expect(frame).not.toBeNull();
    expect(frame.frame75).toHaveLength(75);
    expect(frame.face34).toHaveLength(34);
    expect(frame.hasFace).toBe(true);
    expect(frame.hasRightHand).toBe(true);
    expect(frame.hasLeftHand).toBe(false);

    const canvasPts = extractFaceNmmPointsForCanvas(face);
    expect(canvasPts).toHaveLength(34);
  });

  it('computes live NMM facial telemetry gracefully when face is missing or present', () => {
    const missing = computeLiveNmmTelemetry(null);
    expect(missing.detected).toBe(false);

    const face = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.25, z: 0 }));
    face[33] = { x: 0.44, y: 0.21, z: 0 };
    face[133] = { x: 0.48, y: 0.21, z: 0 };
    face[362] = { x: 0.52, y: 0.21, z: 0 };
    face[263] = { x: 0.56, y: 0.21, z: 0 };
    face[105] = { x: 0.46, y: 0.175, z: 0 };
    face[334] = { x: 0.54, y: 0.175, z: 0 };
    face[61] = { x: 0.47, y: 0.29, z: 0 };
    face[291] = { x: 0.53, y: 0.29, z: 0 };
    face[13] = { x: 0.5, y: 0.285, z: 0 };
    face[14] = { x: 0.5, y: 0.305, z: 0 };
    face[1] = { x: 0.5, y: 0.25, z: 0 };
    face[234] = { x: 0.41, y: 0.25, z: 0 };
    face[454] = { x: 0.59, y: 0.25, z: 0 };

    const active = computeLiveNmmTelemetry(face);
    expect(active.detected).toBe(true);
    expect(active.browState).toBe('Nhướn mày');
    expect(active.mouthState).toBe('Mở khẩu hình');
    expect(active.headState).toBe('Chính diện');
  });

  it('resolves V2 media URLs cleanly without duplicating /api/v2 prefixes', () => {
    const url = resolveV2MediaUrl('/api/v2/videos/test.webm');
    expect(url.endsWith('/v2/videos/test.webm')).toBe(true);
    expect(url.includes('/api/v2/api/v2')).toBe(false);
  });
});
