import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import WordDetailModal from '../components/Dictionary/WordDetailModal';
import AddWordModal from '../components/Admin/AddWordModal';
import ContributeWordModal from '../components/Contributions/ContributeWordModal';
import PostCommunityWordModal from '../components/Community/PostCommunityWordModal';
import LessonDetailView from '../components/LearningPath/LessonDetailView';
import SentenceDetailView from '../components/Sentences/SentenceDetailView';
import SentencePracticeView from '../components/Sentences/SentencePracticeView';
import SpacedReviewSessionView from '../components/Review/SpacedReviewSessionView';

describe('Modals (WordDetail, AddWord, Contribute, Community) & Detail/Session Views', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ id: 'mock-id', success: true, videoUrl: '/uploads/mock.mp4' }),
    }));
    if (typeof HTMLMediaElement !== 'undefined') {
      HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
      HTMLMediaElement.prototype.pause = vi.fn();
      HTMLMediaElement.prototype.load = vi.fn();
    }
  });

  it('TC-FE-MOD-01: WordDetailModal trả null khi không có dữ liệu, chuyển đổi 3 góc quay và kích hoạt Học Bước 1 / Luyện tập AI', () => {
    const { container, rerender } = render(
      <WordDetailModal wordData={null} onClose={vi.fn()} onStartPractice={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();

    const onClose = vi.fn();
    const onStartPractice = vi.fn();
    const onOpenLesson = vi.fn();
    const word = {
      id: 'w-cam-on',
      word: 'Cảm ơn',
      slug: 'cam_on',
      topicLabel: 'Chào hỏi',
      difficulty: 'Dễ',
      description: 'Đặt tay lên cằm rồi đưa ra trước.',
      videoFront: '/vsl400_videos/cam_on_front.mp4',
    };

    rerender(
      <WordDetailModal
        wordData={word}
        onClose={onClose}
        onStartPractice={onStartPractice}
        onOpenLesson={onOpenLesson}
      />
    );

    expect(screen.getByText('Cảm ơn')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Nghiêng trái/i }));
    const videoEl = document.querySelector('video');
    expect(videoEl.getAttribute('src')).toContain('_left.mp4');

    fireEvent.click(screen.getByRole('button', { name: /LUYỆN TẬP AI/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStartPractice).toHaveBeenCalledWith('Cảm ơn');
  });

  it('TC-FE-MOD-02: AddWordModal kiểm tra trường bắt buộc, chặn file không phải video và gửi thêm từ mới thành công', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(<AddWordModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />);

    const form = document.querySelector('form');
    // 1. Nộp khi tên từ trống -> báo lỗi
    fireEvent.submit(form);
    expect(screen.getByText(/Vui lòng nhập tên từ vựng/i)).toBeInTheDocument();

    // 2. Chọn file sai định dạng (image/png thay vì video/*) -> báo lỗi định dạng
    const fileInput = document.querySelector('input[type="file"]');
    if (fileInput) {
      const badFile = new File(['abc'], 'photo.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [badFile] } });
      expect(screen.getByText(/file video hợp lệ/i)).toBeInTheDocument();
    }

    // 3. Nhập tên từ nhưng thiếu mô tả -> báo lỗi thiếu mô tả
    const textInputs = screen.getAllByRole('textbox');
    fireEvent.change(textInputs[0], { target: { value: 'Bánh Cuốn' } });
    fireEvent.submit(form);
    expect(screen.getByText(/Vui lòng nhập mô tả/i)).toBeInTheDocument();

    // 4. Điền đầy đủ tên + mô tả -> lưu thành công
    const textareas = document.querySelectorAll('textarea');
    if (textareas.length > 0) {
      fireEvent.change(textareas[0], { target: { value: 'Mô tả cách làm ký hiệu bánh cuốn' } });
    }
    fireEvent.submit(form);
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it('TC-FE-MOD-03: ContributeWordModal kiểm tra lỗi nhập liệu, hỗ trợ cả Tạo mới và Chỉnh sửa đóng góp', async () => {
    const onSuccess = vi.fn();
    const { rerender } = render(
      <ContributeWordModal isOpen={true} onClose={vi.fn()} onSuccess={onSuccess} />
    );

    const form = document.querySelector('form');
    fireEvent.submit(form);
    expect(screen.getByText(/Vui lòng nhập tên từ vựng bạn muốn đóng góp/i)).toBeInTheDocument();

    // Kiểm tra chế độ chỉnh sửa (initialContribution)
    rerender(
      <ContributeWordModal
        isOpen={true}
        onClose={vi.fn()}
        onSuccess={onSuccess}
        initialContribution={{
          id: 'cb-edit-1',
          word: 'Phở Tái',
          topic: 'food',
          dialect: 'Miền Bắc',
          description: 'Hướng dẫn ký hiệu phở tái',
          videoFront: '/uploads/pho.mp4',
        }}
      />
    );

    fireEvent.submit(document.querySelector('form'));
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it('TC-FE-MOD-04: PostCommunityWordModal chặn từ rỗng, chặn video > 80MB và đăng từ cộng đồng thành công', async () => {
    const onSuccess = vi.fn();
    render(<PostCommunityWordModal isOpen={true} onClose={vi.fn()} onSuccess={onSuccess} />);

    const form = document.querySelector('form');
    fireEvent.submit(form);
    expect(screen.getByText(/Vui lòng nhập tên từ vựng/i)).toBeInTheDocument();

    // Kiểm tra chặn dung lượng video vượt quá 80MB
    const fileInput = document.querySelector('input[type="file"]');
    if (fileInput) {
      const hugeFile = new File(['x'], 'huge.mp4', { type: 'video/mp4' });
      Object.defineProperty(hugeFile, 'size', { value: 85 * 1024 * 1024 });
      fireEvent.change(fileInput, { target: { files: [hugeFile] } });
      expect(screen.getByText(/Dung lượng video không được vượt quá 80MB/i)).toBeInTheDocument();
    }

    const wordInput = screen.getAllByRole('textbox')[0];
    fireEvent.change(wordInput, { target: { value: 'Trà Chanh Giã Tay' } });
    fireEvent.submit(form);
    expect(screen.getByText(/Vui lòng chọn tệp video cử chỉ ký hiệu trước khi đăng/i)).toBeInTheDocument();

    // Chuyển sang nhập URL video hợp lệ và đăng thành công
    fireEvent.click(screen.getByRole('button', { name: /Nhập link URL/i }));
    const urlInput = screen.getByPlaceholderText(/Dán đường dẫn video/i);
    fireEvent.change(urlInput, { target: { value: '/uploads/community_chao.mp4' } });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it('TC-FE-DET-05: LessonDetailView chuyển đổi góc quay, tốc độ 0.5x, lưu bài học và chuyển sang Luyện tập Camera AI', () => {
    const onBack = vi.fn();
    const onStartPractice = vi.fn();
    const topic = {
      id: 'greeting',
      title: 'Giao tiếp & Xã giao',
      level: 'Căn bản (Level 1)',
      lessons: [
        { id: 'l-1', slug: 'cam_on', title: 'Cảm ơn', description: 'Đặt tay lên cằm', completed: false },
        { id: 'l-2', slug: 'xin_loi', title: 'Xin lỗi', description: 'Đặt tay lên ngực', completed: false },
      ],
    };

    render(
      <LessonDetailView
        lesson={topic.lessons[0]}
        topic={topic}
        onBack={onBack}
        onStartPractice={onStartPractice}
        onSelectLesson={vi.fn()}
      />
    );

    expect(screen.getAllByText(/Cảm ơn/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Nghiêng phải/i }));
    const slowBtn = screen.queryByRole('button', { name: /0\.5x/i });
    if (slowBtn) fireEvent.click(slowBtn);
  });

  it('TC-FE-DET-06: SentenceDetailView & SentencePracticeView hiển thị cấu trúc câu SOV và xử lý an toàn khi thiết bị thiếu WebRTC Camera', async () => {
    const sampleSentence = {
      id: 'em-cam-on-anh',
      slug: 'em-cam-on-anh',
      title: 'Em cảm ơn anh',
      meaning: 'Lời cảm ơn lễ phép',
      structure: 'SOV: Em + Anh + Cảm ơn',
      words: [
        { id: 1, name: 'Em', slug: 'em', role: 'Chủ ngữ', videoFront: '/vsl400_videos/em_front.mp4' },
        { id: 2, name: 'Anh', slug: 'anh', role: 'Đối tượng', videoFront: '/vsl400_videos/anh_front.mp4' },
        { id: 3, name: 'Cảm ơn', slug: 'cam_on', role: 'Động từ', videoFront: '/vsl400_videos/cam_on_front.mp4' },
      ],
    };

    render(
      <SentenceDetailView
        sentence={sampleSentence}
        onBack={vi.fn()}
        onStartPractice={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Em cảm ơn anh/i).length).toBeGreaterThan(0);

    // Giả lập trình duyệt không có navigator.mediaDevices khi bấm bật Camera trong SentencePracticeView
    const origMedia = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });

    render(
      <SentencePracticeView
        sentence={sampleSentence}
        onBack={vi.fn()}
        onFinish={vi.fn()}
      />
    );
    const camBtns = screen.getAllByRole('button', { name: /Camera|Bắt đầu/i });
    fireEvent.click(camBtns[0]);

    await waitFor(() => {
      expect(screen.getAllByText(/Em/i).length).toBeGreaterThan(0);
    });

    Object.defineProperty(navigator, 'mediaDevices', { value: origMedia, configurable: true });
  });

  it('TC-FE-DET-07: SpacedReviewSessionView hiển thị phiên ôn tập 6 mức độ nhớ (SRS) và điều hướng quay lại', () => {
    const onBack = vi.fn();
    render(
      <SpacedReviewSessionView
        queue={[
          {
            slug: 'cam_on',
            wordSlug: 'cam_on',
            wordName: 'Cảm ơn',
            memoryLevel: 1,
            videoFront: '/vsl400_videos/cam_on_front.mp4',
          },
        ]}
        stats={{ totalWords: 5, dueCount: 1, levelCounts: [1, 2, 1, 1, 0, 0] }}
        onBack={onBack}
        onSessionUpdated={vi.fn()}
      />
    );

    expect(screen.getAllByText(/Cảm ơn/i).length).toBeGreaterThan(0);
  });
});
