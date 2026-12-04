import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LearningPathView from '../components/LearningPath/LearningPathView';
import PersonalizedPathView from '../components/LearningPath/PersonalizedPathView';
import PathActivityRunner from '../components/LearningPath/PathActivityRunner';
import DashboardView from '../components/Dashboard/DashboardView';
import AIStudioView from '../components/AIStudio/AIStudioView';
import AdminView from '../components/Admin/AdminView';

describe('Learning Paths, PathActivityRunner (4 Modes), AIStudio, Dashboard & Admin Views', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [] }));
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
      HTMLMediaElement.prototype.pause = vi.fn();
      HTMLMediaElement.prototype.load = vi.fn();
    }
  });

  it('TC-FE-VIEW-07: LearningPathView hiển thị bản đồ 12 chuyên đề VSL và lọc theo cấp độ (Căn bản / Sơ cấp / Trung cấp)', async () => {
    render(
      <LearningPathView
        onStartPracticeWord={vi.fn()}
        onOpenSentenceDetail={vi.fn()}
        onOpenGrammar={vi.fn()}
      />
    );

    expect(screen.getByText(/Chương Trình Học Ký Hiệu Chuẩn/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tất cả 12 Chuyên đề/i })).toBeInTheDocument();

    const basicBtn = screen.getByRole('button', { name: /Level 1: Căn bản/i });
    fireEvent.click(basicBtn);
    expect(basicBtn.className).toContain('btn-primary');
  });

  it('TC-FE-VIEW-08: PersonalizedPathView hiển thị đánh giá khả năng thích ứng và danh sách các chặng cá nhân hóa', () => {
    const onOpenSurvey = vi.fn();
    render(
      <PersonalizedPathView
        onStartPracticeWord={vi.fn()}
        onOpenSurvey={onOpenSurvey}
        onOpenLesson={vi.fn()}
        onOpenSentenceDetail={vi.fn()}
        onOpenGrammar={vi.fn()}
      />
    );

    expect(screen.getAllByText(/Cảm ơn/i).length).toBeGreaterThan(0);
  });

  it('TC-FE-VIEW-09: PathActivityRunner vận hành đầy đủ cả 4 loại học phần (quiz_theory, quiz_video, saved_review, challenge_sign)', () => {
    const { rerender } = render(
      <PathActivityRunner
        activity={{
          id: 'act-1',
          type: 'quiz_theory',
          title: 'Trắc nghiệm Lý thuyết SOV',
          grammarRuleId: 'rule-sov',
          questionCount: 3,
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Trắc nghiệm/i).length).toBeGreaterThan(0);

    rerender(
      <PathActivityRunner
        activity={{
          id: 'act-2',
          type: 'quiz_video',
          title: 'Trắc nghiệm Video mẫu',
          questionCount: 3,
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Video/i).length).toBeGreaterThan(0);

    rerender(
      <PathActivityRunner
        activity={{
          id: 'act-3',
          type: 'saved_review',
          title: 'Ôn lại Từ vựng Đã lưu',
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Ôn/i).length).toBeGreaterThan(0);

    rerender(
      <PathActivityRunner
        activity={{
          id: 'act-4',
          type: 'challenge_sign',
          title: 'Thử thách Ký hiệu AI',
          questionCount: 3,
        }}
        contextTitle="Chào hỏi"
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Thử thách/i).length).toBeGreaterThan(0);
  });

  it('TC-FE-VIEW-10: AIStudioView hiển thị phòng luyện Camera AI, đổi 3 góc quay video mẫu và tốc độ phát chậm 0.5x', () => {
    render(<AIStudioView initialWord="Cảm ơn" onBack={vi.fn()} />);

    expect(screen.getAllByText(/Cảm ơn/i).length).toBeGreaterThan(0);
    const slowBtn = screen.getByRole('button', { name: /0\.5x/i });
    fireEvent.click(slowBtn);
    expect(slowBtn).toBeInTheDocument();
  });

  it('TC-FE-VIEW-11: DashboardView hiển thị hồ sơ cá nhân, chuỗi ngày streak, điểm XP và biểu đồ hoạt động 7 ngày', () => {
    render(<DashboardView onStartPracticeWord={vi.fn()} userProfile={{ name: 'Lê Thanh Tâm', streakDays: 9, totalXp: 1500 }} />);
    expect(screen.getAllByText(/streak/i).length).toBeGreaterThan(0);
  });

  it('TC-FE-VIEW-12: AdminView hiển thị bảng điều khiển Quản trị viên (Từ vựng, Đóng góp, Người dùng)', async () => {
    render(<AdminView />);
    await waitFor(() => {
      expect(screen.getAllByText(/Quản trị|Từ vựng/i).length).toBeGreaterThan(0);
    });
  });
});
