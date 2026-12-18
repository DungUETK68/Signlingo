import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  X,
  Play,
  Camera,
  ChevronLeft,
  ChevronRight,
  Layers,
  MapPin,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import PageHeroBanner from '../common/PageHeroBanner';
import WordDetailV2Modal from './WordDetailV2Modal';
import { vslV2Api, resolveV2MediaUrl } from '../../services/vslV2Api';

const PAGE_SIZE = 24;

const REGION_OPTIONS = [
  { id: 'all', label: 'Tất cả vùng miền' },
  { id: 'CHUNG', label: 'Ký hiệu chung' },
  { id: 'MULTI', label: 'Đa phương ngữ (B/T/N)' },
  { id: 'B', label: 'Miền Bắc (B)' },
  { id: 'T', label: 'Miền Trung (T)' },
  { id: 'N', label: 'Miền Nam (N)' },
];

const POS_OPTIONS = [
  'all',
  'Danh từ',
  'Động từ',
  'Tính từ',
  'Cụm từ',
  'Chữ cái / Dấu',
  'Số từ',
  'Đại từ',
  'Ngữ động từ',
  'Câu',
  'Câu hỏi',
];

const REGION_CHIP_COLOR = {
  CHUNG: { bg: '#0284c7', text: '#ffffff' },
  B: { bg: '#d97706', text: '#ffffff' },
  T: { bg: '#7c3aed', text: '#ffffff' },
  N: { bg: '#16a34a', text: '#ffffff' },
};

