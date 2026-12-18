import React, { useState, useRef, useEffect } from 'react';
import { X, Camera, Sparkles, MapPin } from 'lucide-react';
import { resolveV2MediaUrl } from '../../services/vslV2Api';

const REGION_BADGE_STYLES = {
  CHUNG: { bg: '#e0f2fe', color: '#0369a1', label: 'Toàn quốc (Chung)' },
  B: { bg: '#fef3c7', color: '#b45309', label: 'Miền Bắc (B)' },
  T: { bg: '#ede9fe', color: '#6d28d9', label: 'Miền Trung (T)' },
  N: { bg: '#dcfce7', color: '#15803d', label: 'Miền Nam (N)' },
};

export default function WordDetailV2Modal({ concept, onClose, onStartPracticeV2 }) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const videoRef = useRef(null);

  useEffect(() => {
    setSelectedIdx(0);
    setPlaybackRate(1.0);
  }, [concept?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, selectedIdx]);

  if (!concept) return null;

  const variants = concept.variants || [];
  const activeVariant = variants[selectedIdx] || variants[0] || null;
  const videoSrc = activeVariant ? resolveV2MediaUrl(activeVariant.videoUrl) : '';

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 600, maxHeight: '92vh', overflowY: 'auto' }}
      >
        <button className="modal-close-btn" onClick={onClose} aria-label="Đóng">
          <X size={18} />
        </button>

        <div style={{ padding: '1.6rem' }}>
          {/* Meta header */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem', marginBottom: '0.45rem' }}>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 800,
                backgroundColor: '#e0f2fe',
                color: '#0369a1',
                padding: '0.18rem 0.55rem',
                borderRadius: 'var(--radius-pill)',
              }}
            >
              {concept.topic} · {concept.topicLabel}
            </span>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                backgroundColor: '#f1f5f9',
                color: '#475569',
                padding: '0.18rem 0.55rem',
                borderRadius: 'var(--radius-pill)',
              }}
            >
              {concept.pos}
            </span>
            <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontFamily: 'monospace' }}>
              ID: {concept.id}
            </span>
          </div>

          <h2 style={{ fontSize: '1.65rem', fontWeight: 900, color: '#0f172a', marginBottom: '0.9rem' }}>
            {concept.word}
          </h2>

          {/* Local Video Player */}
          <div
            style={{
              position: 'relative',
              borderRadius: 'var(--radius-xl)',
              overflow: 'hidden',
              backgroundColor: '#0f172a',
              aspectRatio: '16/9',
              marginBottom: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {videoSrc ? (
              <video
                ref={videoRef}
                key={videoSrc}
                src={videoSrc}
                controls
                autoPlay
                loop
                playsInline
                onLoadedMetadata={() => {
                  if (videoRef.current) videoRef.current.playbackRate = playbackRate;
                }}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ) : (
              <div style={{ color: '#94a3b8', fontSize: '0.88rem' }}>Không tìm thấy luồng video</div>
            )}

            {activeVariant && (
              <span
                style={{
                  position: 'absolute',
                  top: '0.55rem',
                  left: '0.55rem',
                  backgroundColor: 'rgba(15, 23, 42, 0.78)',
                  color: '#fff',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.6rem',
                  borderRadius: 'var(--radius-pill)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                }}
              >
                <MapPin size={12} />
                {activeVariant.regionLabel}
              </span>
            )}
          </div>

          {/* Controls row: Dialect Switcher + Playback Speed */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.6rem',
              backgroundColor: '#f8fafc',
              border: '1px solid var(--border-color)',
              padding: '0.55rem 0.75rem',
              borderRadius: 'var(--radius-lg)',
              marginBottom: '0.9rem',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginRight: '0.15rem' }}>
                Phương ngữ:
              </span>
              {variants.map((v, idx) => {
                const isSelected = idx === selectedIdx;
                const st = REGION_BADGE_STYLES[v.region] || REGION_BADGE_STYLES.CHUNG;
                return (
                  <button
                    key={v.origStem}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    style={{
                      border: isSelected ? `1.5px solid ${st.color}` : '1px solid #cbd5e1',
                      backgroundColor: isSelected ? st.bg : '#ffffff',
                      color: isSelected ? st.color : '#475569',
                      fontSize: '0.74rem',
                      fontWeight: 800,
                      padding: '0.25rem 0.6rem',
                      borderRadius: 'var(--radius-pill)',
                      cursor: 'pointer',
                    }}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              {[1.0, 0.75, 0.5].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPlaybackRate(rate)}
                  style={{
                    border: playbackRate === rate ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                    backgroundColor: playbackRate === rate ? '#0284c7' : '#ffffff',
                    color: playbackRate === rate ? '#ffffff' : '#475569',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '0.22rem 0.5rem',
                    borderRadius: 'var(--radius-pill)',
                    cursor: 'pointer',
                  }}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          {concept.description && (
            <p style={{ fontSize: '0.88rem', color: '#334155', lineHeight: 1.55, marginBottom: '1.15rem' }}>
              <strong>Giải nghĩa:</strong> {concept.description}
            </p>
          )}

          {/* Primary Action: Practice with V2 Engine */}
          <button
            type="button"
            className="btn-pill btn-green"
            style={{
              width: '100%',
              padding: '0.9rem 1.2rem',
              fontWeight: 800,
              fontSize: '0.92rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
            }}
            onClick={() => {
              onClose();
              onStartPracticeV2(concept, activeVariant);
            }}
          >
            <Camera size={19} />
            <Sparkles size={16} />
            <span>THỰC HÀNH AI V2</span>
          </button>
        </div>
      </div>
    </div>
  );
}
