import React, { useState, useEffect, useRef } from 'react';
import Sidebar from './components/Sidebar';
import RightSidebar from './components/RightSidebar';
import MobileTopBar from './components/MobileTopBar';
import MobileBottomNav from './components/MobileBottomNav';
import MobileDrawer from './components/MobileDrawer';
import PersonalizedPathView from './components/LearningPath/PersonalizedPathView';
import LearningPathView from './components/LearningPath/LearningPathView';
import GrammarView from './components/Grammar/GrammarView';
import DictionaryView from './components/Dictionary/DictionaryView';
import DictionaryV2View from './components/DictionaryV2/DictionaryV2View';
import AIStudioV2View from './components/DictionaryV2/AIStudioV2View';
import SentencesView from './components/Sentences/SentencesView';
import AIStudioView from './components/AIStudio/AIStudioView';
import GamesView from './components/Games/GamesView';
import ReviewView from './components/Review/ReviewView';
import DashboardView from './components/Dashboard/DashboardView';
import AdminView from './components/Admin/AdminView';
import ContributionsView from './components/Contributions/ContributionsView';
import CommunityView from './components/Community/CommunityView';
import AuthModal from './components/AuthModal';
import LandingView from './components/Landing/LandingView';
import { getUserProfile, saveUserProfile } from './data/personalizedStore';
import { getStoredToken, authApi } from './services/api';
import { preloadSkeletonTracker } from './services/skeletonTracker';
import { initNativeMobileUI, registerAndroidBackButton, exitNativeApp } from './services/platform';

