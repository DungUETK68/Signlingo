import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// Dọn dẹp DOM và localStorage sau mỗi test case để đảm bảo tính độc lập
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

if (typeof window !== 'undefined') {
  window.scrollTo = vi.fn();
  if (!window.URL.createObjectURL) {
    window.URL.createObjectURL = vi.fn(() => 'blob:mock-local-preview-url');
  }
}
