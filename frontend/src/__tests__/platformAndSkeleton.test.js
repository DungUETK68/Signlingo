import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Capacitor } from '@capacitor/core';
import {
  isNativePlatform,
  getServerOrigin,
  setCustomServerOrigin,
  resolveMediaUrl,
  resolveAngleVideoUrl,
  DEFAULT_PRODUCTION_SERVER,
} from '../services/platform';
import { extract75Landmarks } from '../services/skeletonTracker';

describe('Platform & MediaPipe Skeleton Services', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('TC-FE-PLAT-01: Trên Web chuẩn, giữ nguyên đường dẫn tương đối (/vsl400_videos/...) và các URL tuyệt đối / blob', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);

    expect(isNativePlatform()).toBe(false);
    expect(getServerOrigin()).toBe('');
    expect(resolveMediaUrl('/vsl400_videos/cam_on_front.mp4')).toBe('/vsl400_videos/cam_on_front.mp4');
    expect(resolveMediaUrl('blob:http://localhost:5173/abc')).toBe('blob:http://localhost:5173/abc');
    expect(resolveMediaUrl('https://cdn.example.com/v.mp4')).toBe('https://cdn.example.com/v.mp4');
    expect(resolveMediaUrl('')).toBe('');
  });

  it('TC-FE-PLAT-02: Trên ứng dụng Android Native, tự động chuyển đường dẫn video sang Production hoặc máy chủ tùy chỉnh', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

    expect(getServerOrigin()).toBe(DEFAULT_PRODUCTION_SERVER);
    expect(resolveMediaUrl('/vsl400_videos/cam_on_front.mp4')).toBe(
      'https://signlingo.id.vn/vsl400_videos/cam_on_front.mp4'
    );
    expect(resolveMediaUrl('uploads/demo.mp4')).toBe(
      'https://signlingo.id.vn/uploads/demo.mp4'
    );

    // Cho phép cấu hình máy chủ nội bộ phục vụ kiểm thử Android thật
    setCustomServerOrigin('http://192.168.1.50:8080///');
    expect(getServerOrigin()).toBe('http://192.168.1.50:8080');
    expect(resolveMediaUrl('/vsl400_videos/xin_loi_front.mp4')).toBe(
      'http://192.168.1.50:8080/vsl400_videos/xin_loi_front.mp4'
    );

    // Xóa cấu hình custom -> quay lại Production
    setCustomServerOrigin('');
    expect(getServerOrigin()).toBe(DEFAULT_PRODUCTION_SERVER);
  });

  it('TC-FE-PLAT-03: resolveAngleVideoUrl ánh xạ chính xác đủ 3 góc quay (Chính diện, Nghiêng trái, Nghiêng phải)', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);

    const sampleWord = {
      slug: 'cam_on',
      videoFront: '/vsl400_videos/cam_on_front.mp4',
    };

    expect(resolveAngleVideoUrl(sampleWord, 'front')).toBe('/vsl400_videos/cam_on_front.mp4');
    expect(resolveAngleVideoUrl(sampleWord, 'left')).toBe('/vsl400_videos/cam_on_left.mp4');
    expect(resolveAngleVideoUrl(sampleWord, 'right')).toBe('/vsl400_videos/cam_on_right.mp4');
    expect(resolveAngleVideoUrl(null, 'front')).toBe('/vsl400_videos/cam_on_front.mp4');
  });

  it('TC-FE-SKEL-04: extract75Landmarks chuẩn hóa 75 điểm mốc (33 Pose + 21 Trái + 21 Phải) và điền [0,0,0] khi khuất tay', () => {
    expect(extract75Landmarks(null)).toBeNull();
    expect(extract75Landmarks({})).toBeNull();

    const mockPose = Array.from({ length: 33 }, (_, i) => ({ x: 0.5, y: 0.4, z: i * 0.01 }));
    const mockRightHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.7, y: 0.3, z: i * 0.02 }));

    const frame75 = extract75Landmarks({
      poseLandmarks: mockPose,
      leftHandLandmarks: null,
      rightHandLandmarks: mockRightHand,
    });

    expect(frame75).toHaveLength(75);
    expect(frame75[0]).toEqual([0.5, 0.4, 0]);
    // Bàn tay trái khuất (33..53) được điền [0, 0, 0]
    expect(frame75[33]).toEqual([0, 0, 0]);
    expect(frame75[53]).toEqual([0, 0, 0]);
    // Bàn tay phải (54..74) có đầy đủ tọa độ
    expect(frame75[54]).toEqual([0.7, 0.3, 0]);
  });
});
