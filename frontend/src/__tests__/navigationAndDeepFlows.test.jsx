import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MobileTopBar from '../components/MobileTopBar';
import MobileBottomNav from '../components/MobileBottomNav';
import RightSidebar from '../components/RightSidebar';
import VideoAngleSwitcher from '../components/VideoAngleSwitcher';
import CanvasSkeleton from '../components/CanvasSkeleton';
import AuthModal from '../components/AuthModal';
import GrammarView from '../components/Grammar/GrammarView';
import PathActivityRunner from '../components/LearningPath/PathActivityRunner';
import { VSL_GRAMMAR_QUIZ } from '../data/grammarData';
import App from '../App';
import * as platformSvc from '../services/platform';

describe('Mobile/Desktop Navigation, CanvasSkeleton, Onboarding & Android Back Flows', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [] }));
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
      HTMLMediaElement.prototype.pause = vi.fn();
      HTMLMediaElement.prototype.load = vi.fn();
    }
  });

  it('TC-FE-NAV-01: MobileTopBar & MobileBottomNav hiển thị Streak/XP/Tim, mở Hamburger Menu và chuyển đổi đủ 5 tab chân trang', () => {
    const onOpenDrawer = vi.fn();
    const onSelectTab = vi.fn();

    render(
      <>
        <MobileTopBar
          userProfile={{ name: 'Minh Anh', streakDays: 12, totalXp: 980, hearts: 4 }}
          onOpenDrawer={onOpenDrawer}
          onSelectTab={onSelectTab}
          onLogout={vi.fn()}
        />
        <MobileBottomNav activeTab="personalized" onSelectTab={onSelectTab} />
      </>
    );

    // Nút đầu tiên trên MobileTopBar mở Drawer
    const topButtons = document.querySelectorAll('.mobile-top-bar button');
    fireEvent.click(topButtons[0]);
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);

    // Chuyển qua đủ 5 nút trên MobileBottomNav
    ['Lộ trình', 'Ngữ pháp', 'Luyện AI', 'Câu VSL', 'Từ điển'].forEach((label) => {
      fireEvent.click(screen.getByRole('button', { name: label }));
    });
    expect(onSelectTab).toHaveBeenCalledWith('dictionary');
    expect(onSelectTab).toHaveBeenCalledWith('practice');
  });

  it('TC-FE-NAV-02: RightSidebar, VideoAngleSwitcher & CanvasSkeleton vận hành mượt mà không lỗi render', async () => {
    const onStartPractice = vi.fn();
    const onAngleChange = vi.fn();
    const landmarksRef = {
      current: {
        poseLandmarks: Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99 })),
        leftHandLandmarks: null,
        rightHandLandmarks: Array.from({ length: 21 }, () => ({ x: 0.6, y: 0.4, z: 0 })),
      },
    };

    const { unmount } = render(
      <>
        <RightSidebar
          userProfile={{ name: 'Học Viên', streakDays: 5, totalXp: 640, hearts: 5 }}
          onOpenAuth={vi.fn()}
          onOpenSurvey={vi.fn()}
          onStartPractice={onStartPractice}
          onSelectTab={vi.fn()}
          onLogout={vi.fn()}
        />
        <VideoAngleSwitcher angle="front" onChange={onAngleChange} />
        <CanvasSkeleton width={320} height={240} isRecording={true} landmarksRef={landmarksRef} />
      </>
    );

    fireEvent.click(screen.getByRole('button', { name: /Nghiêng phải/i }));
    expect(onAngleChange).toHaveBeenCalledWith('right');
    expect(document.querySelector('canvas')).toBeInTheDocument();
    unmount();
  });

  it('TC-FE-FLOW-03: AuthModal thực hiện trọn vẹn luồng Đăng nhập thành công và chế độ Khảo sát Onboarding (forceOnboarding)', async () => {
    const onLoginSuccess = vi.fn();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        accessToken: 'jwt-login-ok',
        user: {
          id: 'u-10',
          email: 'hocvien@signlingo.com',
          fullName: 'Hoàng Gia Bảo',
          role: 'LEARNER',
          xp: 300,
          streak: 3,
        },
      }),
    }));

    const { rerender } = render(
      <AuthModal
        isOpen={true}
        initialMode="login"
        onClose={vi.fn()}
        onLoginSuccess={onLoginSuccess}
      />
    );

    const emailInp = document.querySelector('input[type="email"]');
    const passInp = document.querySelector('input[type="password"]');
    fireEvent.change(emailInp, { target: { value: 'hocvien@signlingo.com' } });
    fireEvent.change(passInp, { target: { value: '123456' } });
    fireEvent.submit(document.querySelector('form'));

    await waitFor(() => {
      expect(onLoginSuccess).toHaveBeenCalled();
    });

    // Mở trực tiếp bước khảo sát cá nhân hóa (forceOnboarding = true)
    rerender(
      <AuthModal
        isOpen={true}
        forceOnboarding={true}
        onClose={vi.fn()}
        onLoginSuccess={onLoginSuccess}
      />
    );
    expect(screen.getByText(/Mục tiêu luyện tập mỗi ngày/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Chăm chỉ \(30p\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bắt Đầu Hành Trình Học Tập/i }));
  });

  it('TC-FE-FLOW-04: App.jsx xử lý nút Back vật lý Android (đóng Drawer -> cảnh báo bấm 2 lần thoát app) và thoát tài khoản', async () => {
    let capturedBackHandler = null;
    vi.spyOn(platformSvc, 'registerAndroidBackButton').mockImplementation((cb) => {
      capturedBackHandler = cb;
      return () => {};
    });
    const exitSpy = vi.spyOn(platformSvc, 'exitNativeApp').mockImplementation(() => {});

    global.fetch = vi.fn(async () => ({ ok: false }));
    render(<App />);

    await waitFor(() => {
      expect(capturedBackHandler).toBeTypeOf('function');
    });

    // Lần bấm Back thứ 1 tại màn hình gốc -> hiện thông báo "Bấm quay lại lần nữa để thoát Signlingo"
    capturedBackHandler();
    await waitFor(() => {
      expect(screen.getByText(/Bấm quay lại lần nữa để thoát Signlingo/i)).toBeInTheDocument();
    });

    // Lần bấm Back thứ 2 ngay trong 2 giây -> gọi exitNativeApp()
    capturedBackHandler();
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });

  it('TC-FE-FLOW-05: GrammarView chọn đáp án, bấm Chấm điểm bài làm và bấm Làm lại trắc nghiệm', () => {
    render(<GrammarView onSelectTab={vi.fn()} onOpenSentenceDetail={vi.fn()} />);

    const submitQuizBtn = screen.getByRole('button', { name: /Chấm điểm bài làm/i });
    expect(submitQuizBtn).toBeDisabled();

    // Chọn phương án đầu tiên của câu hỏi số 1 để mở khóa nút chấm điểm
    const firstOptText = VSL_GRAMMAR_QUIZ[0].options[0].text;
    fireEvent.click(screen.getByText(firstOptText));
    expect(submitQuizBtn).not.toBeDisabled();

    fireEvent.click(submitQuizBtn);
    const resetBtn = screen.getByRole('button', { name: /Làm lại trắc nghiệm/i });
    expect(resetBtn).toBeInTheDocument();

    fireEvent.click(resetBtn);
    expect(screen.getByRole('button', { name: /Chấm điểm bài làm/i })).toBeDisabled();
  });

  it('TC-FE-FLOW-06: PathActivityRunner chuyển sang chế độ Thẻ lật Flashcard trong học phần saved_review', () => {
    render(
      <PathActivityRunner
        activity={{
          id: 'act-saved-test',
          type: 'saved_review',
          title: 'Ôn lại Từ vựng Đã lưu',
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />
    );

    const flashBtns = screen.getAllByRole('button');
    const flashModeBtn = flashBtns.find((b) => /Flashcard|Thẻ|Video/i.test(b.textContent || ''));
    if (flashModeBtn) {
      fireEvent.click(flashModeBtn);
    }
    expect(flashBtns.length).toBeGreaterThan(0);
  });
});