export default function App() {
  const [activeTab, setActiveTab] = useState('personalized');
  const [previousTab, setPreviousTab] = useState('personalized');
  const [gamesMode, setGamesMode] = useState('quiz');
  const [practiceTargetWord, setPracticeTargetWord] = useState('Cảm ơn');
  const [practiceV2Target, setPracticeV2Target] = useState(null);
  const [selectedLearningLesson, setSelectedLearningLesson] = useState(null);
  const [selectedLearningTopic, setSelectedLearningTopic] = useState(null);
  const [selectedSentenceId, setSelectedSentenceId] = useState(null);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [forceOnboarding, setForceOnboarding] = useState(false);
  const [userProfile, setUserProfile] = useState(() => getUserProfile());
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [mobileExitToast, setMobileExitToast] = useState('');
  const lastBackPressRef = useRef(0);

  // 0.0 Khởi tạo giao diện Android Native (StatusBar, SplashScreen, Safe Area)
  useEffect(() => {
    initNativeMobileUI();
  }, []);

  // 0.1 Xử lý nút Back vật lý / cử chỉ vuốt quay lại trên điện thoại Android
  useEffect(() => {
    const unsubscribe = registerAndroidBackButton(() => {
      if (isMobileDrawerOpen) {
        setIsMobileDrawerOpen(false);
        return;
      }

      if (isAuthOpen) {
        setIsAuthOpen(false);
        return;
      }

      if (isAuthenticated) {
        if (activeTab === 'practice-v2') {
          setActiveTab('dictionary-v2');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        if (activeTab === 'practice') {
          setActiveTab(previousTab || 'personalized');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        if (activeTab !== 'personalized') {
          setActiveTab('personalized');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
      }

      // Ở màn hình gốc: bấm Back 2 lần trong 2 giây để thoát app an toàn
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        exitNativeApp();
      } else {
        lastBackPressRef.current = now;
        setMobileExitToast('Bấm quay lại lần nữa để thoát Signlingo');
        setTimeout(() => {
          setMobileExitToast('');
        }, 2000);
      }
    });

    return unsubscribe;
  }, [isMobileDrawerOpen, isAuthOpen, isAuthenticated, activeTab, previousTab]);

  // 0. Khởi động & làm ấm nhận diện khung xương AI ngay khi truy cập website (0s delay khi vào camera)
  useEffect(() => {
    const timer = setTimeout(() => {
      preloadSkeletonTracker().catch(e => console.warn('Preload skeleton notice:', e));
    }, 150);
    return () => clearTimeout(timer);
  }, []);

  // 1. Kiểm tra Token JWT & Xác thực người dùng tự động khi tải web
  useEffect(() => {
    const checkAuthStatus = async () => {
      const token = getStoredToken();
      if (!token) {
        setIsAuthenticated(false);
        setIsAuthOpen(false);
        setIsCheckingAuth(false);
        return;
      }

      try {
        const user = await authApi.getMe();
        if (user && user.id) {
          const profile = {
            id: user.id,
            name: user.fullName || 'Học viên Signlingo',
            email: user.email,
            role: user.role === 'ADMIN' ? 'Quản trị viên' : 'Học viên chăm chỉ',
            isAdmin: user.role === 'ADMIN',
            learningLevel: user.learningLevel || 'beginner',
            dailyGoalMinutes: user.dailyGoalMinutes || 15,
            priorityTopic: user.priorityTopic || 'greeting',
            streakDays: user.streak || 1,
            totalXp: user.xp || 0,
            hearts: user.hearts ?? 5,
            gems: user.gems ?? 100,
            isLoggedIn: true,
            hasCompletedOnboarding: true,
          };
          setUserProfile(profile);
          saveUserProfile(profile);
          setIsAuthenticated(true);
          setIsAuthOpen(false);
        } else {
          // Token không hợp lệ hoặc hết hạn -> xóa token và đưa về trang giới thiệu
          authApi.logout();
          setIsAuthenticated(false);
          setIsAuthOpen(false);
        }
      } catch (err) {
        console.warn('Lỗi kết nối kiểm tra tài khoản từ Backend:', err);
        const current = getUserProfile();
        if (current && current.isLoggedIn && token) {
          setIsAuthenticated(true);
          setIsAuthOpen(false);
        } else {
          setIsAuthenticated(false);
          setIsAuthOpen(false);
        }
      } finally {
        setIsCheckingAuth(false);
      }
    };

    checkAuthStatus();
  }, []);

  // 2. Phân quyền Quản trị viên & Tự động bảo vệ điều hướng tab Quản trị
  const isAdmin = !!(userProfile?.isAdmin || userProfile?.role === 'Quản trị viên');

  useEffect(() => {
    if (activeTab === 'admin' && !isAdmin) {
      setActiveTab('personalized');
    }
  }, [activeTab, isAdmin]);

  const handleStartPracticeWord = (wordName) => {
    setPreviousTab(activeTab === 'practice' ? 'personalized' : activeTab);
    setPracticeTargetWord(wordName);
    setActiveTab('practice');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartPracticeV2 = (concept, variant = null) => {
    setPreviousTab('dictionary-v2');
    setPracticeV2Target({ concept, variant });
    setActiveTab('practice-v2');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackFromPractice = () => {
    setActiveTab(previousTab || 'personalized');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenLesson = (lesson, topic) => {
    setSelectedLearningLesson(lesson);
    setSelectedLearningTopic(topic);
    setActiveTab('learning');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenLessonFromReview = handleOpenLesson;

  const handleOpenAuthForSurvey = () => {
    setAuthMode('login');
    setForceOnboarding(true);
    setIsAuthOpen(true);
  };

  const handleOpenAuthGeneral = (mode = 'login') => {
    setAuthMode(mode);
    setForceOnboarding(false);
    setIsAuthOpen(true);
  };

  // Đăng xuất: xóa JWT token, chuyển về trang Landing
  const handleLogout = () => {
    authApi.logout();
    const guestProfile = {
      ...userProfile,
      isLoggedIn: false,
    };
    saveUserProfile(guestProfile);
    setUserProfile(guestProfile);
    setIsAuthenticated(false);
    setForceOnboarding(false);
    setIsAuthOpen(false);
  };

  // Màn hình loading nhẹ khi kiểm tra auth token
  if (isCheckingAuth) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#f8fafc',
        gap: '1rem',
      }}>
        <div style={{
          width: 52,
          height: 52,
          borderRadius: '16px',
          background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#fff',
          boxShadow: '0 8px 24px rgba(2, 132, 199, 0.25)',
          fontSize: '1.5rem',
        }}>
          ✨
        </div>
        <div style={{ fontSize: '1rem', fontWeight: 800, color: '#0284c7' }}>
          Đang tải Signlingo AI...
        </div>
      </div>
    );
  }

  // 1. Khi chưa đăng nhập: Hiển thị Trang Giới Thiệu (Landing Page) kèm Modal Đăng nhập / Đăng ký
  if (!isAuthenticated) {
    return (
      <>
        <LandingView
          onOpenAuth={(mode = 'login') => {
            setAuthMode(mode);
            setForceOnboarding(false);
            setIsAuthOpen(true);
          }}
        />
        <AuthModal
          isOpen={isAuthOpen}
          initialMode={authMode}
          forceOnboarding={forceOnboarding}
          onClose={() => setIsAuthOpen(false)}
          onLoginSuccess={(newUserData) => {
            setUserProfile(newUserData);
            setIsAuthenticated(true);
            setIsAuthOpen(false);
            setActiveTab('personalized');
          }}
        />
        {mobileExitToast && (
          <div className="native-exit-toast">{mobileExitToast}</div>
        )}
      </>
    );
  }

  const handleSelectTab = (tab, options = null) => {
    if (tab === 'admin' && !isAdmin) return;
    if (activeTab !== 'practice') setPreviousTab(activeTab);

    if (tab === 'games') {
      if (typeof options === 'string') {
        setGamesMode(options);
      } else if (options && typeof options === 'object' && options.mode) {
        setGamesMode(options.mode);
      } else {
        setGamesMode('quiz');
      }
    }

    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 2. Khi đã đăng nhập: Hiển thị Giao diện học tập chính (Duo Layout)
  return (
    <>
      {/* 0. Mobile Top Bar (Hiện trên màn hình <= 768px: Menu, Brand, Stats & Avatar/Logout) */}
      <MobileTopBar
        userProfile={userProfile}
        onOpenDrawer={() => setIsMobileDrawerOpen(true)}
        onSelectTab={handleSelectTab}
        onLogout={handleLogout}
      />

      {/* 1. Mobile Slide-over Drawer (Hiển thị toàn bộ 10 tabs khi bấm Hamburger trên điện thoại) */}
      <MobileDrawer
        isOpen={isMobileDrawerOpen}
        onClose={() => setIsMobileDrawerOpen(false)}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        userProfile={userProfile}
        isAdmin={isAdmin}
        onLogout={handleLogout}
      />

      <div className="duo-layout">
        {/* 1. Left Navigation Sidebar (Duolingo Style - Tự ẩn trên Mobile, hiện trên Máy tính) */}
        <Sidebar
          activeTab={activeTab}
          isAdmin={isAdmin}
          onSelectTab={handleSelectTab}
        />

        {/* 2. Main Center Content */}
        <main className="center-content">
        {/* TAB 1: LỘ TRÌNH CÁ NHÂN HÓA THEO KHẢ NĂNG (AI ADAPTIVE PATH) */}
        {activeTab === 'personalized' && (
          <PersonalizedPathView
            onStartPracticeWord={handleStartPracticeWord}
            onOpenSurvey={handleOpenAuthForSurvey}
            onOpenLesson={(lesson, stage) => {
              setSelectedLearningLesson({
                ...lesson,
                id: lesson.id || (lesson.slug ? `vsl-${lesson.slug}` : undefined),
                wordId: lesson.wordId || (lesson.slug ? `vsl-${lesson.slug}` : undefined),
                word: lesson.word || lesson.title,
                title: lesson.word || lesson.title,
                slug: lesson.slug,
                videoUrl: lesson.videoUrl,
                videoSideUrl: lesson.videoSideUrl,
                description: lesson.description || lesson.desc,
                duration: lesson.duration,
                level: lesson.level,
                completed: lesson.completed,
                score: lesson.score
              });
              setSelectedLearningTopic({
                id: stage.id,
                title: stage.title,
                level: stage.level || stage.subtitle,
                lessons: stage.lessons
              });
              setActiveTab('learning');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenSentenceDetail={(sentenceId) => {
              setSelectedSentenceId(sentenceId);
              setActiveTab('sentences');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenGrammar={() => {
              setActiveTab('grammar');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {/* TAB 2: LỘ TRÌNH CHUẨN KHOA HỌC (12 CHUYÊN ĐỀ 400 TỪ) */}
        {activeTab === 'learning' && (
          <LearningPathView 
            onStartPracticeWord={handleStartPracticeWord}
            initialLesson={selectedLearningLesson}
            initialTopic={selectedLearningTopic}
            onClearInitialLesson={() => {
              setSelectedLearningLesson(null);
              setSelectedLearningTopic(null);
            }}
            onOpenSentenceDetail={(sentenceId) => {
              setSelectedSentenceId(sentenceId);
              setActiveTab('sentences');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenGrammar={() => {
              setActiveTab('grammar');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {/* TAB 2.5: NGỮ PHÁP VSL */}
        {activeTab === 'grammar' && (
          <GrammarView
            onSelectTab={handleSelectTab}
            onOpenSentenceDetail={(sentenceId) => {
              setSelectedSentenceId(sentenceId);
              setActiveTab('sentences');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {/* TAB 3: TỪ ĐIỂN VSL */}
        {activeTab === 'dictionary' && (
          <DictionaryView 
            onStartPracticeWord={handleStartPracticeWord} 
            onOpenLesson={handleOpenLesson}
          />
        )}

        {/* TAB 3.2: TỪ ĐIỂN MỞ RỘNG DANHMUCNNKH (3.324 TỪ / 4.364 VIDEO - THUẬT TOÁN V2) */}
        {activeTab === 'dictionary-v2' && (
          <DictionaryV2View
            onStartPracticeV2={handleStartPracticeV2}
          />
        )}

        {/* TAB 3.3: PHÒNG THỰC HÀNH AI V2 (ST-GCN + TRANSFORMER + FACEMESH NMM) */}
        {activeTab === 'practice-v2' && (
          <AIStudioV2View
            concept={practiceV2Target?.concept}
            initialVariant={practiceV2Target?.variant}
            onBack={() => {
              setActiveTab('dictionary-v2');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {/* TAB 3.5: CÂU THƯỜNG GẶP (VSL SENTENCES) */}
        {activeTab === 'sentences' && (
          <SentencesView
            onStartPracticeWord={handleStartPracticeWord}
            initialSentenceId={selectedSentenceId}
          />
        )}

        {/* TAB 4: LUYỆN TẬP CAMERA AI */}
        {activeTab === 'practice' && (
          <AIStudioView 
            initialWord={practiceTargetWord}
            targetWord={practiceTargetWord} 
            onBack={handleBackFromPractice} 
          />
        )}

        {/* TAB 5: MINIGAME & THỬ THÁCH */}
        {activeTab === 'games' && (
          <GamesView 
            onStartPracticeWord={handleStartPracticeWord}
            initialMode={gamesMode}
          />
        )}

        {/* TAB 6: ÔN TẬP (SPACED REPETITION) */}
        {activeTab === 'review' && (
          <ReviewView 
            onStartPracticeWord={handleStartPracticeWord}
            onOpenLesson={handleOpenLessonFromReview}
            onOpenSentenceDetail={(sentenceId) => {
              setSelectedSentenceId(sentenceId);
              setActiveTab('sentences');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateSentences={() => {
              setActiveTab('sentences');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateLearning={() => {
              setActiveTab('learning');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {/* TAB 6.5: ĐÓNG GÓP TỪ VỰNG CỘNG ĐỒNG */}
        {activeTab === 'contributions' && (
          <ContributionsView />
        )}

        {/* TAB 6.6: CỘNG ĐỒNG BÌNH CHỌN & DUYỆT TỪ VỰNG MỚI */}
        {activeTab === 'community' && (
          <CommunityView isAdmin={isAdmin} />
        )}

        {/* TAB 7: HỒ SƠ NGƯỜI DÙNG */}
        {activeTab === 'dashboard' && (
          <DashboardView onStartPracticeWord={handleStartPracticeWord} />
        )}

        {/* TAB 8: QUẢN TRỊ (CHỈ QUẢN TRỊ VIÊN MỚI TRUY CẬP ĐƯỢC) */}
        {activeTab === 'admin' && isAdmin && (
          <AdminView />
        )}
      </main>

      {/* 3. Right Status & Widgets Sidebar (Tự ẩn trên Mobile/Tablet <= 1120px) */}
      <RightSidebar
        userProfile={userProfile}
        onOpenAuth={handleOpenAuthGeneral}
        onOpenSurvey={handleOpenAuthForSurvey}
        onStartPractice={handleStartPracticeWord}
        onSelectTab={handleSelectTab}
        onLogout={handleLogout}
      />

      {/* 4. Mobile Bottom Navigation (Thanh điều hướng nhanh 5 tác vụ cốt lõi dưới đáy màn hình) */}
      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
      />

      {/* 5. Auth Modal & Onboarding Assessment */}
      <AuthModal
        isOpen={isAuthOpen}
        initialMode={authMode}
        forceOnboarding={forceOnboarding}
        onClose={() => setIsAuthOpen(false)}
        onLoginSuccess={(newUserData) => {
          setUserProfile(newUserData);
          setIsAuthOpen(false);
        }}
      />

      {/* Toast nhắc bấm Back lần nữa để thoát app trên Android */}
      {mobileExitToast && (
        <div className="native-exit-toast">{mobileExitToast}</div>
      )}
    </div>
  </>
);
}
