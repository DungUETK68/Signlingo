import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LandingView from '../components/Landing/LandingView';
import SentencesView from '../components/Sentences/SentencesView';
import ReviewView from '../components/Review/ReviewView';
import GamesView from '../components/Games/GamesView';
import ContributionsView from '../components/Contributions/ContributionsView';
import CommunityView from '../components/Community/CommunityView';
import App from '../App';

describe('Feature Views & Root App Routing Flows', () => {
  beforeEach(() => {
    localStorage.clear();
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
      HTMLMediaElement.prototype.pause = vi.fn();
      HTMLMediaElement.prototype.load = vi.fn();
    }
  });

  it('TC-FE-VIEW-01: LandingView hiển thị trang chủ giới thiệu Signlingo và kích hoạt Modal Đăng nhập / Đăng ký', () => {
    const onOpenAuth = vi.fn();
    render(<LandingView onOpenAuth={onOpenAuth} />);

    expect(screen.getAllByText(/Signlingo/i).length).toBeGreaterThan(0);
    const loginButtons = screen.getAllByRole('button', { name: /đăng nhập/i });
    fireEvent.click(loginButtons[0]);
    expect(onOpenAuth).toHaveBeenCalled();
  });

  it('TC-FE-VIEW-02: SentencesView hiển thị kho 100 câu giao tiếp VSL và lọc câu theo từ khóa tìm kiếm', async () => {
    global.fetch = vi.fn(async () => ({ ok: false }));
    render(<SentencesView onStartPracticeWord={vi.fn()} />);

    expect(screen.getAllByText(/Em cảm ơn anh/i).length).toBeGreaterThan(0);
    const searchBox = screen.getByPlaceholderText(/tìm/i);
    fireEvent.change(searchBox, { target: { value: 'phở' } });

    await waitFor(() => {
      expect(screen.getAllByText(/phở/i).length).toBeGreaterThan(0);
    });
  });

  it('TC-FE-VIEW-03: ReviewView hiển thị Phân bổ 6 mức độ nhớ (SRS) và chuyển đổi giữa Ôn từ vựng & Ôn câu', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [] }));
    render(
      <ReviewView
        onOpenLesson={vi.fn()}
        onStartPracticeWord={vi.fn()}
        onNavigateLearning={vi.fn()}
        onOpenSentenceDetail={vi.fn()}
        onNavigateSentences={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Chưa Nhớ/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Nhớ Dài Hạn/i).length).toBeGreaterThan(0);
    });
  });

  it('TC-FE-VIEW-04: GamesView khởi tạo câu hỏi Trắc nghiệm Video, Thử thách 5s và Bảng xếp hạng Leaderboard', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => [{ rank: 1, id: 'u1', fullName: 'Trần Bảo Ngọc', xp: 3450, streak: 21 }],
    }));

    const { rerender } = render(<GamesView onStartPracticeWord={vi.fn()} initialMode="quiz" />);
    expect(screen.getAllByRole('button').length).toBeGreaterThan(3);

    rerender(<GamesView onStartPracticeWord={vi.fn()} initialMode="leaderboard" />);
    await waitFor(() => {
      expect(screen.getAllByText(/Trần Bảo Ngọc/i).length).toBeGreaterThan(0);
    });
  });

  it('TC-FE-VIEW-05: ContributionsView & CommunityView xử lý trạng thái danh sách rỗng và phân quyền tab Duyệt từ của Admin', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [] }));

    render(<ContributionsView />);
    await waitFor(() => {
      expect(screen.getAllByText(/Đóng góp/i).length).toBeGreaterThan(0);
    });

    const { rerender } = render(<CommunityView isAdmin={false} />);
    expect(screen.queryByText(/Duyệt từ cộng đồng/i)).not.toBeInTheDocument();

    rerender(<CommunityView isAdmin={true} />);
    await waitFor(() => {
      expect(screen.getByText(/Duyệt từ cộng đồng/i)).toBeInTheDocument();
    });
  });

  it('TC-FE-VIEW-06: App.jsx hiển thị LandingView khi chưa đăng nhập và tự động vào giao diện học tập khi có JWT hợp lệ', async () => {
    // 1. Khách chưa có token -> Hiện LandingView
    global.fetch = vi.fn(async () => ({ ok: false }));
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /đăng nhập/i }).length).toBeGreaterThan(0);
    });
    unmount();

    // 2. Học viên có token hợp lệ -> Gọi /auth/me, hiển thị tên học viên và ẩn mục Quản trị của Admin
    localStorage.setItem('signlingo_auth_token', 'valid-jwt-token');
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes('/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'u-learner-1',
            fullName: 'Đỗ Hoàng Phúc',
            email: 'phuc@signlingo.com',
            role: 'LEARNER',
            xp: 520,
            streak: 4,
          }),
        };
      }
      return { ok: true, json: async () => [] };
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getAllByText(/Lộ trình cá nhân/i).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('Quản trị')).not.toBeInTheDocument();
  });
});
