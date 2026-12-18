import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  ArrowLeft,
  Camera,
  CameraOff,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Sparkles,
  Activity,
  AlertTriangle,
  RefreshCw,
  MapPin,
  Clock,
} from 'lucide-react';
import { startSkeletonTracking, stopSkeletonTracking } from '../../services/skeletonTracker';
import { extractV2Frame } from '../../services/vslV2Extractor';
import { vslV2Api, resolveV2MediaUrl } from '../../services/vslV2Api';

const RECORD_DURATION_MS = 3200;

function ScoreBar({ label, score, color, weightLabel }) {
  const pct = Math.max(0, Math.min(100, Number(score) || 0));
  return (
    <div
      style={{
        backgroundColor: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: 'var(--radius-lg)',
        padding: '0.75rem 0.85rem',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>
          {label}
          {weightLabel && (
            <span style={{ marginLeft: 6, fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600 }}>
              ({weightLabel})
            </span>
          )}
        </span>
        <span style={{ fontSize: '0.92rem', fontWeight: 900, color }}>{pct.toFixed(1)}%</span>
      </div>
      <div style={{ height: 8, backgroundColor: '#f1f5f9', borderRadius: 999, overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            backgroundColor: color,
            borderRadius: 999,
            transition: 'width 0.5s ease',
          }}
        />
      </div>
    </div>
  );
}

export default function AIStudioV2View({ concept, initialVariant = null, onBack }) {
  const [activeConcept, setActiveConcept] = useState(concept);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);

  // Camera state
  const sampleVideoRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraStatus, setCameraStatus] = useState('off'); // 'off' | 'requesting' | 'active' | 'error'
  const [cameraError, setCameraError] = useState('');
  const [availableDevices, setAvailableDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  // Recording & V2 evaluation state
  const [countdown, setCountdown] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const isRecordingRef = useRef(false);
  const recorded75Ref = useRef([]);
  const recordedFaceRef = useRef([]);
  const recordStartAtRef = useRef(0);

  const [evalResult, setEvalResult] = useState(null);
  const [evalError, setEvalError] = useState('');

  // Local in-memory replay clip
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const userBlobUrlRef = useRef(null);
  const [userReplayUrl, setUserReplayUrl] = useState(null);

  // Đồng bộ khi chuyển từ vựng hoặc biến thể mới
  useEffect(() => {
    setActiveConcept(concept);
    const vars = concept?.variants || [];
    if (initialVariant && vars.length > 0) {
      const idx = vars.findIndex((v) => v.origStem === initialVariant.origStem);
      setSelectedVariantIdx(idx >= 0 ? idx : 0);
    } else {
      setSelectedVariantIdx(0);
    }
    setEvalResult(null);
    setEvalError('');
  }, [concept, initialVariant]);

  const variants = activeConcept?.variants || [];
  const activeVariant = variants[selectedVariantIdx] || variants[0] || null;
  const sampleVideoSrc = activeVariant ? resolveV2MediaUrl(activeVariant.videoUrl) : '';

  // Cleanup khi rời màn hình
  useEffect(() => {
    return () => {
      stopCamera();
      if (userBlobUrlRef.current) {
        URL.revokeObjectURL(userBlobUrlRef.current);
        userBlobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (sampleVideoRef.current) {
      sampleVideoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, sampleVideoSrc]);

  const stopCamera = () => {
    stopSkeletonTracking();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStatus('off');
  };

  const startCamera = async (deviceId = null) => {
    stopCamera();
    setCameraStatus('requesting');
    setCameraError('');

    const constraintsList = deviceId
      ? [{ video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }]
      : [
          { video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false },
          { video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false },
          { video: true, audio: false },
        ];

    let stream = null;
    let lastErr = null;
    for (const c of constraintsList) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(c);
        break;
      } catch (e) {
        lastErr = e;
      }
    }

    if (!stream) {
      setCameraStatus('error');
      setCameraError(
        lastErr?.name === 'NotAllowedError'
          ? 'Trình duyệt đang chặn quyền Camera. Vui lòng cấp quyền Camera và thử lại.'
          : 'Không thể khởi động Camera. Hãy kiểm tra xem thiết bị có đang bị ứng dụng khác chiếm dụng không.'
      );
      return;
    }

    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => {});
    }
    setCameraStatus('active');

    // Liệt kê các camera khả dụng
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const vids = devs.filter((d) => d.kind === 'videoinput');
      setAvailableDevices(vids);
      const track = stream.getVideoTracks()[0];
      const curId = track?.getSettings?.()?.deviceId;
      if (curId) setSelectedDeviceId(curId);
    } catch (_) {}

    // Gắn MediaPipe Holistic Tracking chạy ngầm để ghi nhận 75 khớp xương + 34 điểm FaceMesh (không vẽ đè lên camera)
    if (videoRef.current) {
      startSkeletonTracking(videoRef.current, (results) => {
        if (isRecordingRef.current) {
          const v2Frame = extractV2Frame(results);
          if (v2Frame) {
            recorded75Ref.current.push(v2Frame.frame75);
            recordedFaceRef.current.push(v2Frame.face34);
          }
        }
      });
    }
  };

  // Tự động bật camera khi mở Phòng thực hành V2
  useEffect(() => {
    startCamera();
  }, []);

  const beginRecordingSequence = async () => {
    if (cameraStatus !== 'active' || isRecording || isEvaluating || countdown !== null) return;
    setEvalResult(null);
    setEvalError('');
    setRecordProgress(0);

    if (userBlobUrlRef.current) {
      URL.revokeObjectURL(userBlobUrlRef.current);
      userBlobUrlRef.current = null;
      setUserReplayUrl(null);
    }

    // Đếm ngược 3 - 2 - 1
    for (let c = 3; c >= 1; c--) {
      setCountdown(c);
      await new Promise((r) => setTimeout(r, 700));
    }
    setCountdown(null);

    // Phát lại video mẫu từ đầu để người học đồng bộ nhịp
    if (sampleVideoRef.current) {
      sampleVideoRef.current.currentTime = 0;
      sampleVideoRef.current.play().catch(() => {});
    }

    // Bắt đầu ghi landmarks + video replay in-memory
    recorded75Ref.current = [];
    recordedFaceRef.current = [];
    recordStartAtRef.current = performance.now();
    isRecordingRef.current = true;
    setIsRecording(true);

    try {
      if (streamRef.current && typeof MediaRecorder !== 'undefined') {
        recordedChunksRef.current = [];
        const mr = new MediaRecorder(streamRef.current, {
          mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
            ? 'video/webm;codecs=vp8'
            : 'video/webm',
        });
        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        mr.onstop = () => {
          if (recordedChunksRef.current.length > 0) {
            const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            userBlobUrlRef.current = url;
            setUserReplayUrl(url);
          }
        };
        mediaRecorderRef.current = mr;
        mr.start(150);
      }
    } catch (_) {}

    const progressTimer = setInterval(() => {
      const elapsed = performance.now() - recordStartAtRef.current;
      setRecordProgress(Math.min(100, Math.round((elapsed / RECORD_DURATION_MS) * 100)));
    }, 60);

    await new Promise((r) => setTimeout(r, RECORD_DURATION_MS));
    clearInterval(progressTimer);
    setRecordProgress(100);
    isRecordingRef.current = false;
    setIsRecording(false);

    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch (_) {}

    // Gửi sang API V2: ST-GCN + Lightweight Temporal Transformer + FaceMesh NMM
    const frames75 = recorded75Ref.current;
    const framesFace = recordedFaceRef.current;
    const estFps = Math.max(8, frames75.length / (RECORD_DURATION_MS / 1000));

    setIsEvaluating(true);
    try {
      if (frames75.length === 0) {
        throw new Error('Chưa ghi nhận được khung hình nào từ MediaPipe. Hãy đảm bảo camera hoạt động ổn định.');
      }
      const res = await vslV2Api.evaluateSignV2({
        conceptId: activeConcept?.id || null,
        origStem: activeVariant?.origStem || null,
        videoFile: activeVariant?.file || null,
        landmarks75: frames75,
        faceLandmarks: framesFace,
        fps: estFps,
      });
      setEvalResult(res);
      if (res.is_passed) {
        confetti({ particleCount: 70, spread: 65, origin: { y: 0.6 } });
      }
    } catch (err) {
      setEvalError(err?.message || 'Lỗi khi chấm điểm trên động cơ AI V2.');
    } finally {
      setIsEvaluating(false);
    }
  };

  if (!activeConcept) {
    return (
      <div className="mini-card" style={{ padding: '2rem', textAlign: 'center' }}>
        <p style={{ marginBottom: '1rem', color: '#475569' }}>
          Chưa chọn từ vựng nào từ Từ điển NNKH 3300+.
        </p>
        <button type="button" className="btn-pill btn-primary" onClick={onBack}>
          Quay lại Từ điển 3300+
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* Top Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.6rem',
          marginBottom: '0.85rem',
        }}
      >
        <button type="button" className="btn-pill btn-secondary btn-sm" onClick={onBack}>
          <ArrowLeft size={16} />
          <span>Quay lại Từ điển 3300+</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-pill btn-secondary btn-sm"
            onClick={() => (cameraStatus === 'active' ? stopCamera() : startCamera(selectedDeviceId || null))}
          >
            {cameraStatus === 'active' ? <CameraOff size={14} /> : <Camera size={14} />}
            <span>{cameraStatus === 'active' ? 'Tắt Cam' : 'Bật Cam'}</span>
          </button>
        </div>
      </div>

      {/* Header Banner */}
      <div
        style={{
          borderRadius: 'var(--radius-xl)',
          background: 'linear-gradient(135deg, #0369a1 0%, #4f46e5 55%, #7c3aed 100%)',
          color: '#ffffff',
          padding: '1.25rem 1.4rem',
          marginBottom: '1rem',
          boxShadow: '0 10px 28px rgba(79, 70, 229, 0.22)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem', marginBottom: '0.4rem' }}>
          <span style={{ fontSize: '0.78rem', fontWeight: 700, opacity: 0.92 }}>
            {activeConcept.topic} · {activeConcept.topicLabel} · {activeConcept.pos}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem' }}>
          <h1 style={{ fontSize: '1.65rem', fontWeight: 900, margin: 0 }}>
            Thực hành ký hiệu: &ldquo;{activeConcept.word}&rdquo;
          </h1>

          {/* Dialect switcher right inside Practice Studio */}
          {variants.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
              <MapPin size={14} />
              {variants.map((v, idx) => (
                <button
                  key={v.origStem}
                  type="button"
                  onClick={() => {
                    setSelectedVariantIdx(idx);
                    setEvalResult(null);
                  }}
                  style={{
                    border: idx === selectedVariantIdx ? '1.5px solid #ffffff' : '1px solid rgba(255,255,255,0.35)',
                    backgroundColor: idx === selectedVariantIdx ? '#ffffff' : 'rgba(255,255,255,0.14)',
                    color: idx === selectedVariantIdx ? '#4f46e5' : '#ffffff',
                    fontSize: '0.73rem',
                    fontWeight: 800,
                    padding: '0.22rem 0.6rem',
                    borderRadius: 'var(--radius-pill)',
                    cursor: 'pointer',
                  }}
                >
                  {v.regionLabel}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeConcept.description && (
          <p style={{ margin: '0.45rem 0 0', fontSize: '0.84rem', opacity: 0.92 }}>
            {activeConcept.description}
          </p>
        )}
      </div>

      {/* Main Split Panels: Sample Video vs Live Webcam + ST-GCN/FaceMesh Overlay */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '1rem',
          marginBottom: '1rem',
        }}
      >
        {/* Left: Reference Video */}
        <div className="mini-card" style={{ padding: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', gap: '0.4rem' }}>
            <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0f172a' }}>
              1. Video mẫu chuẩn ({activeVariant?.regionLabel || 'Chung'})
            </div>
            <div style={{ display: 'flex', gap: '0.25rem' }}>
              {[1.0, 0.5].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setPlaybackRate(r)}
                  style={{
                    border: playbackRate === r ? 'none' : '1px solid #cbd5e1',
                    backgroundColor: playbackRate === r ? '#0284c7' : '#ffffff',
                    color: playbackRate === r ? '#ffffff' : '#475569',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    padding: '0.22rem 0.55rem',
                    borderRadius: 'var(--radius-pill)',
                    cursor: 'pointer',
                  }}
                >
                  {r === 1.0 ? '1.0x Thường' : '0.5x Chậm'}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              position: 'relative',
              borderRadius: 'var(--radius-xl)',
              overflow: 'hidden',
              backgroundColor: '#0f172a',
              aspectRatio: '16/10',
            }}
          >
            {sampleVideoSrc && (
              <video
                ref={sampleVideoRef}
                key={sampleVideoSrc}
                src={sampleVideoSrc}
                autoPlay
                loop
                muted
                playsInline
                controls
                onLoadedMetadata={() => {
                  if (sampleVideoRef.current) sampleVideoRef.current.playbackRate = playbackRate;
                }}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            )}
          </div>

          <div
            style={{
              marginTop: '0.6rem',
              display: 'flex',
              justifyContent: 'flex-end',
              fontSize: '0.76rem',
              color: '#475569',
            }}
          >
            <span>
              Tay chủ đạo:{' '}
              <strong style={{ color: '#0369a1' }}>
                {activeVariant?.dominantHand === 'both'
                  ? 'Hai tay'
                  : activeVariant?.dominantHand === 'left'
                    ? 'Tay trái'
                    : 'Tay phải'}
              </strong>
            </span>
          </div>
        </div>

        {/* Right: Webcam */}
        <div className="mini-card" style={{ padding: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', gap: '0.4rem', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0f172a' }}>
              2. Camera thực hành
            </div>
            {availableDevices.length > 1 && (
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value);
                  startCamera(e.target.value);
                }}
                style={{
                  fontSize: '0.72rem',
                  padding: '0.2rem 0.45rem',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid #cbd5e1',
                  maxWidth: 160,
                }}
              >
                {availableDevices.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div
            style={{
              position: 'relative',
              borderRadius: 'var(--radius-xl)',
              overflow: 'hidden',
              backgroundColor: '#0f172a',
              aspectRatio: '16/10',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                display: cameraStatus === 'active' ? 'block' : 'none',
              }}
            />

            {cameraStatus === 'error' && (
              <div style={{ padding: '1.25rem', textAlign: 'center', color: '#fecaca', fontSize: '0.85rem' }}>
                <AlertTriangle size={28} style={{ marginBottom: '0.5rem' }} />
                <div>{cameraError}</div>
                <button
                  type="button"
                  className="btn-pill btn-primary btn-sm"
                  style={{ marginTop: '0.75rem' }}
                  onClick={() => startCamera()}
                >
                  <RefreshCw size={14} /> Thử bật lại Camera
                </button>
              </div>
            )}

            {cameraStatus === 'off' && (
              <div style={{ color: '#94a3b8', fontSize: '0.85rem', textAlign: 'center' }}>
                Camera đang tắt. Bấm &ldquo;Bật Cam&rdquo; để bắt đầu.
              </div>
            )}

            {/* Countdown overlay */}
            {countdown !== null && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  backgroundColor: 'rgba(15, 23, 42, 0.55)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 6,
                  color: '#ffffff',
                }}
              >
                <div style={{ fontSize: '4rem', fontWeight: 900, lineHeight: 1 }}>{countdown}</div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: '0.4rem' }}>
                  Chuẩn bị tay & biểu cảm khuôn mặt...
                </div>
              </div>
            )}

            {/* Recording Progress Bar */}
            {isRecording && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  zIndex: 7,
                  backgroundColor: 'rgba(220, 38, 38, 0.85)',
                  color: '#ffffff',
                  padding: '0.35rem 0.75rem',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>● ĐANG GHI NHẬN CỬ CHỈ...</span>
                <span>{recordProgress}%</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Primary Trigger Button */}
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1.15rem' }}>
        <button
          type="button"
          disabled={cameraStatus !== 'active' || isRecording || isEvaluating || countdown !== null}
          onClick={beginRecordingSequence}
          className="btn-pill btn-green"
          style={{
            padding: '0.9rem 2rem',
            fontSize: '0.98rem',
            fontWeight: 900,
            minWidth: 260,
            justifyContent: 'center',
            opacity: cameraStatus !== 'active' || isRecording || isEvaluating ? 0.65 : 1,
          }}
        >
          {isEvaluating ? (
            <>
              <Activity size={18} />
              <span>Đang phân tích & chấm điểm...</span>
            </>
          ) : isRecording ? (
            <>
              <Clock size={18} />
              <span>Đang ghi nhận cử chỉ ({recordProgress}%)...</span>
            </>
          ) : (
            <>
              <Play size={18} fill="white" />
              <Sparkles size={16} />
              <span>{evalResult ? 'Thực hành lại' : 'Bắt đầu chấm điểm'}</span>
            </>
          )}
        </button>
      </div>

      {/* Evaluation Error */}
      {evalError && (
        <div
          style={{
            padding: '1rem 1.2rem',
            borderRadius: 'var(--radius-xl)',
            backgroundColor: '#fef2f2',
            border: '1.5px solid #fecaca',
            color: '#991b1b',
            fontSize: '0.86rem',
            fontWeight: 600,
            marginBottom: '1rem',
          }}
        >
          {evalError}
        </div>
      )}

      {/* Rich 4-Axis V2 Evaluation Result Card */}
      {evalResult && (
        <div
          className="mini-card"
          style={{
            padding: '1.3rem',
            border: evalResult.is_passed ? '2px solid #22c55e' : '2px solid #f59e0b',
            backgroundColor: evalResult.is_passed ? '#f0fdf4' : '#fffbeb',
            marginBottom: '1.25rem',
          }}
        >
          {/* Top score summary */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.85rem',
              marginBottom: '1rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              {evalResult.is_passed ? (
                <CheckCircle2 size={38} color="#16a34a" />
              ) : (
                <XCircle size={38} color="#d97706" />
              )}
              <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#0f172a' }}>
                {evalResult.is_passed ? 'Đạt chuẩn VSL!' : 'Chưa đạt ngưỡng chuẩn (≥ 75%)'}
              </div>
            </div>

            <div
              style={{
                fontSize: '2.2rem',
                fontWeight: 900,
                color: evalResult.is_passed ? '#16a34a' : '#d97706',
                backgroundColor: '#ffffff',
                padding: '0.35rem 1.05rem',
                borderRadius: 'var(--radius-xl)',
                border: '1px solid rgba(15,23,42,0.08)',
              }}
            >
              {Number(evalResult.score || 0).toFixed(1)}%
            </div>
          </div>

          {/* 4-Axis Breakdown Grid (2x2 cân đối) */}
          <div className="v2-score-grid-2x2">
            <ScoreBar
              label="1. Hình dạng tay"
              score={evalResult.breakdown?.handshape_score}
              color="#0284c7"
              weightLabel={`${Math.round((evalResult.weights_used?.handshape || 0.30) * 100)}%`}
            />
            <ScoreBar
              label="2. Quỹ đạo & Động học"
              score={evalResult.breakdown?.trajectory_score}
              color="#10b981"
              weightLabel={`${Math.round((evalResult.weights_used?.trajectory || 0.30) * 100)}%`}
            />
            <ScoreBar
              label="3. Ngữ cảnh cử chỉ"
              score={evalResult.breakdown?.stgcn_transformer_score}
              color="#7c3aed"
              weightLabel={`${Math.round((evalResult.weights_used?.stgcn_transformer || 0.30) * 100)}%`}
            />
            <ScoreBar
              label="4. Biểu cảm khuôn mặt"
              score={evalResult.breakdown?.facemesh_nmm_score}
              color="#f59e0b"
              weightLabel={`${Math.round((evalResult.weights_used?.facemesh_nmm || 0.10) * 100)}%`}
            />
          </div>

          {/* Detailed Finger Scores + FaceMesh Sub-metrics */}
          <div className="v2-score-grid-2x2">
            {/* 5 Fingers */}
            <div style={{ backgroundColor: '#ffffff', padding: '0.8rem', borderRadius: 'var(--radius-lg)', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0369a1', marginBottom: '0.5rem' }}>
                Chi tiết 5 ngón tay
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {Object.entries(evalResult.finger_scores || {}).map(([fname, fval]) => (
                  <span
                    key={fname}
                    style={{
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      padding: '0.22rem 0.55rem',
                      borderRadius: 'var(--radius-pill)',
                      backgroundColor: fval >= 75 ? '#dcfce7' : fval >= 60 ? '#fef3c7' : '#fee2e2',
                      color: fval >= 75 ? '#15803d' : fval >= 60 ? '#b45309' : '#b91c1c',
                    }}
                  >
                    {fname}: {fval}%
                  </span>
                ))}
              </div>
            </div>

            {/* 4 FaceMesh NMM Sub-regions */}
            <div style={{ backgroundColor: '#ffffff', padding: '0.8rem', borderRadius: 'var(--radius-lg)', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#b45309', marginBottom: '0.5rem' }}>
                Chi tiết Biểu cảm khuôn mặt
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {[
                  ['Chân mày', evalResult.face_nmm_detail?.eyebrow],
                  ['Ánh mắt', evalResult.face_nmm_detail?.eye],
                  ['Khẩu hình miệng', evalResult.face_nmm_detail?.mouth],
                  ['Góc đầu 3D', evalResult.face_nmm_detail?.head_pose],
                ].map(([label, val]) => (
                  <span
                    key={label}
                    style={{
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      padding: '0.22rem 0.55rem',
                      borderRadius: 'var(--radius-pill)',
                      backgroundColor: (val || 0) >= 75 ? '#fef3c7' : '#fee2e2',
                      color: (val || 0) >= 75 ? '#92400e' : '#b91c1c',
                    }}
                  >
                    {label}: {val ?? 0}%
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Feedback List */}
          {Array.isArray(evalResult.feedback) && evalResult.feedback.length > 0 && (
            <div
              style={{
                backgroundColor: '#ffffff',
                padding: '0.85rem 1rem',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid #e2e8f0',
                marginBottom: userReplayUrl ? '0.9rem' : 0,
              }}
            >
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0f172a', marginBottom: '0.35rem' }}>
                Phân tích & Gợi ý cải thiện:
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.15rem', fontSize: '0.83rem', color: '#334155', lineHeight: 1.55 }}>
                {evalResult.feedback.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Side-by-side Replay Comparison */}
          {userReplayUrl && (
            <div
              style={{
                backgroundColor: '#ffffff',
                padding: '0.85rem',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid #e2e8f0',
              }}
            >
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0f172a', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <RotateCcw size={14} />
                <span>Xem lại đối chiếu (Video mẫu vs Lần thực hành vừa rồi)</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
                <video
                  src={sampleVideoSrc}
                  controls
                  loop
                  muted
                  playsInline
                  style={{ width: '100%', borderRadius: 'var(--radius-md)', backgroundColor: '#0f172a', aspectRatio: '16/10', objectFit: 'contain' }}
                />
                <video
                  src={userReplayUrl}
                  controls
                  loop
                  muted
                  playsInline
                  style={{ width: '100%', borderRadius: 'var(--radius-md)', backgroundColor: '#0f172a', aspectRatio: '16/10', objectFit: 'cover' }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