export default function DictionaryV2View({ onStartPracticeV2 }) {
  const [stats, setStats] = useState(null);
  const [topics, setTopics] = useState([]);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('all');
  const [selectedRegion, setSelectedRegion] = useState('all');
  const [selectedPos, setSelectedPos] = useState('all');
  const [featureOnly, setFeatureOnly] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeConcept, setActiveConcept] = useState(null);

  // Debounce tìm kiếm 220ms để tránh gọi API liên tục khi đang gõ
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Reset trang về 1 khi đổi bộ lọc
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, selectedTopic, selectedRegion, selectedPos, featureOnly]);

  // Tải thống kê & 21 chủ đề một lần
  const loadHeaderMeta = useCallback(async () => {
    try {
      const [st, tp] = await Promise.all([vslV2Api.getStats(), vslV2Api.getTopics()]);
      setStats(st);
      setTopics(tp.topics || []);
    } catch (err) {
      // Lỗi sẽ được hiển thị đồng bộ ở loadCatalog
      console.warn('V2 stats notice:', err);
    }
  }, []);

  useEffect(() => {
    loadHeaderMeta();
  }, [loadHeaderMeta]);

  // Tải danh sách từ vựng phân trang
  const loadCatalog = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await vslV2Api.getCatalog({
        search: debouncedSearch,
        topic: selectedTopic,
        region: selectedRegion,
        pos: selectedPos,
        featureOnly,
        page: currentPage,
        pageSize: PAGE_SIZE,
      });
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      setErrorMsg(
        err?.message ||
          'Không thể kết nối máy chủ Python AI (cổng 8000). Vui lòng khởi chạy backend-ai để sử dụng Từ điển 3.324 từ & Thuật toán V2.'
      );
      setItems([]);
    } finally {
      setIsLoading(false);
    }
  }, [debouncedSearch, selectedTopic, selectedRegion, selectedPos, featureOnly, currentPage]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const handlePageChange = (newPage) => {
    if (newPage < 1 || newPage > totalPages) return;
    setCurrentPage(newPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const getPageNumbers = () => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (currentPage <= 4) {
      return [1, 2, 3, 4, 5, '...', totalPages];
    }
    if (currentPage >= totalPages - 3) {
      return [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    }
    return [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedTopic('all');
    setSelectedRegion('all');
    setSelectedPos('all');
    setFeatureOnly(false);
    setCurrentPage(1);
  };

  const startIdx = total > 0 ? (currentPage - 1) * PAGE_SIZE + 1 : 0;
  const endIdx = Math.min(currentPage * PAGE_SIZE, total);

  return (
    <div>
      {/* Hero Banner dành riêng cho Từ điển V2 tách biệt hoàn toàn với Từ điển VSL400 cũ */}
      <PageHeroBanner
        badgeIcon={<Layers size={15} />}
        badgeText="TỪ ĐIỂN KÝ HIỆU MỞ RỘNG"
        title={`Từ Điển NNKH Mở Rộng (${(stats?.totalConcepts || 3324).toLocaleString('vi-VN')} từ)`}
        subtitle="Kho từ vựng chuẩn đa phương ngữ Bắc – Trung – Nam kèm video hướng dẫn trực quan và thực hành chấm điểm cùng Camera AI."
      />

      {/* Search Bar */}
      <div style={{ position: 'relative', marginBottom: '0.85rem' }}>
        <Search
          size={18}
          color="#94a3b8"
          style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)' }}
        />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Tìm trong 3.324 từ vựng (hỗ trợ không dấu, ví dụ: 'dia chi', 'cam on', 'D0001')..."
          style={{
            width: '100%',
            padding: '0.85rem 2.5rem 0.85rem 2.8rem',
            borderRadius: 'var(--radius-pill)',
            border: '1.5px solid var(--border-color)',
            fontSize: '0.93rem',
            outline: 'none',
            backgroundColor: '#ffffff',
          }}
        />
        {searchInput && (
          <button
            type="button"
            onClick={() => setSearchInput('')}
            style={{
              position: 'absolute',
              right: '1rem',
              top: '50%',
              transform: 'translateY(-50%)',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: '#94a3b8',
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Region & POS Filters Row */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          marginBottom: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
          <MapPin size={14} color="#64748b" />
          {REGION_OPTIONS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedRegion(r.id)}
              style={{
                border: selectedRegion === r.id ? '1.5px solid #7c3aed' : '1px solid var(--border-color)',
                backgroundColor: selectedRegion === r.id ? '#ede9fe' : '#ffffff',
                color: selectedRegion === r.id ? '#6d28d9' : '#475569',
                fontSize: '0.76rem',
                fontWeight: 700,
                padding: '0.32rem 0.72rem',
                borderRadius: 'var(--radius-pill)',
                cursor: 'pointer',
              }}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <select
            value={selectedPos}
            onChange={(e) => setSelectedPos(e.target.value)}
            aria-label="Lọc theo từ loại"
            style={{
              padding: '0.35rem 0.75rem',
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--border-color)',
              fontSize: '0.78rem',
              fontWeight: 600,
              color: '#334155',
              backgroundColor: '#ffffff',
              cursor: 'pointer',
            }}
          >
            {POS_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p === 'all' ? 'Từ loại: Tất cả' : p}
              </option>
            ))}
          </select>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              fontSize: '0.76rem',
              fontWeight: 700,
              color: '#334155',
              cursor: 'pointer',
              padding: '0.32rem 0.7rem',
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--border-color)',
              backgroundColor: featureOnly ? '#dcfce7' : '#ffffff',
            }}
          >
            <input
              type="checkbox"
              checked={featureOnly}
              onChange={(e) => setFeatureOnly(e.target.checked)}
            />
            <span>Đã sẵn đặc trưng AI</span>
          </label>
        </div>
      </div>

      {/* 21 Semantic Topic Filter Pills */}
      <div
        style={{
          display: 'flex',
          gap: '0.4rem',
          overflowX: 'auto',
          paddingBottom: '0.55rem',
          marginBottom: '1rem',
        }}
      >
        <button
          type="button"
          className={`btn-pill btn-sm ${selectedTopic === 'all' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ whiteSpace: 'nowrap', padding: '0.38rem 0.85rem' }}
          onClick={() => setSelectedTopic('all')}
        >
          Tất cả 21 chủ đề ({stats?.totalConcepts || 3324})
        </button>
        {topics.map((t) => (
          <button
            key={t.code}
            type="button"
            className={`btn-pill btn-sm ${selectedTopic === t.code ? 'btn-primary' : 'btn-secondary'}`}
            style={{ whiteSpace: 'nowrap', padding: '0.38rem 0.85rem' }}
            onClick={() => setSelectedTopic(t.code)}
          >
            {t.code} · {t.label} ({t.conceptCount})
          </button>
        ))}
      </div>

      {/* Status Summary Row */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '0.75rem',
          padding: '0 0.2rem',
          fontSize: '0.84rem',
          color: '#64748b',
        }}
      >
        <span>
          {total > 0 ? (
            <>
              Hiển thị <strong>{startIdx} – {endIdx}</strong> trong tổng số{' '}
              <strong>{total.toLocaleString('vi-VN')}</strong> khái niệm từ vựng
            </>
          ) : (
            'Không tìm thấy từ vựng phù hợp.'
          )}
        </span>
        {totalPages > 1 && (
          <span style={{ fontWeight: 700, color: '#0284c7' }}>
            Trang {currentPage} / {totalPages}
          </span>
        )}
      </div>

      {/* Error State */}
      {errorMsg && (
        <div
          style={{
            padding: '1.5rem',
            borderRadius: 'var(--radius-xl)',
            backgroundColor: '#fef2f2',
            border: '1.5px solid #fecaca',
            color: '#991b1b',
            marginBottom: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800 }}>
            <AlertCircle size={18} />
            <span>Chưa kết nối được dịch vụ Từ điển V2 (Python AI port 8000)</span>
          </div>
          <p style={{ fontSize: '0.85rem', margin: 0 }}>{errorMsg}</p>
          <div>
            <button type="button" className="btn-pill btn-primary btn-sm" onClick={loadCatalog}>
              Thử kết nối lại
            </button>
          </div>
        </div>
      )}

      {/* Loading Skeleton State */}
      {isLoading && !errorMsg && (
        <div className="dictionary-grid">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="mini-card"
              style={{ padding: '0.75rem', opacity: 0.65 }}
            >
              <div
                style={{
                  borderRadius: 'var(--radius-md)',
                  aspectRatio: '16/10',
                  backgroundColor: '#e2e8f0',
                  marginBottom: '0.65rem',
                }}
              />
              <div style={{ height: 16, width: '65%', backgroundColor: '#e2e8f0', borderRadius: 6, marginBottom: 8 }} />
              <div style={{ height: 12, width: '45%', backgroundColor: '#f1f5f9', borderRadius: 6 }} />
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !errorMsg && items.length === 0 && (
        <div
          className="mini-card"
          style={{ textAlign: 'center', padding: '2.5rem 1.5rem', color: '#64748b' }}
        >
          <p style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.75rem' }}>
            Không tìm thấy từ vựng nào khớp với bộ lọc hiện tại.
          </p>
          <button type="button" className="btn-pill btn-secondary btn-sm" onClick={resetFilters}>
            Đặt lại toàn bộ bộ lọc
          </button>
        </div>
      )}

      {/* Vocabulary Grid */}
      {!isLoading && !errorMsg && items.length > 0 && (
        <div className="dictionary-grid">
          {items.map((concept) => {
            const firstVar = concept.variants?.[0];
            const thumbUrl = concept.primaryThumbnailUrl
              ? resolveV2MediaUrl(concept.primaryThumbnailUrl)
              : '';
            return (
              <div
                key={concept.id}
                className="mini-card"
                style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
              >
                {/* Thumbnail Preview */}
                <div
                  onClick={() => setActiveConcept(concept)}
                  style={{
                    position: 'relative',
                    borderRadius: 'var(--radius-md)',
                    overflow: 'hidden',
                    aspectRatio: '16/10',
                    backgroundColor: '#0f172a',
                    cursor: 'pointer',
                  }}
                >
                  {thumbUrl && (
                    <img
                      src={thumbUrl}
                      alt={concept.word}
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  )}

                  {/* Region Badges (CHUNG / B / T / N) */}
                  <div
                    style={{
                      position: 'absolute',
                      top: '0.4rem',
                      left: '0.4rem',
                      display: 'flex',
                      gap: '0.2rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    {(concept.regions || []).map((rg) => {
                      const col = REGION_CHIP_COLOR[rg] || REGION_CHIP_COLOR.CHUNG;
                      return (
                        <span
                          key={rg}
                          style={{
                            backgroundColor: col.bg,
                            color: col.text,
                            fontSize: '0.62rem',
                            fontWeight: 800,
                            padding: '0.12rem 0.42rem',
                            borderRadius: 'var(--radius-pill)',
                          }}
                        >
                          {rg}
                        </span>
                      );
                    })}
                  </div>

                  {/* Feature ready indicator */}
                  {concept.featureReady && (
                    <span
                      title="Đã trích xuất đặc trưng ST-GCN + FaceMesh"
                      style={{
                        position: 'absolute',
                        top: '0.4rem',
                        right: '0.4rem',
                        backgroundColor: 'rgba(22, 163, 74, 0.9)',
                        color: '#ffffff',
                        fontSize: '0.6rem',
                        fontWeight: 800,
                        padding: '0.12rem 0.4rem',
                        borderRadius: 'var(--radius-pill)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.18rem',
                      }}
                    >
                      <CheckCircle2 size={10} />
                      AI V2
                    </span>
                  )}

                  <span
                    style={{
                      position: 'absolute',
                      bottom: '0.4rem',
                      right: '0.4rem',
                      backgroundColor: 'rgba(15, 23, 42, 0.82)',
                      color: '#ffffff',
                      fontSize: '0.64rem',
                      fontWeight: 700,
                      padding: '0.16rem 0.48rem',
                      borderRadius: 'var(--radius-pill)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.2rem',
                    }}
                  >
                    <Play size={10} fill="white" />
                    <span>{concept.variants?.length || 1} video</span>
                  </span>
                </div>

                {/* Title & Meta */}
                <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => setActiveConcept(concept)}>
                  <div
                    style={{
                      fontSize: '0.96rem',
                      fontWeight: 800,
                      color: '#0f172a',
                      lineHeight: 1.3,
                      marginBottom: '0.2rem',
                    }}
                  >
                    {concept.word}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748b', display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span style={{ color: '#0369a1', fontWeight: 700 }}>{concept.topicLabel}</span>
                    <span>•</span>
                    <span>{concept.pos}</span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: '0.4rem', marginTop: '0.2rem' }}>
                  <button
                    type="button"
                    className="btn-pill btn-secondary btn-sm"
                    style={{ fontSize: '0.73rem', padding: '0.42rem 0.5rem', justifyContent: 'center' }}
                    onClick={() => setActiveConcept(concept)}
                  >
                    <Play size={12} />
                    <span>Xem mẫu</span>
                  </button>
                  <button
                    type="button"
                    className="btn-pill btn-primary btn-sm"
                    style={{
                      fontSize: '0.73rem',
                      padding: '0.42rem 0.5rem',
                      justifyContent: 'center',
                      background: 'linear-gradient(135deg, #0284c7 0%, #7c3aed 100%)',
                      border: 'none',
                    }}
                    onClick={() => onStartPracticeV2 && onStartPracticeV2(concept, firstVar)}
                  >
                    <Camera size={12} />
                    <Sparkles size={11} />
                    <span>Tập AI V2</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Bar */}
      {!isLoading && totalPages > 1 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '0.35rem',
            marginTop: '1.5rem',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="btn-pill btn-secondary btn-sm"
            disabled={currentPage <= 1}
            onClick={() => handlePageChange(currentPage - 1)}
            style={{ opacity: currentPage <= 1 ? 0.45 : 1 }}
          >
            <ChevronLeft size={15} />
            <span>Trước</span>
          </button>

          {getPageNumbers().map((pg, idx) =>
            pg === '...' ? (
              <span key={`dots-${idx}`} style={{ padding: '0 0.35rem', color: '#94a3b8' }}>
                ...
              </span>
            ) : (
              <button
                key={pg}
                type="button"
                className={`btn-pill btn-sm ${currentPage === pg ? 'btn-primary' : 'btn-secondary'}`}
                style={{ minWidth: 34, justifyContent: 'center' }}
                onClick={() => handlePageChange(pg)}
              >
                {pg}
              </button>
            )
          )}

          <button
            type="button"
            className="btn-pill btn-secondary btn-sm"
            disabled={currentPage >= totalPages}
            onClick={() => handlePageChange(currentPage + 1)}
            style={{ opacity: currentPage >= totalPages ? 0.45 : 1 }}
          >
            <span>Sau</span>
            <ChevronRight size={15} />
          </button>
        </div>
      )}

      {/* Word Detail Modal V2 */}
      <WordDetailV2Modal
        concept={activeConcept}
        onClose={() => setActiveConcept(null)}
        onStartPracticeV2={(concept, variant) => {
          if (onStartPracticeV2) onStartPracticeV2(concept, variant);
        }}
      />
    </div>
  );
}
