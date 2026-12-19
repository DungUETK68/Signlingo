import React, { useState, useEffect, useRef, useCallback } from 'react';
import { getAllWords } from '../../data/wordsStore';
import { LEADERBOARD } from '../../data/mockData';
import { progressApi, AI_API_URL, resolveMediaUrl, resolveAngleVideoUrl, isNativePlatform } from '../../services/api';
import { startSkeletonTracking, stopSkeletonTracking, extract75Landmarks } from '../../services/skeletonTracker';
import CanvasSkeleton from '../CanvasSkeleton';
import VideoAngleSwitcher from '../VideoAngleSwitcher';
import UserAvatar from '../common/UserAvatar';
import confetti from 'canvas-confetti';
import { 
  Timer, 
  CheckCircle2, 
  XCircle, 
  Zap, 
  HelpCircle, 
  Trophy, 
  RotateCcw,
  Camera, 
  CameraOff, 
  RefreshCw, 
  Play, 
  ShieldAlert, 
  ChevronRight, 
  Sparkles,
  ArrowRight,
  Award
} from 'lucide-react';

export default function GamesView({ onStartPracticeWord, initialMode = 'quiz' }) {
  const [mode, setMode] = useState(initialMode); // 'quiz' | 'reflex' | 'leaderboard'
  const [leaderboardList, setLeaderboardList] = useState(() => LEADERBOARD);

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode);
    }
  }, [initialMode]);

  // Tải bảng xếp hạng người dùng thực tế từ NestJS Backend API
  useEffect(() => {
    let isMounted = true;
    const fetchLeaderboard = async () => {
      try {
        const data = await progressApi.getLeaderboard(20);
        if (isMounted && Array.isArray(data) && data.length > 0) {
          setLeaderboardList(data.map((u, i) => ({
            rank: u.rank || (i + 1),
            id: u.id,
            name: u.fullName || u.name,
            streak: u.streak || 1,
            xp: u.xp || 0,
            isMe: u.fullName === 'Nguyễn Văn Học' || u.isMe,
            league: u.league || 'Vàng'
          })));
        }
      } catch (e) {
        console.warn('Không thể tải leaderboard:', e);
      }
    };
    fetchLeaderboard();
    return () => { isMounted = false; };
  }, [mode]);

  // ==========================================
  // 1. TRÒ CHƠI ĐOÁN TỪ (DYNAMIC 5 QUESTIONS)
  // ==========================================
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [quizIdx, setQuizIdx] = useState(0);
  const [selectedOpt, setSelectedOpt] = useState(null);
  const [isAnswered, setIsAnswered] = useState(false);
  const [quizScore, setQuizScore] = useState(0);
  const [isQuizDone, setIsQuizDone] = useState(false);
  const [quizAngle, setQuizAngle] = useState('front');

  // Sinh ngẫu nhiên 5 câu hỏi từ video có sẵn trong kho từ vựng
  const initQuizRound = useCallback(() => {
    const all = getAllWords();
    // Lọc các từ có video mp4 hợp lệ
    const videoWords = all.filter(w => 
      w.word && w.videoFront && (
        w.videoFront.endsWith('.mp4') || 
        w.videoFront.includes('/vsl400_videos/') ||
        w.videoFront.startsWith('blob:') ||
        w.videoFront.startsWith('/uploads/')
      )
    );

    if (videoWords.length < 4) return;

    // Xáo trộn và chọn 5 từ làm câu hỏi
    const shuffled = [...videoWords].sort(() => 0.5 - Math.random());
    const selected = shuffled.slice(0, 5);

    const questions = selected.map((target, idx) => {
      // 3 phương án gây nhiễu
      const otherWords = videoWords
        .filter(w => w.word !== target.word)
        .sort(() => 0.5 - Math.random())
        .slice(0, 3)
        .map(w => w.word);

      // Trộn 4 đáp án
      const options = [target.word, ...otherWords].sort(() => 0.5 - Math.random());
      const correctIndex = options.indexOf(target.word);

      return {
        id: `q-${idx}-${Date.now()}`,
        targetWord: target,
        videoUrl: target.videoFront,
        options,
        correctIndex,
        explanation: `Chính xác! Đây là ký hiệu "${target.word}" chuẩn VSL. ${target.description || ''}`
      };
    });

    setQuizQuestions(questions);
    setQuizIdx(0);
    setSelectedOpt(null);
    setIsAnswered(false);
    setQuizScore(0);
    setIsQuizDone(false);
    setQuizAngle('front');
  }, []);

  // Khởi tạo vòng đoán từ khi mở màn hình
  useEffect(() => {
    initQuizRound();
  }, [initQuizRound]);

  const currentQuiz = quizQuestions[quizIdx];

  const handleAnswerQuiz = (idx) => {
    if (isAnswered || !currentQuiz) return;
    setSelectedOpt(idx);
    setIsAnswered(true);
    if (idx === currentQuiz.correctIndex) {
      setQuizScore(prev => prev + 100);
      confetti({ particleCount: 45, spread: 60 });
    }
  };

  const handleNextQuiz = () => {
    if (quizIdx < quizQuestions.length - 1) {
      setQuizIdx(prev => prev + 1);
      setSelectedOpt(null);
      setIsAnswered(false);
      setQuizAngle('front');
    } else {
      setIsQuizDone(true);
      confetti({ particleCount: 80, spread: 80 });
      progressApi.logPractice({
        wordSlug: 'video_quiz_challenge',
        wordName: 'Thử thách Đoán từ qua Video',
        score: Math.min(100, Math.round(((quizScore + (selectedOpt === currentQuiz.correctIndex ? 100 : 0)) / (quizQuestions.length * 100)) * 100)),
        isPassed: quizScore >= 300,
        mode: 'quiz',
        durationSeconds: 15,
      }).catch(() => {});
    }
  };

  // ==========================================
  // 2. THỬ THÁCH HÀNH ĐỘNG 5 GIÂY (1 CÂU / LƯỢT, ẨN VIDEO MẪU, CẮT CÂN BẰNG ĐẦU-CUỐI KHỚP VIDEO MẪU)
  // ==========================================
  // Camera & Tracking Refs
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraStatus, setCameraStatus] = useState('off'); // 'off' | 'requesting' | 'active' | 'error'
  const [cameraError, setCameraError] = useState(null);

  // Khung xương MediaPipe Holistic (đầy đủ thân trên + 2 bàn tay)
  const landmarksRef = useRef({
    poseLandmarks: null,
    leftHandLandmarks: null,
    rightHandLandmarks: null,
    realLandmarks: []
  });
  const recordedFramesRef = useRef([]);
  const captureStartTimeRef = useRef(0);
  const [badJoints, setBadJoints] = useState([]);
  const badJointsRef = useRef([]);

  // Lưu tạm video webcam 5s trong RAM để đối chiếu đoạn đã cắt sau khi chấm (không gửi/lưu server)
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const userBlobUrlRef = useRef(null);
  const [userRecordedVideoUrl, setUserRecordedVideoUrl] = useState(null);
  const [showCompareVideo, setShowCompareVideo] = useState(false);
  const compareUserVideoRef = useRef(null);

  // Trạng thái 1 câu thử thách 5 giây (chỉ chuyển tiếp khi người dùng chọn sang câu khác)
  const recentSlugsRef = useRef([]);
  const [currentReflex, setCurrentReflex] = useState(null);
  const currentReflexRef = useRef(null);
  const [reflexPhase, setReflexPhase] = useState('ready'); // 'ready' | 'playing' | 'evaluating' | 'question_result'
  const reflexPhaseRef = useRef('ready');
  const [reflexTimer, setReflexTimer] = useState(5);
  const [reflexScore, setReflexScore] = useState(0);
  const [reflexCompletedCount, setReflexCompletedCount] = useState(0);
  const [reflexPassedCount, setReflexPassedCount] = useState(0);
  const [currentRoundPass, setCurrentRoundPass] = useState(false);
  const [currentEvalResult, setCurrentEvalResult] = useState(null);
  const reflexIntervalRef = useRef(null);

  const clearRecordedVideoBlob = useCallback(() => {
    if (userBlobUrlRef.current) {
      URL.revokeObjectURL(userBlobUrlRef.current);
      userBlobUrlRef.current = null;
    }
    setUserRecordedVideoUrl(null);
    setShowCompareVideo(false);
  }, []);

  // Chọn ngẫu nhiên 1 từ vựng mới (tránh lặp lại các từ vừa làm gần đây)
  const pickRandomReflexWord = useCallback(() => {
    const all = getAllWords();
    const eligible = all.filter(w => w && w.word && w.word.trim().length > 0);
    if (eligible.length === 0) return null;

    const toSlug = (w) =>
      w.slug ||
      w.word
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .replace(/[^a-z0-9]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');

    const recentSet = new Set(recentSlugsRef.current);
    let pool = eligible.filter(w => !recentSet.has(toSlug(w)));
    if (pool.length === 0) {
      recentSlugsRef.current = [];
      pool = eligible;
    }

    const picked = pool[Math.floor(Math.random() * pool.length)];
    const slug = toSlug(picked);
    recentSlugsRef.current = [...recentSlugsRef.current.slice(-15), slug];

    return {
      id: `ref-${slug}-${Date.now()}`,
      word: picked.word,
      slug,
      topicLabel: picked.topicLabel || picked.category || 'Từ vựng VSL',
      tip: picked.description || picked.movement || 'Thực hiện động tác dứt khoát trước camera',
      videoFront: picked.videoFront || picked.videoUrl,
      wordObj: picked,
    };
  }, []);

  // Chuyển sang 1 câu mới (ở trạng thái sẵn sàng, không tự đếm ngược trước khi người dùng bấm Bắt đầu)
  const loadNextReflexQuestion = useCallback(() => {
    if (reflexIntervalRef.current) {
      clearInterval(reflexIntervalRef.current);
      reflexIntervalRef.current = null;
    }
    const nextWord = pickRandomReflexWord();
    currentReflexRef.current = nextWord;
    setCurrentReflex(nextWord);
    reflexPhaseRef.current = 'ready';
    setReflexPhase('ready');
    setReflexTimer(5);
    setCurrentRoundPass(false);
    setCurrentEvalResult(null);
    setBadJoints([]);
    badJointsRef.current = [];
    recordedFramesRef.current = [];
    clearRecordedVideoBlob();
  }, [pickRandomReflexWord, clearRecordedVideoBlob]);

  // Khởi động Camera ngay khi vào tab Reflex
  const startCamera = async () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }

    setCameraStatus('requesting');
    setCameraError(null);

    let stream = null;
    const isMobileCam = isNativePlatform() || (typeof window !== 'undefined' && window.innerWidth <= 768);
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: isMobileCam
          ? { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' }
          : { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false
      });
    } catch (e1) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (e2) {
        setCameraError(
          isNativePlatform()
            ? 'Không thể mở camera. Vui lòng cho phép quyền truy cập Camera cho ứng dụng Signlingo.'
            : 'Không thể mở camera. Vui lòng cho phép quyền truy cập webcam trên trình duyệt.'
        );
        setCameraStatus('error');
        return;
      }
    }

    if (stream) {
      streamRef.current = stream;
      setCameraStream(stream);
      setCameraStatus('active');
    }
  };

  const stopCamera = () => {
    if (reflexIntervalRef.current) {
      clearInterval(reflexIntervalRef.current);
      reflexIntervalRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {}
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStream(null);
    setCameraStatus('off');
    landmarksRef.current = {
      poseLandmarks: null,
      leftHandLandmarks: null,
      rightHandLandmarks: null,
      realLandmarks: []
    };
  };

  // Tự động bật camera khi chuyển sang tab Reflex và nạp 1 câu ngẫu nhiên
  useEffect(() => {
    if (mode === 'reflex') {
      loadNextReflexQuestion();
      startCamera();
    } else {
      stopCamera();
      clearRecordedVideoBlob();
    }
    return () => {
      stopCamera();
      clearRecordedVideoBlob();
    };
  }, [mode, loadNextReflexQuestion, clearRecordedVideoBlob]);

  // Gắn stream vào video element
  useEffect(() => {
    const videoEl = videoRef.current;
    if (videoEl && cameraStream) {
      videoEl.srcObject = cameraStream;
      videoEl.onloadedmetadata = () => {
        videoEl.play().catch(e => console.warn('Video play error:', e));
      };
    }
  }, [cameraStream]);

  // Khi xem đối chiếu đoạn video 5s đã cắt cân bằng đầu-cuối, lặp đúng khoảng [window_start_sec, window_end_sec]
  useEffect(() => {
    if (!showCompareVideo || !compareUserVideoRef.current || !currentEvalResult?.trimmed_info) return;
    const vid = compareUserVideoRef.current;
    const winStart = Number(currentEvalResult.trimmed_info.window_start_sec || 0);
    const winEnd = Number(currentEvalResult.trimmed_info.window_end_sec || 5);

    const seekToStart = () => {
      try {
        vid.currentTime = winStart;
        vid.play().catch(() => {});
      } catch (e) {}
    };

    const handleTimeUpdate = () => {
      if (vid.currentTime >= winEnd) {
        vid.currentTime = winStart;
      }
    };

    vid.addEventListener('loadedmetadata', seekToStart);
    vid.addEventListener('timeupdate', handleTimeUpdate);
    if (vid.readyState >= 1) {
      seekToStart();
    }

    return () => {
      vid.removeEventListener('loadedmetadata', seekToStart);
      vid.removeEventListener('timeupdate', handleTimeUpdate);
    };
  }, [showCompareVideo, userRecordedVideoUrl, currentEvalResult]);

  // Tích hợp MediaPipe Holistic qua Singleton Tracker toàn cục (0s độ trễ, đã warm-up)
  useEffect(() => {
    if (cameraStatus !== 'active' || !videoRef.current || mode !== 'reflex') return;

    const handleSkeletonResults = (results) => {
      // Cập nhật khung xương trực tiếp vào landmarksRef để CanvasSkeleton vẽ ngay
      landmarksRef.current.poseLandmarks = results.poseLandmarks || null;
      landmarksRef.current.leftHandLandmarks = results.leftHandLandmarks || null;
      landmarksRef.current.rightHandLandmarks = results.rightHandLandmarks || null;
      landmarksRef.current.realLandmarks = [];

      // Thu thập chuỗi 75 điểm mốc khi đang trong 5 giây thử thách
      if (reflexPhaseRef.current === 'playing') {
        const frame75 = extract75Landmarks(results);
        if (frame75) {
          recordedFramesRef.current.push(frame75);
        }
      }
    };

    startSkeletonTracking(videoRef.current, handleSkeletonResults);

    return () => {
      stopSkeletonTracking(handleSkeletonResults);
    };
  }, [cameraStatus, mode]);

  // Bắt đầu ghi 5 giây cho câu hỏi hiện tại
  const startFiveSecondCountdown = () => {
    if (cameraStatus !== 'active') {
      startCamera();
      return;
    }

    if (!currentReflexRef.current) {
      const nextWord = pickRandomReflexWord();
      currentReflexRef.current = nextWord;
      setCurrentReflex(nextWord);
    }

    if (reflexIntervalRef.current) {
      clearInterval(reflexIntervalRef.current);
      reflexIntervalRef.current = null;
    }

    clearRecordedVideoBlob();
    reflexPhaseRef.current = 'playing';
    setReflexPhase('playing');
    setReflexTimer(5);
    recordedFramesRef.current = [];
    captureStartTimeRef.current = Date.now();
    setBadJoints([]);
    badJointsRef.current = [];
    setCurrentEvalResult(null);

    // Ghi tạm video webcam 5s trong RAM để cho phép xem lại đúng đoạn đã cắt sau khi chấm
    try {
      const activeStream = streamRef.current;
      if (activeStream && typeof MediaRecorder !== 'undefined') {
        recordedChunksRef.current = [];
        let mimeType = 'video/webm;codecs=vp8';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          mimeType = MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
        }
        const recorder = new MediaRecorder(activeStream, mimeType ? { mimeType } : {});
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          if (recordedChunksRef.current.length > 0) {
            const blob = new Blob(recordedChunksRef.current, { type: mimeType || 'video/webm' });
            const url = URL.createObjectURL(blob);
            userBlobUrlRef.current = url;
            setUserRecordedVideoUrl(url);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start(100);
      }
    } catch (recErr) {
      console.warn('MediaRecorder notice trong Thử thách 5s:', recErr);
    }

    let sec = 5;
    reflexIntervalRef.current = setInterval(() => {
      sec -= 1;
      if (sec >= 0) {
        setReflexTimer(sec);
      }

      if (sec <= 0) {
        clearInterval(reflexIntervalRef.current);
        reflexIntervalRef.current = null;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          try {
            mediaRecorderRef.current.stop();
          } catch (e) {}
        }

        // Chấm điểm AI thực tế với cơ chế cắt cân bằng đầu-cuối theo độ dài video mẫu
        evaluateCurrentReflex();
      }
    }, 1000);
  };

  // Đánh giá cử chỉ 5s bằng AI thực tế (cắt đầu & cuối bằng nhau để khớp độ dài video mẫu)
  const evaluateCurrentReflex = async () => {
    reflexPhaseRef.current = 'evaluating';
    setReflexPhase('evaluating');

    const framesToSend = [...recordedFramesRef.current];
    const elapsedSec = captureStartTimeRef.current
      ? Math.max(1.0, Number(((Date.now() - captureStartTimeRef.current) / 1000).toFixed(2)))
      : 5.0;
    const targetWord = currentReflexRef.current || currentReflex || { word: 'Cảm ơn', slug: 'cam_on' };
    const wordSlug = targetWord.slug || (
      targetWord.word
        ? targetWord.word
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
            .replace(/Đ/g, 'd')
            .replace(/[^a-z0-9]/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '')
        : 'cam_on'
    );

    let evalData = null;

    try {
      // 1. Kiểm tra xem người dùng có thực sự giơ tay và làm cử chỉ trong 5s hay không
      let handFramesCount = 0;
      for (const f of framesToSend) {
        const hasHand = f.slice(33, 75).some(pt => pt[0] !== 0 || pt[1] !== 0);
        if (hasHand) handFramesCount++;
      }

      if (handFramesCount < 5 || framesToSend.length < 5) {
        evalData = {
          overall_score: 0,
          angle_score: 0,
          position_score: 0,
          passed: false,
          feedbacks: ['Không phát hiện cử chỉ tay hợp lệ trong 5 giây! Bạn cần đưa bàn tay vào khung hình và thực hiện ký hiệu rõ ràng.'],
          bad_joints: [1, 2, 3, 4],
        };
      } else {
        // 2. Gửi chuỗi frame 5 giây lên Backend FastAPI kèm cờ cắt cân bằng đầu-cuối khớp video mẫu
        const res = await fetch(`${AI_API_URL}/evaluate/${wordSlug}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            landmarks: framesToSend,
            trim_to_ref_duration: true,
            capture_duration_sec: elapsedSec,
          }),
        });

        if (res.ok) {
          evalData = await res.json();
        } else {
          const errText = await res.text().catch(() => '');
          throw new Error(errText || `HTTP ${res.status}`);
        }
      }
    } catch (err) {
      console.warn('Lỗi gọi API evaluate trong Thử thách 5s:', err);
      evalData = {
        overall_score: 0,
        angle_score: 0,
        position_score: 0,
        passed: false,
        feedbacks: ['Không thể kết nối máy chủ AI để đánh giá lúc này. Vui lòng kiểm tra kết nối và thử lại!'],
        bad_joints: [],
      };
    }

    const passed = Boolean(evalData?.passed);
    const finalScore = Math.round(evalData?.overall_score || 0);

    setCurrentRoundPass(passed);
    setCurrentEvalResult(evalData);
    setBadJoints(evalData?.bad_joints || []);
    badJointsRef.current = evalData?.bad_joints || [];
    setReflexCompletedCount(prev => prev + 1);

    if (passed) {
      setReflexPassedCount(prev => prev + 1);
      setReflexScore(prev => prev + 100);
      confetti({ particleCount: 65, spread: 70 });
    }

    // Ghi nhận kết quả Thử thách 5s về NestJS Backend (an toàn, không chặn UI nếu lỗi mạng)
    progressApi
      .logPractice({
        wordSlug,
        wordName: targetWord.word || 'Ký hiệu VSL',
        score: finalScore,
        isPassed: passed,
        badJoints: evalData?.bad_joints || [],
        mode: '5s_challenge',
        durationSeconds: 5,
      })
      .catch(() => {});

    reflexPhaseRef.current = 'question_result';
    setReflexPhase('question_result');
  };

  // Nút "Bắt đầu thử thách" hoặc "Thử lại câu này"
  const handleStartChallengeGame = () => {
    startFiveSecondCountdown();
  };

  // Nút "Sang câu khác" / "Đổi câu khác"
  const handleSwitchReflexWord = () => {
    loadNextReflexQuestion();
  };

  const activeReflex = currentReflex || {
    word: 'Cảm ơn',
    slug: 'cam_on',
    topicLabel: 'Chào hỏi & Giao tiếp',
    tip: 'Thực hiện động tác dứt khoát trước camera',
    videoFront: '/vsl400_videos/cam_on_front.mp4',
  };

  return (
    <div>
      {/* Mode Switcher - luôn nằm trên 1 hàng ngang */}
      <div className="subtabs-scroll-row" style={{ display: 'flex', gap: '0.45rem', marginBottom: '1.25rem', flexWrap: 'nowrap', overflowX: 'auto', paddingBottom: '2px' }}>
        <button
          className={`btn-pill btn-sm ${mode === 'quiz' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setMode('quiz')}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          <HelpCircle size={15} />
          <span>Đoán từ qua Video</span>
        </button>
        <button
          className={`btn-pill btn-sm ${mode === 'reflex' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setMode('reflex')}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          <Zap size={15} />
          <span>Thử thách 5s (Camera)</span>
        </button>
        <button
          className={`btn-pill btn-sm ${mode === 'leaderboard' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setMode('leaderboard')}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          <Trophy size={15} />
          <span>Xếp hạng</span>
        </button>
      </div>

      {/* ============================================================== */}
      {/* MODE 1: ĐOÁN TỪ QUA VIDEO (PHÁT NGẪU NHIÊN CÁC VIDEO CÓ SẴN)    */}
      {/* ============================================================== */}
      {mode === 'quiz' && currentQuiz && (
        !isQuizDone ? (
          <div className="mini-card" style={{ padding: '1.5rem' }}>
            {/* Header progress & status */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span style={{
                fontSize: '0.85rem',
                fontWeight: 800,
                color: '#0284c7',
                backgroundColor: '#e0f2fe',
                padding: '0.25rem 0.75rem',
                borderRadius: 'var(--radius-pill)'
              }}>
                Câu {quizIdx + 1} / {quizQuestions.length}
              </span>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.82rem',
                fontWeight: 700,
                color: '#16a34a',
                backgroundColor: '#dcfce7',
                padding: '0.25rem 0.75rem',
                borderRadius: 'var(--radius-pill)'
              }}>
                <Sparkles size={14} />
                <span>Điểm: {quizScore} XP</span>
              </div>
            </div>

            <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#1e293b', marginBottom: '1.15rem', textAlign: 'center', lineHeight: 1.4 }}>
              {currentQuiz.question}
            </h3>

            {/* Video preview - Tự động phát lặp lại không tiếng */}
            {(() => {
              const quizVideoSrc = resolveAngleVideoUrl(currentQuiz.targetWord, quizAngle, currentQuiz.videoUrl);
              return (
                <div style={{ marginBottom: '1.25rem' }}>
                  <div style={{
                    borderRadius: 'var(--radius-lg)',
                    overflow: 'hidden',
                    height: 320,
                    marginBottom: '0.6rem',
                    backgroundColor: '#0f172a',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1.5px solid var(--border-color)',
                    position: 'relative',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.06)'
                  }}>
                    <video
                      key={quizVideoSrc}
                      src={quizVideoSrc}
                      autoPlay
                      loop
                      muted
                      playsInline
                      style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                    />
                    <span style={{
                      position: 'absolute',
                      top: '0.6rem',
                      left: '0.6rem',
                      backgroundColor: 'rgba(15,23,42,0.8)',
                      color: 'white',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '0.2rem 0.6rem',
                      borderRadius: 'var(--radius-pill)'
                    }}>
                      🎥 Video Mẫu Chuẩn VSL
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <VideoAngleSwitcher angle={quizAngle} onChange={setQuizAngle} compact />
                  </div>
                </div>
              );
            })()}

            {/* 4 Big Option Buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
              {currentQuiz.options.map((opt, i) => {
                const isSelected = selectedOpt === i;
                const isCorrect = i === currentQuiz.correctIndex;
                let bg = '#ffffff';
                let border = 'var(--border-color)';
                let color = '#1e293b';

                if (isAnswered) {
                  if (isCorrect) {
                    bg = '#dcfce7';
                    border = '#22c55e';
                    color = '#15803d';
                  } else if (isSelected) {
                    bg = '#fee2e2';
                    border = '#ef4444';
                    color = '#b91c1c';
                  }
                }

                return (
                  <button
                    key={opt}
                    onClick={() => handleAnswerQuiz(i)}
                    disabled={isAnswered}
                    style={{
                      padding: '0.85rem 1rem',
                      borderRadius: 'var(--radius-lg)',
                      border: `2px solid ${border}`,
                      backgroundColor: bg,
                      color: color,
                      fontSize: '1rem',
                      fontWeight: 800,
                      cursor: isAnswered ? 'default' : 'pointer',
                      textAlign: 'center',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {/* Giải thích sau khi trả lời */}
            {isAnswered && (
              <div style={{
                padding: '0.85rem 1rem',
                marginBottom: '1rem',
                borderRadius: 'var(--radius-md)',
                backgroundColor: selectedOpt === currentQuiz.correctIndex ? '#f0fdf4' : '#fef2f2',
                border: `1.5px solid ${selectedOpt === currentQuiz.correctIndex ? '#bbf7d0' : '#fecaca'}`,
                fontSize: '0.88rem',
                color: selectedOpt === currentQuiz.correctIndex ? '#166534' : '#991b1b',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                {selectedOpt === currentQuiz.correctIndex ? (
                  <CheckCircle2 size={18} color="#16a34a" style={{ flexShrink: 0 }} />
                ) : (
                  <XCircle size={18} color="#dc2626" style={{ flexShrink: 0 }} />
                )}
                <span>{currentQuiz.explanation}</span>
              </div>
            )}

            {isAnswered && (
              <button
                className="btn-pill btn-green"
                style={{ width: '100%', padding: '0.85rem', fontSize: '1rem', fontWeight: 800 }}
                onClick={handleNextQuiz}
              >
                {quizIdx < quizQuestions.length - 1 ? `CÂU TIẾP THEO (${quizIdx + 2}/${quizQuestions.length})` : 'XEM KẾT QUẢ'}
              </button>
            )}
          </div>
        ) : (
          <div className="mini-card" style={{ textAlign: 'center', padding: '2.5rem 1.5rem' }}>
            <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>🎉</div>
            <h3 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#1e293b', marginBottom: '0.35rem' }}>
              Hoàn Thành Thử Thách Đoán Từ!
            </h3>
            <p style={{ fontSize: '0.92rem', color: '#64748b', marginBottom: '1.25rem' }}>
              Bạn đã trả lời đúng <strong>{quizScore / 100} / {quizQuestions.length}</strong> câu hỏi.
            </p>
            <div style={{ fontSize: '2.2rem', fontWeight: 900, color: '#0284c7', marginBottom: '1.5rem' }}>
              +{quizScore} XP
            </div>
            <button className="btn-pill btn-primary" onClick={initQuizRound}>
              <RotateCcw size={16} />
              <span>Chơi lại lượt mới (Video ngẫu nhiên khác)</span>
            </button>
          </div>
        )
      )}

      {/* ============================================================== */}
      {/* MODE 2: THỬ THÁCH 5 GIÂY (1 CÂU / LƯỢT, ẨN VIDEO MẪU)          */}
      {/* ============================================================== */}
      {mode === 'reflex' && (
        <div className="mini-card" style={{ padding: '1.5rem', textAlign: 'center' }}>
          {/* Header & Trạng thái Camera */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.85rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#0284c7', textTransform: 'uppercase' }}>
                ⚡ THỬ THÁCH HÀNH ĐỘNG 5 GIÂY
              </span>
              <span style={{
                fontSize: '0.76rem',
                fontWeight: 700,
                backgroundColor: '#e0f2fe',
                color: '#0369a1',
                padding: '0.2rem 0.6rem',
                borderRadius: 'var(--radius-pill)'
              }}>
                Ẩn video mẫu • 1 câu/lượt
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              {reflexCompletedCount > 0 && (
                <span style={{
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  color: '#475569',
                  backgroundColor: '#f1f5f9',
                  padding: '0.2rem 0.6rem',
                  borderRadius: 'var(--radius-pill)'
                }}>
                  Đạt: {reflexPassedCount}/{reflexCompletedCount}
                </span>
              )}

              <span style={{
                fontSize: '0.8rem',
                fontWeight: 800,
                color: '#16a34a',
                backgroundColor: '#dcfce7',
                padding: '0.2rem 0.6rem',
                borderRadius: 'var(--radius-pill)'
              }}>
                {reflexScore} XP
              </span>

              <button
                className={`btn-pill btn-sm ${cameraStatus === 'active' ? 'btn-secondary' : 'btn-primary'}`}
                style={{ padding: '0.2rem 0.6rem', fontSize: '0.75rem' }}
                onClick={cameraStatus === 'active' ? stopCamera : startCamera}
              >
                {cameraStatus === 'active' ? <CameraOff size={13} /> : <Camera size={13} />}
                <span>{cameraStatus === 'active' ? 'Tắt Cam' : 'Bật Cam'}</span>
              </button>
            </div>
          </div>

          {/* KHUNG TỪ KHÓA MỤC TIÊU CỦA LƯỢT HIỆN TẠI (LUÔN HIỂN THỊ, ẨN VIDEO MẪU) */}
          <div style={{
            backgroundColor: '#f0f9ff',
            border: '2px dashed #0284c7',
            borderRadius: 'var(--radius-xl)',
            padding: '1.1rem 1rem',
            marginBottom: '1rem',
            animation: 'fadeIn 0.2s ease-out'
          }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#0284c7', letterSpacing: 0.5 }}>
              HÃY THỰC HIỆN KÝ HIỆU TRONG 5 GIÂY ({activeReflex.topicLabel}):
            </div>
            <div style={{ fontSize: '2.35rem', fontWeight: 900, color: '#0f172a', margin: '0.2rem 0' }}>
              &ldquo;{activeReflex.word}&rdquo;
            </div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
              Video mẫu đã được ẩn • Thực hiện ký hiệu rõ ràng ở khoảng giữa 5 giây để AI cắt khớp đúng độ dài video mẫu và chấm điểm.
            </div>
          </div>

          {/* KHUNG CAMERA WEBCAM & LƯỚI KHỚP XƯƠNG (CÓ SẴN NGAY TỪ ĐẦU) */}
          <div style={{
            position: 'relative',
            borderRadius: 'var(--radius-xl)',
            overflow: 'hidden',
            aspectRatio: '16/10',
            backgroundColor: '#0f172a',
            marginBottom: '1.25rem',
            boxShadow: 'var(--card-shadow)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            {/* Live Camera Video (Mirrored) */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: 'scaleX(-1)',
                display: cameraStatus === 'active' ? 'block' : 'none'
              }}
            />

            {/* Canvas Skeleton Overlay hiển thị toàn bộ khung xương & 2 bàn tay chuẩn AI */}
            {cameraStatus === 'active' && (
              <div style={{
                position: 'absolute',
                inset: 0,
                transform: 'scaleX(-1)'
              }}>
                <CanvasSkeleton
                  width={640}
                  height={480}
                  isRecording={reflexPhase === 'playing'}
                  showGuides={true}
                  landmarksRef={landmarksRef}
                  badJoints={badJoints}
                />
              </div>
            )}

            {/* Overlay AI Đang Đánh Giá Khớp Xương */}
            {reflexPhase === 'evaluating' && (
              <div style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.8)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                zIndex: 30
              }}>
                <Sparkles size={40} color="#38bdf8" style={{ animation: 'spin 1.5s linear infinite' }} />
                <div style={{ fontSize: '1.15rem', fontWeight: 900, marginTop: '0.85rem' }}>
                  AI đang cắt khớp độ dài &amp; chấm điểm...
                </div>
                <div style={{ fontSize: '0.82rem', color: '#94a3b8', marginTop: '0.25rem' }}>
                  Cắt cân bằng đầu &amp; cuối đoạn 5 giây bằng độ dài video mẫu rồi đối chiếu FastDTW
                </div>
              </div>
            )}

            {/* ĐỒNG HỒ ĐẾM NGƯỢC 5S KHỔ LỚN KHI ĐANG THỰC HIỆN THỬ THÁCH */}
            {reflexPhase === 'playing' && (
              <div style={{
                position: 'absolute',
                top: '1rem',
                right: '1rem',
                backgroundColor: reflexTimer <= 2 ? 'rgba(239, 68, 68, 0.9)' : 'rgba(2, 132, 199, 0.9)',
                color: 'white',
                padding: '0.5rem 1rem',
                borderRadius: 'var(--radius-pill)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
                zIndex: 25,
                animation: 'pulseNode 1s infinite'
              }}>
                <Timer size={20} />
                <span style={{ fontSize: '1.6rem', fontWeight: 900 }}>{reflexTimer}s</span>
              </div>
            )}

            {/* Trạng thái chưa ấn bắt đầu thử thách */}
            {reflexPhase === 'ready' && cameraStatus === 'active' && (
              <div style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.55)',
                backdropFilter: 'blur(3px)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1.5rem',
                zIndex: 20
              }}>
                <div style={{
                  width: 56,
                  height: 56,
                  borderRadius: '50%',
                  backgroundColor: '#0284c7',
                  color: 'white',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '0.75rem'
                }}>
                  <Zap size={28} />
                </div>
                <h4 style={{ color: 'white', fontSize: '1.22rem', fontWeight: 800, marginBottom: '0.4rem' }}>
                  Sẵn sàng thử thách từ &ldquo;{activeReflex.word}&rdquo;?
                </h4>
                <p style={{ color: '#cbd5e1', fontSize: '0.84rem', maxWidth: 460, marginBottom: '1.25rem', lineHeight: 1.45 }}>
                  Mỗi lượt thực hiện <strong>1 ký hiệu</strong> trong <strong>5 giây</strong> không hiện video mẫu. Sau khi hết giờ, AI tự cắt cân bằng đầu &amp; cuối về đúng độ dài video mẫu để chấm điểm chính xác!
                </p>
                <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    className="btn-pill btn-green"
                    style={{ padding: '0.82rem 1.75rem', fontSize: '1rem', fontWeight: 800, gap: '0.45rem' }}
                    onClick={handleStartChallengeGame}
                  >
                    <Play size={19} fill="white" />
                    <span>BẮT ĐẦU (5 GIÂY)</span>
                  </button>
                  <button
                    className="btn-pill btn-secondary"
                    style={{ padding: '0.82rem 1.25rem', fontSize: '0.9rem', fontWeight: 700, gap: '0.4rem', backgroundColor: 'rgba(255,255,255,0.92)' }}
                    onClick={handleSwitchReflexWord}
                  >
                    <RefreshCw size={16} />
                    <span>Đổi câu khác</span>
                  </button>
                </div>
              </div>
            )}

            {/* Trạng thái Camera đang tắt */}
            {cameraStatus === 'off' && (
              <div style={{ color: 'white', padding: '1.5rem', textAlign: 'center', zIndex: 10 }}>
                <Camera size={40} color="#38bdf8" style={{ margin: '0 auto 0.75rem auto' }} />
                <div style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '0.4rem' }}>
                  Camera đang tắt
                </div>
                <p style={{ fontSize: '0.82rem', color: '#94a3b8', marginBottom: '1rem' }}>
                  Bật camera để AI quét và hiển thị khung xương thời gian thực.
                </p>
                <button className="btn-pill btn-primary btn-sm" onClick={startCamera}>
                  Bật Camera Ngay
                </button>
              </div>
            )}

            {/* Trạng thái Camera lỗi */}
            {cameraStatus === 'error' && (
              <div style={{ color: 'white', padding: '1.5rem', textAlign: 'center', zIndex: 10 }}>
                <ShieldAlert size={36} color="#ef4444" style={{ margin: '0 auto 0.5rem auto' }} />
                <div style={{ fontSize: '0.85rem', color: '#fca5a5', marginBottom: '0.75rem' }}>
                  {cameraError}
                </div>
                <button className="btn-pill btn-primary btn-sm" onClick={startCamera}>
                  Thử lại
                </button>
              </div>
            )}

            {/* Badge hiển thị nhận diện khung xương góc dưới */}
            {cameraStatus === 'active' && reflexPhase !== 'ready' && (
              <div style={{
                position: 'absolute',
                bottom: '0.75rem',
                left: '0.75rem',
                backgroundColor: 'rgba(15, 23, 42, 0.75)',
                color: '#ffffff',
                padding: '0.25rem 0.65rem',
                borderRadius: 'var(--radius-pill)',
                fontSize: '0.72rem',
                fontWeight: 700,
                backdropFilter: 'blur(6px)',
                zIndex: 10
              }}>
                {landmarksRef.current?.poseLandmarks || landmarksRef.current?.rightHandLandmarks || landmarksRef.current?.leftHandLandmarks
                  ? '🟢 Khung xương AI đang tracking'
                  : '🟡 Đang quét khung người và bàn tay...'}
              </div>
            )}
          </div>

          {/* KẾT QUẢ ĐÁNH GIÁ AI CHO CÂU HIỆN TẠI */}
          {reflexPhase === 'question_result' && (
            <div style={{
              padding: '1.25rem 1.4rem',
              borderRadius: 'var(--radius-lg)',
              backgroundColor: currentRoundPass ? '#f0fdf4' : '#fef2f2',
              border: '1.5px solid',
              borderColor: currentRoundPass ? '#86efac' : '#fca5a5',
              color: currentRoundPass ? '#15803d' : '#b91c1c',
              marginBottom: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.55rem',
              animation: 'fadeIn 0.2s ease-out'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.08rem', fontWeight: 900 }}>
                {currentRoundPass ? (
                  <>
                    <CheckCircle2 size={24} color="#16a34a" />
                    <span>CHÍNH XÁC! ĐẠT CHUẨN KÝ HIỆU (+100 XP)</span>
                  </>
                ) : (
                  <>
                    <XCircle size={24} color="#dc2626" />
                    <span>CHƯA ĐẠT! CỬ CHỈ CHƯA CHUẨN (CẦN ≥ 80 ĐIỂM)</span>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '0.6rem', fontSize: '0.88rem', fontWeight: 700 }}>
                <span>Ký hiệu: <strong style={{ color: '#0f172a' }}>&ldquo;{activeReflex.word}&rdquo;</strong></span>
                <span style={{
                  padding: '0.18rem 0.65rem',
                  borderRadius: 'var(--radius-pill)',
                  backgroundColor: currentRoundPass ? '#dcfce7' : '#fee2e2',
                  color: currentRoundPass ? '#15803d' : '#b91c1c',
                  fontWeight: 900
                }}>
                  Điểm AI: {currentEvalResult ? Math.round(currentEvalResult.overall_score || 0) : 0}/100
                </span>
                {typeof currentEvalResult?.angle_score === 'number' && (
                  <span style={{ padding: '0.16rem 0.55rem', borderRadius: 'var(--radius-pill)', backgroundColor: '#ffffff', color: '#334155', fontSize: '0.78rem', border: '1px solid #e2e8f0' }}>
                    Hình tay: {Math.round(currentEvalResult.angle_score)}%
                  </span>
                )}
                {typeof currentEvalResult?.position_score === 'number' && (
                  <span style={{ padding: '0.16rem 0.55rem', borderRadius: 'var(--radius-pill)', backgroundColor: '#ffffff', color: '#334155', fontSize: '0.78rem', border: '1px solid #e2e8f0' }}>
                    Vị trí &amp; Quỹ đạo: {Math.round(currentEvalResult.position_score)}%
                  </span>
                )}
              </div>

              {currentEvalResult?.trimmed_info?.applied && (
                <div style={{
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  color: '#0369a1',
                  backgroundColor: '#e0f2fe',
                  padding: '0.25rem 0.7rem',
                  borderRadius: 'var(--radius-pill)'
                }}>
                  ✂️ Đã cắt cân bằng đầu &amp; cuối: {currentEvalResult.trimmed_info.capture_duration_sec}s → {currentEvalResult.trimmed_info.ref_duration_sec}s khớp video mẫu (bỏ {currentEvalResult.trimmed_info.trim_each_side_sec}s đầu &amp; {currentEvalResult.trimmed_info.trim_each_side_sec}s cuối)
                </div>
              )}

              {currentEvalResult?.feedbacks?.length > 0 && (
                <div style={{ fontSize: '0.84rem', color: '#475569', fontWeight: 600, maxWidth: 560, textAlign: 'center', lineHeight: 1.45 }}>
                  💡 {currentEvalResult.feedbacks.join(' · ')}
                </div>
              )}

              {/* Tùy chọn mở xem video mẫu & đoạn đã cắt đối chiếu SAU KHI đã chấm xong */}
              {activeReflex.videoFront && (
                <button
                  type="button"
                  className="btn-pill btn-secondary btn-sm"
                  onClick={() => setShowCompareVideo(prev => !prev)}
                  style={{ marginTop: '0.25rem', fontSize: '0.78rem', fontWeight: 700 }}
                >
                  <Play size={13} />
                  <span>{showCompareVideo ? 'Ẩn video đối chiếu' : 'Xem video mẫu & đoạn đã cắt đối chiếu'}</span>
                </button>
              )}

              {showCompareVideo && (
                <div style={{
                  width: '100%',
                  display: 'grid',
                  gridTemplateColumns: userRecordedVideoUrl ? 'repeat(auto-fit, minmax(220px, 1fr))' : '1fr',
                  gap: '0.75rem',
                  marginTop: '0.5rem',
                  textAlign: 'left'
                }}>
                  <div style={{ backgroundColor: '#0f172a', borderRadius: '12px', overflow: 'hidden', border: '1px solid #cbd5e1' }}>
                    <div style={{ padding: '0.35rem 0.65rem', fontSize: '0.74rem', fontWeight: 800, color: '#38bdf8', backgroundColor: '#1e293b' }}>
                      Video mẫu chuẩn: &ldquo;{activeReflex.word}&rdquo;
                    </div>
                    <video
                      key={activeReflex.videoFront}
                      src={resolveAngleVideoUrl(activeReflex.wordObj || activeReflex, 'front')}
                      controls
                      autoPlay
                      loop
                      muted
                      playsInline
                      style={{ width: '100%', aspectRatio: '16/10', objectFit: 'contain', display: 'block' }}
                    />
                  </div>

                  {userRecordedVideoUrl && (
                    <div style={{ backgroundColor: '#0f172a', borderRadius: '12px', overflow: 'hidden', border: '1px solid #cbd5e1' }}>
                      <div style={{ padding: '0.35rem 0.65rem', fontSize: '0.74rem', fontWeight: 800, color: '#4ade80', backgroundColor: '#1e293b' }}>
                        Đoạn 5s của bạn (đã cắt {currentEvalResult?.trimmed_info?.window_start_sec ?? 0}s–{currentEvalResult?.trimmed_info?.window_end_sec ?? 5}s)
                      </div>
                      <video
                        ref={compareUserVideoRef}
                        src={userRecordedVideoUrl}
                        controls
                        autoPlay
                        muted
                        playsInline
                        style={{ width: '100%', aspectRatio: '16/10', objectFit: 'cover', transform: 'scaleX(-1)', display: 'block' }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* NÚT THAO TÁC SAU KHI CHẤM XONG (CHỈ CHUYỂN KHI NGƯỜI DÙNG CHỌN SANG CÂU KHÁC) */}
          {reflexPhase === 'question_result' && (
            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button
                className="btn-pill btn-secondary"
                style={{ minWidth: 175, padding: '0.82rem 1.4rem', fontWeight: 800, fontSize: '0.92rem' }}
                onClick={handleStartChallengeGame}
              >
                <RotateCcw size={16} />
                <span>Thử lại câu này</span>
              </button>
              <button
                className="btn-pill btn-primary"
                style={{ minWidth: 205, padding: '0.82rem 1.65rem', fontWeight: 800, fontSize: '0.95rem' }}
                onClick={handleSwitchReflexWord}
              >
                <span>Sang câu khác</span>
                <ChevronRight size={18} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODE 3: BẢNG XẾP HẠNG                                          */}
      {/* ============================================================== */}
      {mode === 'leaderboard' && (
        <div className="mini-card" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', paddingBottom: '0.75rem', borderBottom: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Trophy size={20} color="#f59e0b" />
              <div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>
                  Bảng Xếp Hạng Điểm Tuần
                </h3>
                <p style={{ fontSize: '0.78rem', color: '#64748b', margin: '0.15rem 0 0 0' }}>
                  Thi đua tích lũy XP từ bài tập, đoán từ và thử thách camera VSL
                </p>
              </div>
            </div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0284c7', backgroundColor: '#e0f2fe', padding: '0.2rem 0.65rem', borderRadius: 'var(--radius-pill)' }}>
              Top 20 học viên
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {leaderboardList.map((u, i) => (
              <div
                key={u.id || u.rank || i}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.65rem 0.85rem',
                  borderRadius: 'var(--radius-lg)',
                  backgroundColor: u.isMe ? '#f0f9ff' : 'transparent',
                  border: u.isMe ? '1.5px solid #bae6fd' : '1px solid transparent'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <span style={{ fontWeight: 800, color: '#64748b', width: 16 }}>{i + 1}</span>
                  <UserAvatar name={u.name || 'Học viên'} size={36} border="1.5px solid #bae6fd" />
                  <div>
                    <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#1e293b' }}>{u.name}</div>
                    <div style={{ fontSize: '0.75rem', color: '#64748b' }}>🔥 {u.streak} ngày</div>
                  </div>
                </div>
                <div style={{ fontWeight: 900, color: '#0284c7' }}>{u.xp} XP</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
