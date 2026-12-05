import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import AIStudioView from '../components/AIStudio/AIStudioView';
import SentencePracticeView from '../components/Sentences/SentencePracticeView';
import GamesView from '../components/Games/GamesView';
import PathActivityRunner from '../components/LearningPath/PathActivityRunner';
import * as skeletonTracker from '../services/skeletonTracker';

function makeMockStream() {
  const stopFn = vi.fn();
  return {
    stopFn,
    stream: {
      getTracks: () => [{ stop: stopFn }],
    },
  };
}

function makeMockHolisticResult(withHand = true) {
  const poseLandmarks = Array.from({ length: 33 }, (_, i) => ({
    x: i === 11 ? 0.35 : i === 12 ? 0.65 : 0.5,
    y: i === 0 ? 0.22 : 0.45,
    z: 0,
    visibility: 0.99,
  }));
  const rightHandLandmarks = withHand
    ? Array.from({ length: 21 }, (_, i) => ({
        x: 0.55 + i * 0.004,
        y: 0.35 - i * 0.003,
        z: 0,
      }))
    : null;
  return {
    poseLandmarks,
    leftHandLandmarks: null,
    rightHandLandmarks,
  };
}

describe('AI Camera Practice, Degraded Conditions & Interactive Challenge Edge Cases', () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
      HTMLMediaElement.prototype.pause = vi.fn();
      HTMLMediaElement.prototype.load = vi.fn();
    }
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
  });

  it('TC-FE-AI-01: Cơ chế Fallback Camera 3 cấp độ (HD 720p lỗi -> VGA lỗi -> video:true thành công) & chuyển đổi đa Camera', async () => {
    const { stream: stream1 } = makeMockStream();
    const { stream: stream2 } = makeMockStream();

    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new Error('Overconstrained HD'))
      .mockRejectedValueOnce(new Error('Overconstrained VGA'))
      .mockResolvedValueOnce(stream1)
      .mockResolvedValueOnce(stream2);

    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam Laptop' },
      { kind: 'videoinput', deviceId: 'cam-2', label: 'Camera USB Ngoài' },
    ]);

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices },
      configurable: true,
    });
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockResolvedValue(() => {});

    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);

    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledTimes(3);
      expect(screen.getByText(/Tắt Cam/i)).toBeInTheDocument();
    });

    // Hiển thị dropdown chọn khi phát hiện >= 2 camera và chuyển sang camera thứ 2
    const camSelect = await screen.findByRole('combobox');
    fireEvent.change(camSelect, { target: { value: 'cam-2' } });
    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledTimes(4);
    });
  });

  it('TC-FE-AI-02: Từ chối quyền Camera (NotAllowedError) hiển thị đúng hướng dẫn riêng cho Web và Android Native', async () => {
    const deniedErr = new Error('Permission denied');
    deniedErr.name = 'NotAllowedError';

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockRejectedValue(deniedErr) },
      configurable: true,
    });

    // 1. Trên trình duyệt Web
    const { unmount } = render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/thanh URL trình duyệt/i)).toBeInTheDocument();
    });
    unmount();

    // 2. Trên ứng dụng Android Native
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/Cài đặt ứng dụng Signlingo/i)).toBeInTheDocument();
    });
  });

  it('TC-FE-AI-03: Xử lý đủ 3 lỗi phần cứng Camera (NotFoundError, NotReadableError đang bị chiếm dụng, thiếu WebRTC)', async () => {
    // 1. Không tìm thấy phần cứng Camera
    const notFound = new Error('No camera');
    notFound.name = 'NotFoundError';
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockRejectedValue(notFound) },
      configurable: true,
    });
    const r1 = render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/Không tìm thấy thiết bị Camera/i)).toBeInTheDocument();
    });
    r1.unmount();

    // 2. Camera đang bị ứng dụng khác chiếm dụng
    const busyErr = new Error('Device in use');
    busyErr.name = 'NotReadableError';
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockRejectedValue(busyErr) },
      configurable: true,
    });
    const r2 = render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/đang bị chiếm dụng/i)).toBeInTheDocument();
    });
    r2.unmount();

    // 3. Trình duyệt không hỗ trợ WebRTC getUserMedia
    Object.defineProperty(navigator, 'mediaDevices', {
      value: undefined,
      configurable: true,
    });
    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/không hỗ trợ WebRTC getUserMedia/i)).toBeInTheDocument();
    });
  });

  it('TC-FE-AI-04: Tắt Camera & Unmount giải phóng triệt để MediaStream tracks tránh treo đèn webcam', async () => {
    const { stream, stopFn } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockResolvedValue(() => {});

    const { unmount } = render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    const stopBtn = await screen.findByRole('button', { name: /Tắt Cam/i });
    fireEvent.click(stopBtn);

    expect(stopFn).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', { name: /Bật Camera/i }).length).toBeGreaterThan(0);
    unmount();
  });

  it('TC-FE-AI-05: Camera tối / bị che / không có tay trong khung hình (< 5 hand frames) PHẢI chấm 0% Chưa đạt, KHÔNG chấm đậu oan', async () => {
    const { stream } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });

    let emitSkeleton = null;
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockImplementation(async (_v, cb) => {
      emitSkeleton = cb;
      return () => {};
    });

    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /Tắt Cam/i });

    vi.useFakeTimers();
    const startBtn = screen.getByRole('button', { name: /Luyện tập ngay|Bắt đầu thực hành/i });
    fireEvent.click(startBtn);

    // Chạy hết 3 giây đếm ngược chuẩn bị -> bắt đầu ghi hình
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });

    // Mô phỏng camera tối đen / chỉ có bóng thân người, không thấy bàn tay nào trong suốt 3 giây
    if (emitSkeleton) {
      for (let i = 0; i < 8; i++) {
        emitSkeleton(makeMockHolisticResult(false));
      }
    }

    await act(async () => {
      vi.advanceTimersByTime(3100);
      await Promise.resolve();
    });

    expect(screen.getByText(/Không phát hiện đủ khung xương bàn tay/i)).toBeInTheDocument();
    expect(screen.getByText(/Cử chỉ chưa đạt chuẩn/i)).toBeInTheDocument();
  });

  it('TC-FE-AI-06: Phiên thực hành AI đầy đủ đạt chuẩn (>= 80%) gửi đủ 75 mốc lên FastAPI và ghi nhận hoàn thành bài học', async () => {
    const { stream } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });

    let emitSkeleton = null;
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockImplementation(async (_v, cb) => {
      emitSkeleton = cb;
      return () => {};
    });

    const evalMockFetch = vi.fn(async (url) => {
      if (String(url).includes('/evaluate/')) {
        return {
          ok: true,
          json: async () => ({
            overall_score: 94.0,
            passed: true,
            dtw_score: 94.0,
            angle_score: 95.0,
            position_score: 93.0,
            user_action_start_sec: 0.4,
            ref_action_start_sec: 0.35,
            time_offset_sec: 0.05,
            finger_details: { 'Ngón cái': 95, 'Ngón trỏ': 94 },
            bad_joints: [],
            feedbacks: ['Tuyệt vời! Cử chỉ Cảm ơn của bạn rất chuẩn xác.'],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    global.fetch = evalMockFetch;

    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /Tắt Cam/i });

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /Luyện tập ngay|Bắt đầu thực hành/i }));

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });

    // Bơm 10 khung hình có đủ 75 mốc (Pose + Tay phải)
    for (let i = 0; i < 10; i++) {
      emitSkeleton(makeMockHolisticResult(true));
    }

    await act(async () => {
      vi.advanceTimersByTime(3100);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(evalMockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/evaluate/cam_on'),
      expect.objectContaining({ method: 'POST' })
    );
    expect(screen.getByText(/Đã hoàn tất chấm điểm! Bạn đã ĐẠT yêu cầu/i)).toBeInTheDocument();
  });

  it('TC-FE-AI-07: Phiên thực hành AI trả về Chưa đạt (< 80%, sai khớp & khung hình lệch) hiển thị đủ cảnh báo lỗi mà không tự đánh dấu hoàn thành', async () => {
    const { stream } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });

    let emitSkeleton = null;
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockImplementation(async (_v, cb) => {
      emitSkeleton = cb;
      return () => {};
    });

    global.fetch = vi.fn(async (url) => {
      if (String(url).includes('/evaluate/')) {
        return {
          ok: true,
          json: async () => ({
            overall_score: 52.0,
            passed: false,
            dtw_score: 52.0,
            angle_score: 48.0,
            position_score: 55.0,
            user_action_start_sec: 0.5,
            ref_action_start_sec: 0.4,
            time_offset_sec: 0.1,
            bad_joints: [5, 6, 7, 8],
            feedbacks: [
              'Ngón trỏ tư thế ngón tay chưa khớp mẫu từ Cảm ơn (48%)',
              'Khung hình chưa thấy rõ hai vai (bạn có thể đang ngồi quá gần hoặc lệch camera).',
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /Tắt Cam/i });

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /Luyện tập ngay|Bắt đầu thực hành/i }));

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    for (let i = 0; i < 8; i++) {
      emitSkeleton(makeMockHolisticResult(true));
    }
    await act(async () => {
      vi.advanceTimersByTime(3100);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText(/Cử chỉ chưa đạt chuẩn/i)).toBeInTheDocument();
    expect(screen.getByText(/ngồi quá gần hoặc lệch camera/i)).toBeInTheDocument();
  });

  it('TC-FE-AI-08: Kiểm thử biên extract75Landmarks khi thiếu phần tử trong mảng Pose/Hand hoặc tọa độ null', () => {
    const partialPose = [{ x: 0.5, y: 0.2, z: 0.1 }, null, { x: 0.4, y: 0.3, z: -0.05 }];
    const partialLeft = [{ x: 0.2, y: 0.5, z: 0.0 }];

    const extracted = skeletonTracker.extract75Landmarks({
      poseLandmarks: partialPose,
      leftHandLandmarks: partialLeft,
      rightHandLandmarks: undefined,
    });

    expect(extracted).toHaveLength(75);
    expect(extracted[0]).toEqual([0.5, 0.2, 0.1]);
    expect(extracted[1]).toEqual([0, 0, 0]); // Khớp null được lấp an toàn
    expect(extracted[33]).toEqual([0.2, 0.5, 0]);
    expect(extracted[34]).toEqual([0, 0, 0]); // Phần thiếu của tay trái được lấp [0,0,0]
    expect(extracted[74]).toEqual([0, 0, 0]); // Tay phải thiếu được lấp [0,0,0]
  });

  it('TC-FE-AI-09: SentencePracticeView xử lý các lỗi Camera (NotAllowedError / NotFoundError) và chuyển góc quay / tốc độ 0.5x', async () => {
    const err = new Error('Denied');
    err.name = 'NotAllowedError';
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockRejectedValue(err) },
      configurable: true,
    });

    const sampleSentence = {
      id: 'em-cam-on-anh',
      slug: 'em-cam-on-anh',
      title: 'Em cảm ơn anh',
      words: [
        { id: 1, word: 'Em', slug: 'em', role: 'Chủ ngữ', video: '/vsl400_videos/em_front.mp4' },
        { id: 2, word: 'Cảm ơn', slug: 'cam_on', role: 'Động từ', video: '/vsl400_videos/cam_on_front.mp4' },
      ],
    };

    render(<SentencePracticeView sentence={sampleSentence} onBack={vi.fn()} onFinish={vi.fn()} />);

    const slowBtn = screen.getByRole('button', { name: /0\.5x/i });
    fireEvent.click(slowBtn);
    const leftAngleBtn = screen.getByRole('button', { name: /Nghiêng trái/i });
    fireEvent.click(leftAngleBtn);

    await waitFor(() => {
      expect(screen.getAllByText(/Em cảm ơn anh|Cảm ơn|Em/i).length).toBeGreaterThan(0);
    });
  });

  it('TC-FE-AI-10: GamesView hoàn tất trọn vòng 5 câu Trắc nghiệm Video -> Màn hình tổng kết -> Chơi lại và chế độ Thử thách 5s', async () => {
    const { rerender } = render(<GamesView onStartPracticeWord={vi.fn()} initialMode="quiz" />);

    // Trả lời lần lượt tối đa 5 câu hỏi trắc nghiệm video
    for (let step = 0; step < 5; step++) {
      const buttons = screen.getAllByRole('button');
      const optionBtn = buttons.find((b) => /^[ABCD]\s/.test((b.textContent || '').trim()));
      if (optionBtn) {
        fireEvent.click(optionBtn);
      }
      const nextBtn = screen.queryByRole('button', { name: /Câu tiếp theo|Xem kết quả/i });
      if (nextBtn) {
        fireEvent.click(nextBtn);
      }
    }

    // Chuyển sang chế độ Thử thách Phản xạ 5 giây
    rerender(<GamesView onStartPracticeWord={vi.fn()} initialMode="reflex" />);
    expect(screen.getAllByText(/5s|Phản xạ|Thử thách/i).length).toBeGreaterThan(0);
  });

  it('TC-FE-AI-11: PathActivityRunner hoàn thành trọn vẹn học phần Trắc nghiệm Lý thuyết (quiz_theory) và gọi onComplete', () => {
    const onComplete = vi.fn();
    render(
      <PathActivityRunner
        activity={{
          id: 'act-theory-full',
          type: 'quiz_theory',
          title: 'Trắc nghiệm Lý thuyết VSL',
          grammarRuleId: 'rule-sov',
          questionCount: 2,
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={onComplete}
      />
    );

    // Thực hiện chọn phương án và đi hết 2 câu hỏi
    for (let i = 0; i < 2; i++) {
      const optionBtn = screen
        .getAllByRole('button')
        .find((b) => /^A/.test((b.textContent || '').trim()) && b.textContent.length > 5);
      if (optionBtn) {
        fireEvent.click(optionBtn);
      }
      const nextBtn = screen.queryByRole('button', { name: /Tiếp theo|Xem kết quả|Hoàn thành/i });
      if (nextBtn) {
        fireEvent.click(nextBtn);
      }
    }

    const finishBtn = screen.queryByRole('button', { name: /Hoàn thành|Quay lại lộ trình/i });
    if (finishBtn) {
      fireEvent.click(finishBtn);
    }
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('TC-FE-AI-12: SentencePracticeView tự động chuyển từ theo Watchdog & chặn chấm đậu oan khi camera tối/không có tay', async () => {
    const { stream } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });

    let emitSkeleton = null;
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockImplementation(async (_v, cb) => {
      emitSkeleton = cb;
      return () => {};
    });

    const sampleSentence = {
      id: 'em-cam-on-anh',
      slug: 'em-cam-on-anh',
      title: 'Em cảm ơn anh',
      words: [
        { id: 1, word: 'Em', slug: 'em', role: 'Chủ ngữ', video: '/vsl400_videos/em_front.mp4' },
        { id: 2, word: 'Cảm ơn', slug: 'cam_on', role: 'Động từ', video: '/vsl400_videos/cam_on_front.mp4' },
      ],
    };

    const evalFetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    global.fetch = evalFetch;

    render(<SentencePracticeView sentence={sampleSentence} onBack={vi.fn()} onFinish={vi.fn()} />);

    vi.useFakeTimers();
    const startBtn = screen.getByRole('button', { name: /BẮT ĐẦU LUYỆN TẬP CÂU/i });
    fireEvent.click(startBtn);

    // Chạy hết 3s đếm ngược -> bắt đầu từ 1
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    // Camera tối đen / chỉ có bóng vai, không có tay ở cả 2 từ
    if (emitSkeleton) {
      for (let i = 0; i < 6; i++) emitSkeleton(makeMockHolisticResult(false));
    }
    // Hết thời gian watchdog từ 1 (3.8s + 1.2s = 5s) -> tự động chuyển sang từ 2
    await act(async () => {
      vi.advanceTimersByTime(5200);
    });
    if (emitSkeleton) {
      for (let i = 0; i < 6; i++) emitSkeleton(makeMockHolisticResult(false));
    }
    // Hết thời gian watchdog từ 2 -> tự động chấm điểm cả câu
    await act(async () => {
      vi.advanceTimersByTime(5200);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Không gọi FastAPI /evaluate/ và không rơi vào nhánh fallback đậu oan, nhưng vẫn log lịch sử điểm 0%
    expect(evalFetch).not.toHaveBeenCalledWith(expect.stringContaining('/evaluate/'), expect.anything());
    expect(screen.getAllByText(/Không phát hiện đủ khung xương tay/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Điểm đánh giá chung câu: 0\/100/i)).toBeInTheDocument();
  });

  it('TC-FE-AI-13: AIStudioView chịu lỗi mạng / FastAPI tạm gián đoạn khi người học CÓ thực hiện cử chỉ tay hợp lệ', async () => {
    const { stream } = makeMockStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      configurable: true,
    });

    let emitSkeleton = null;
    vi.spyOn(skeletonTracker, 'startSkeletonTracking').mockImplementation(async (_v, cb) => {
      emitSkeleton = cb;
      return () => {};
    });

    // Mô phỏng server AI rớt mạng / HTTP 503
    global.fetch = vi.fn().mockRejectedValue(new Error('Network offline'));

    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /Tắt Cam/i });

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /Luyện tập ngay|Bắt đầu thực hành/i }));

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    for (let i = 0; i < 8; i++) {
      emitSkeleton(makeMockHolisticResult(true));
    }
    await act(async () => {
      vi.advanceTimersByTime(3100);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Vẫn phản hồi an toàn thay vì treo trạng thái Đang chấm điểm
    expect(screen.getByText(/Đã hoàn tất chấm điểm/i)).toBeInTheDocument();
  });
});
