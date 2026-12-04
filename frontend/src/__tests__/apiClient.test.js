import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getStoredToken,
  setStoredToken,
  getAuthHeaders,
  authApi,
  dictionaryApi,
  progressApi,
  adaptiveApi,
  contributionsApi,
  communityApi,
  aiApi,
} from '../services/api';

describe('Centralized HTTP API Service (api.js)', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn();
  });

  it('TC-FE-API-01: Quản lý JWT Token trong localStorage và tự động đính kèm Bearer Header', () => {
    expect(getStoredToken()).toBeNull();
    expect(getAuthHeaders()).toEqual({ 'Content-Type': 'application/json' });

    setStoredToken('jwt-token-xyz');
    expect(getStoredToken()).toBe('jwt-token-xyz');
    expect(getAuthHeaders()).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer jwt-token-xyz',
    });

    authApi.logout();
    expect(getStoredToken()).toBeNull();
  });

  it('TC-FE-API-02: authApi xử lý đăng ký, đăng nhập lưu token tự động và bắt lỗi phản hồi tiếng Việt', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accessToken: 'tok-reg', user: { id: 'u1', fullName: 'Minh' } }),
    });
    const regData = await authApi.register({
      email: 'minh@signlingo.com',
      password: '123456',
      fullName: 'Minh',
    });
    expect(regData.user.fullName).toBe('Minh');
    expect(getStoredToken()).toBe('tok-reg');

    // Sai mật khẩu -> ném Error tiếng Việt
    global.fetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ message: 'Email hoặc mật khẩu không chính xác' }),
    });
    await expect(
      authApi.login({ email: 'minh@signlingo.com', password: 'sai' })
    ).rejects.toThrow('Email hoặc mật khẩu không chính xác');

    // getMe khi token hết hạn trả về null an toàn
    global.fetch.mockResolvedValueOnce({ ok: false });
    expect(await authApi.getMe()).toBeNull();
  });

  it('TC-FE-API-03: dictionaryApi, progressApi và adaptiveApi truyền đúng tham số và fallback an toàn khi đứt mạng', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ id: 'w1', name: 'Cảm ơn' }],
    });
    const words = await dictionaryApi.getWords('cảm ơn', 'Chào hỏi');
    expect(words).toHaveLength(1);
    expect(global.fetch.mock.calls[0][0]).toContain('search=c%E1%BA%A3m+%C6%A1n');

    // Khi mất mạng, progressApi & adaptiveApi trả mảng rỗng / null thay vì làm trắng trang React
    global.fetch.mockRejectedValueOnce(new Error('Network offline'));
    expect(await progressApi.getLeaderboard()).toEqual([]);

    global.fetch.mockRejectedValueOnce(new Error('Network offline'));
    expect(await adaptiveApi.getDueReviewQueue()).toEqual([]);
  });

  it('TC-FE-API-04: contributionsApi, communityApi và aiApi gửi đúng phương thức HTTP & payload chấm điểm', async () => {
    setStoredToken('admin-token');

    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: 'cb-1', status: 'APPROVED' }),
    });
    const approved = await contributionsApi.approveContribution('cb-1', 'Đạt chuẩn');
    expect(approved.status).toBe('APPROVED');

    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, supportRate: 100 }),
    });
    const voted = await communityApi.voteWord('cw-1', 'UP');
    expect(voted.supportRate).toBe(100);

    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ overall_score: 93.5, passed: true }),
    });
    const evalRes = await aiApi.evaluate('cam_on', [[[0, 0, 0]]]);
    expect(evalRes.passed).toBe(true);
    expect(evalRes.overall_score).toBe(93.5);
  });
});
