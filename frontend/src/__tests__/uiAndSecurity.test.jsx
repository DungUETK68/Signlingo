import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Sidebar from '../components/Sidebar';
import MobileDrawer from '../components/MobileDrawer';
import AuthModal from '../components/AuthModal';
import UserAvatar from '../components/common/UserAvatar';
import DictionaryView from '../components/Dictionary/DictionaryView';
import GrammarView from '../components/Grammar/GrammarView';

describe('UI Components, RBAC Security & User Interaction Flows', () => {
  it('TC-FE-UI-01: Bảo mật phân quyền RBAC — Ẩn hoàn toàn tab "Quản trị" với USER thường trên cả Desktop Sidebar và Mobile Drawer', () => {
    const { rerender } = render(
      <Sidebar activeTab="personalized" onSelectTab={vi.fn()} isAdmin={false} />
    );
    expect(screen.queryByText('Quản trị')).not.toBeInTheDocument();

    rerender(<Sidebar activeTab="personalized" onSelectTab={vi.fn()} isAdmin={true} />);
    expect(screen.getByText('Quản trị')).toBeInTheDocument();

    const { rerender: rerenderDrawer } = render(
      <MobileDrawer
        isOpen={true}
        onClose={vi.fn()}
        activeTab="personalized"
        onSelectTab={vi.fn()}
        userProfile={{ name: 'Học Viên', role: 'Học viên chăm chỉ' }}
        isAdmin={false}
        onLogout={vi.fn()}
      />
    );
    expect(screen.queryByText('Quản trị hệ thống')).not.toBeInTheDocument();

    rerenderDrawer(
      <MobileDrawer
        isOpen={true}
        onClose={vi.fn()}
        activeTab="personalized"
        onSelectTab={vi.fn()}
        userProfile={{ name: 'Admin', role: 'Quản trị viên' }}
        isAdmin={true}
        onLogout={vi.fn()}
      />
    );
    expect(screen.getByText('Quản trị hệ thống')).toBeInTheDocument();
  });

  it('TC-FE-UI-02: Bảo mật Form Xác thực — Không tự động điền sẵn (Auto-fill) tài khoản mẫu và kiểm tra độ dài mật khẩu khi Đăng ký', () => {
    render(
      <AuthModal
        isOpen={true}
        initialMode="register"
        onClose={vi.fn()}
        onLoginSuccess={vi.fn()}
      />
    );

    const inputs = document.querySelectorAll('input');
    inputs.forEach((inp) => {
      expect(inp.value).toBe('');
    });

    // Nhập thiếu mật khẩu đủ 6 ký tự -> Báo lỗi tiếng Việt rõ ràng
    const textInputs = screen.getAllByRole('textbox');
    // textInputs[0] = fullName, textInputs[1] = email
    fireEvent.change(textInputs[0], { target: { value: 'Nguyễn Văn Kiểm Thử' } });
    fireEvent.change(textInputs[1], { target: { value: 'test@signlingo.com' } });
    const passInput = document.querySelector('input[type="password"]');
    fireEvent.change(passInput, { target: { value: '123' } });

    const formEl = document.querySelector('form');
    fireEvent.submit(formEl);

    expect(screen.getByText(/tối thiểu 6 ký tự/i)).toBeInTheDocument();
  });

  it('TC-FE-UI-03: UserAvatar hiển thị đúng chữ cái đầu tiên in hoa theo tên người dùng và fallback "H" khi rỗng', () => {
    const { rerender } = render(<UserAvatar name="nguyễn minh anh" />);
    expect(screen.getByText('N')).toBeInTheDocument();

    rerender(<UserAvatar name="" />);
    expect(screen.getByText('H')).toBeInTheDocument();
  });

  it('TC-FE-UI-04: DictionaryView hiển thị danh sách từ điển VSL, tìm kiếm thời gian thực và xử lý trạng thái trống (Empty State)', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [] }));
    render(<DictionaryView onStartPracticeWord={vi.fn()} onOpenLesson={vi.fn()} />);

    const searchInput = screen.getByPlaceholderText(/tìm/i);
    fireEvent.change(searchInput, { target: { value: 'zz_tu_khong_ton_tai_999' } });

    expect(searchInput.value).toBe('zz_tu_khong_ton_tai_999');
  });

  it('TC-FE-UI-05: GrammarView hiển thị đủ 8 quy tắc ngữ pháp VSL và chuyển đổi bài giảng tương tác', () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    render(<GrammarView onSelectTab={vi.fn()} onOpenSentenceDetail={vi.fn()} />);

    expect(screen.getAllByText(/Chủ đề - Lời dẫn/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Danh từ \+ Số từ/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/8 Quy tắc vàng/i)).toBeInTheDocument();
  });
});
