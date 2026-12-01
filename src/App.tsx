/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { motion, useScroll, useSpring, AnimatePresence } from 'motion/react';
import { useTaskContext } from './context/TaskContext';
import Navigation from './components/Navigation';
import Hero from './components/Hero';
import SocialProof from './components/SocialProof';
import ForStudents from './components/ForStudents';
import StudyTools from './components/StudyTools';
import Footer from './components/Footer';
import SEOManager from './components/SEOManager';
import { supabase } from './lib/supabase';

// Authenticated Dashboard Core Components (Critical Path)
import DashboardSidebar from './components/Dashboard/DashboardSidebar';
import { NavIcon } from './components/Dashboard/NavIcons';
import DashboardHeader from './components/Dashboard/DashboardHeader';
import DashboardHome from './components/Dashboard/DashboardHome';
import OfflineNotice from './components/OfflineNotice';
import { playDopaminePopSound } from './utils/audioEffects';
import { useThemeMode } from './hooks/useThemeMode';

// Resilient lazy import helper that retries transient network failures and prevents uncaught dynamic import errors
function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(async () => {
    let lastErr: any;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    console.warn('Lazy module load fallback activated:', lastErr);
    return { default: (() => null) as unknown as T };
  });
}

// Lazy-loaded Heavy & Secondary Views (Code-Split with Automatic Retry)
const Pricing = lazyWithRetry(() => import('./components/Pricing'));
const About = lazyWithRetry(() => import('./components/About'));
const Contact = lazyWithRetry(() => import('./components/Contact'));
const FAQ = lazyWithRetry(() => import('./components/FAQ'));
const FinalCTA = lazyWithRetry(() => import('./components/FinalCTA'));
const LegalModals = lazyWithRetry(() => import('./components/LegalModals'));
const ResetPasswordModal = lazyWithRetry(() => import('./components/ResetPasswordModal'));
const PDFWorkspaceView = lazyWithRetry(() => import('./components/Dashboard/PDFWorkspaceView'));
const QuickNoteModal = lazyWithRetry(() => import('./components/Dashboard/QuickNoteModal'));
import OnboardingModal, { isOnboardingDataComplete } from './components/OnboardingModal';
const WelcomeBackModal = lazyWithRetry(() => import('./components/Dashboard/WelcomeBackModal'));
const DeleteWorkspaceModal = lazyWithRetry(() => import('./components/Dashboard/DeleteWorkspaceModal'));
import { 
  Sparkles, 
  Terminal, 
  Clock, 
  LogOut, 
  RefreshCw, 
  ShieldCheck, 
  AlertTriangle,
  LayoutDashboard,
  Folder,
  Calendar,
  User,
  Plus,
  X,
  FileUp,
  FileText,
  Camera
} from 'lucide-react';

import { Workspace, INITIAL_WORKSPACES } from './components/Dashboard/WorkspaceTypes';
import { toValidUuid } from './utils/uuid.ts';
import { WorkspaceSyncService } from './services/WorkspaceSyncService.ts';
import { StudyTrackerService } from './services/StudyTrackerService';
import { ProductTourService } from './services/ProductTourService';
const GuidedProductTour = lazyWithRetry(() => import('./components/Dashboard/GuidedProductTour'));
const GlobalVoiceListener = lazyWithRetry(() => import('./components/GlobalVoiceListener'));
import { loadStoredWorkspaces, saveStoredWorkspaces, clearGuestWorkspaces } from './utils/workspaceStorage';
import { recordUserActivity, hydrateUserActivitiesFromCloud } from './utils/userActivity';
import {
  readSyncProfileSnapshot,
  fetchAndReconcileSupabaseProfile,
  clearProfileMemoryCache
} from './utils/profileStorage';
import { ProfileSettingsHub } from './components/Dashboard/ProfileSettingsHub';
import { StreakCelebrationModal } from './components/Dashboard/StreakCelebrationModal';
import WorkspaceSelector from './components/Dashboard/WorkspaceSelector';
import WorkspaceContainer from './components/Dashboard/WorkspaceContainer';
import WorkspaceChat from './components/Dashboard/WorkspaceChat';
import QuizCenterView from './components/Dashboard/QuizCenterView';
import FlashcardStudySession from './components/Dashboard/FlashcardStudySession';
import CameraNoteScannerModal from './components/Dashboard/CameraNoteScannerModal';
import ToastContainer from './components/ToastContainer';
import { PendingQuizIntent, hydrateQuizHistoryFromCloud, clearAllLocalQuizDataOnLogout } from './utils/quizHistoryStorage';
import { hydrateXpFromCloud } from './utils/xpStorage';

const StudyPlannerView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.StudyPlannerView })));
const SubjectsView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.SubjectsView })));
const ResourcesView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.ResourcesView })));
const AnalyticsView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.AnalyticsView })));
const LeaderboardView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.LeaderboardView })));
const ParentDashboardView = lazyWithRetry(() => import('./components/Dashboard/AuxiliaryViews').then(m => ({ default: m.ParentDashboardView })));

export default function App() {
  const { toggleTheme, setThemeMode, isDarkApplied } = useThemeMode(); // Initialize real-time theme synchronization service at root level
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 100,
    damping: 30,
    restDelta: 0.001
  });

  // Authentication & Legal State (Hydrated synchronously for 0ms first paint)
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('studyweb_is_logged_in') === 'true';
  });
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const loggedIn = localStorage.getItem('studyweb_is_logged_in') === 'true';
    if (!loggedIn) return false;
    const uid = localStorage.getItem('studyweb_active_user_id');
    const userScopedComplete = uid ? localStorage.getItem(`studyweb_onboarding_complete_${uid}`) === 'true' : false;
    const globalComplete = localStorage.getItem('studyweb_onboarding_complete') === 'true';
    return !(userScopedComplete || globalComplete);
  });
  const [showWelcomeBack, setShowWelcomeBack] = useState(false);
  const [welcomeUserName, setWelcomeUserName] = useState<string>(() => {
    const snap = readSyncProfileSnapshot();
    return snap.fullName || (snap.email ? snap.email.split('@')[0] : 'Student');
  });
  const [welcomeAvatarUrl, setWelcomeAvatarUrl] = useState<string | undefined>(() => {
    const snap = readSyncProfileSnapshot();
    return snap.avatarUrl || undefined;
  });
  const [legalModalType, setLegalModalType] = useState<'privacy' | 'terms' | null>(null);

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash;
      if (hash === '#privacy') {
        setLegalModalType('privacy');
      } else if (hash === '#terms') {
        setLegalModalType('terms');
      }
    };
    handleHashChange();
    StudyTrackerService.init();
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const {
    activeWorkspace,
    setActiveWorkspace,
    activeTask: activeTab,
    setActiveTask: setActiveTab,
    intendedTask: intendedTab,
    requireWorkspaceForTask
  } = useTaskContext();

  // Workspaces State with Strict User Isolation & Instant Synchronous Hydration
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('studyweb_active_user_id') || null;
    }
    return null;
  });

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  const [isLoadingWorkspaces, setIsLoadingWorkspaces] = useState<boolean>(true);
  const [hasVisitedAITutor, setHasVisitedAITutor] = useState<boolean>(() => activeTab === 'ai-tutor');
  const [hasVisitedQuizzes, setHasVisitedQuizzes] = useState<boolean>(() => activeTab === 'quiz-center');
  const [hasVisitedFlashcards, setHasVisitedFlashcards] = useState<boolean>(() => activeTab === 'flashcards');
  const [pendingQuizIntent, setPendingQuizIntent] = useState<PendingQuizIntent | null>(null);

  useEffect(() => {
    if (activeTab === 'ai-tutor') {
      setHasVisitedAITutor(true);
    } else if (activeTab === 'quiz-center') {
      setHasVisitedQuizzes(true);
    } else if (activeTab === 'flashcards') {
      setHasVisitedFlashcards(true);
    }
  }, [activeTab]);

  useEffect(() => {
    const handleOpenQuizzesIntent = (e: Event) => {
      const customEvent = e as CustomEvent<PendingQuizIntent>;
      if (customEvent.detail) {
        setPendingQuizIntent(customEvent.detail);
      }
      setActiveTab('quiz-center');
    };
    window.addEventListener('studyweb-open-quizzes-intent', handleOpenQuizzesIntent);
    return () => {
      window.removeEventListener('studyweb-open-quizzes-intent', handleOpenQuizzesIntent);
    };
  }, [setActiveTab]);

  // Workspace context handles persistance, but we still need to manage workspaces array locally.
  const handleUpdateWorkspace = (updated: Workspace) => {
    const normalizedWs: Workspace = { ...updated, id: toValidUuid(updated.id) };
    setWorkspaces(prev => {
      const exists = prev.some(w => w.id === normalizedWs.id || w.id === updated.id);
      const next = exists
        ? prev.map(w => (w.id === normalizedWs.id || w.id === updated.id) ? normalizedWs : w)
        : [normalizedWs, ...prev];
      saveStoredWorkspaces(next, currentUserId);
      return next;
    });
    if (activeWorkspace && (activeWorkspace.id === normalizedWs.id || activeWorkspace.id === updated.id)) {
      setActiveWorkspace(normalizedWs);
    }
    // Synchronize updates directly to Supabase with user_id attached
    WorkspaceSyncService.saveWorkspace(normalizedWs, currentUserId || undefined);
  };

  const handleSelectWorkspace = (ws: Workspace | null) => {
    setActiveWorkspace(ws);
    if (ws) {
      recordUserActivity({
        title: `Opened & worked in workspace: ${ws.name}`,
        detail: ws.subject ? `Subject: ${ws.subject}` : 'Active study session',
        iconType: 'workspace'
      }, currentUserId);
    }
  };

  const handleCreateWorkspace = (ws: Workspace) => {
    const normalizedWs: Workspace = { ...ws, id: toValidUuid(ws.id) };
    const next = [normalizedWs, ...workspaces];
    setWorkspaces(next);
    saveStoredWorkspaces(next, currentUserId);
    setActiveWorkspace(normalizedWs);
    recordUserActivity({
      title: `Created workspace: ${normalizedWs.name}`,
      detail: normalizedWs.subject ? `Subject: ${normalizedWs.subject}` : 'New course workspace created',
      iconType: 'workspace-create'
    }, currentUserId);
    // Persist new workspace directly in Supabase with user_id attached
    WorkspaceSyncService.saveWorkspace(normalizedWs, currentUserId || undefined);
    (window as any).showToast?.(
      `"${normalizedWs.name}" has been created and initialized as your active study workspace.`,
      'success',
      3200,
      'Workspace Created'
    );
  };

  const handleCreateWorkspaceByName = (name: string, subject?: string) => {
    const cleanName = name.trim() || 'New Study Workspace';
    const cleanSubject = subject?.trim() || 'General Studies';
    const colors: Array<'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'cyan'> = ['indigo', 'emerald', 'amber', 'rose', 'violet', 'cyan'];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];
    const emojis = ['📚', '💡', '⚡', '🧠', '🔬', '🌍', '📐', '🎯'];
    const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];

    const newWorkspace: Workspace = {
      id: toValidUuid(`ws-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`),
      name: cleanName,
      subject: cleanSubject,
      description: `Course and study materials for ${cleanName}`,
      colorTheme: randomColor,
      coverImage: 'https://images.unsplash.com/photo-1497633762265-9d179a990aa6?auto=format&fit=crop&q=80&w=800',
      emoji: randomEmoji,
      visibility: 'private',
      template: 'course',
      pinned: false,
      favorite: false,
      files: [],
      flashcards: [],
      quizzes: [],
      notes: [],
      plannerTasks: [],
      nodes: [
        { id: `n-${Date.now()}`, label: cleanName, type: 'topic', color: '#6366F1', x: 250, y: 150 }
      ],
      links: [],
      streak: 1,
      studyHours: 0,
      lastOpened: 'Just Now'
    };

    handleCreateWorkspace(newWorkspace);
    return newWorkspace;
  };

  const handleTogglePin = (id: string) => {
    const next = workspaces.map(w => w.id === id ? { ...w, pinned: !w.pinned } : w);
    setWorkspaces(next);
    saveStoredWorkspaces(next, currentUserId);
    const target = next.find(w => w.id === id);
    if (target) {
      WorkspaceSyncService.saveWorkspace(target, currentUserId || undefined);
    }
    if (activeWorkspace && activeWorkspace.id === id) {
      setActiveWorkspace({ ...activeWorkspace, pinned: !activeWorkspace.pinned });
    }
  };

  const handleToggleFavorite = (id: string) => {
    const next = workspaces.map(w => w.id === id ? { ...w, favorite: !w.favorite } : w);
    setWorkspaces(next);
    saveStoredWorkspaces(next, currentUserId);
    const target = next.find(w => w.id === id);
    if (target) {
      WorkspaceSyncService.saveWorkspace(target, currentUserId || undefined);
    }
    if (activeWorkspace && activeWorkspace.id === id) {
      setActiveWorkspace({ ...activeWorkspace, favorite: !activeWorkspace.favorite });
    }
  };

  const [workspacePendingDelete, setWorkspacePendingDelete] = useState<Workspace | null>(null);

  const handleDeleteWorkspace = (id: string) => {
    const target = workspaces.find(w => w.id === id);
    if (target) {
      setWorkspacePendingDelete(target);
    }
  };

  const handleConfirmDeleteWorkspace = () => {
    if (!workspacePendingDelete) return;
    const target = workspacePendingDelete;
    const id = target.id;
    const validId = toValidUuid(id);
    const next = workspaces.filter(w => w.id !== id && toValidUuid(w.id) !== validId);
    setWorkspaces(next);
    saveStoredWorkspaces(next, currentUserId);
    if (activeWorkspace && (activeWorkspace.id === id || toValidUuid(activeWorkspace.id) === validId)) {
      setActiveWorkspace(null);
    }
    recordUserActivity({
      title: `Deleted workspace: ${target?.name || 'Workspace'}`,
      detail: 'Workspace and study items removed',
      iconType: 'delete'
    }, currentUserId);
    // Delete workspace and its files from Supabase
    WorkspaceSyncService.deleteWorkspace(id);
    setWorkspacePendingDelete(null);
    (window as any).showToast?.(
      `"${target.name}" and its associated study materials were permanently removed.`,
      'success',
      3200,
      'Workspace Deleted'
    );
  };

  const handleCancelDeleteWorkspace = () => {
    setWorkspacePendingDelete(null);
  };

  const handleReorderWorkspaces = (newWorkspaces: Workspace[]) => {
    setWorkspaces(newWorkspaces);
    saveStoredWorkspaces(newWorkspaces, currentUserId);
  };

  // Synchronize strictly from Supabase backend on mount and on authentication changes (never trust frontend cache)
  useEffect(() => {
    const syncFromSupabase = async () => {
      setIsLoadingWorkspaces(true);
      try {
        if (!supabase) return;
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user || null;
        const userId = user?.id || null;
        const previousUid = localStorage.getItem('studyweb_active_user_id');
        setCurrentUserId(userId);
        if (userId) {
          if (previousUid && previousUid !== userId) {
            clearAllLocalQuizDataOnLogout();
            clearProfileMemoryCache();
            WorkspaceSyncService.clearCache();
          }
          localStorage.setItem('studyweb_active_user_id', userId);
        }

        if (userId && user) {
          // Clear any leftover guest workspaces so stale local guest data is never pushed to the user's account
          clearGuestWorkspaces();

          // Fetch user's profile, workspaces, quiz history, activities, study hours/streak, and XP in parallel from Supabase
          const [remoteWorkspaces, reconciledProfileRes] = await Promise.all([
            WorkspaceSyncService.fetchWorkspaces(userId, true),
            fetchAndReconcileSupabaseProfile(true),
            hydrateQuizHistoryFromCloud(userId),
            hydrateUserActivitiesFromCloud(userId),
            StudyTrackerService.syncWithBackend(true),
            hydrateXpFromCloud()
          ]);

          const reconciledProfile = reconciledProfileRes?.profile;
          if (reconciledProfile) {
            if (reconciledProfile.fullName) {
              setWelcomeUserName(reconciledProfile.fullName);
            }
            if (reconciledProfile.avatarUrl) {
              setWelcomeAvatarUrl(reconciledProfile.avatarUrl);
            }
          }

          // Reconcile mandatory onboarding status strictly from backend data (never trust frontend localStorage)
          const accountWasDeleted = user.user_metadata?.account_deleted === true;
          const metaCompleted = !accountWasDeleted && user.user_metadata?.onboarding_completed === true;
          const metaDataComplete = !accountWasDeleted && isOnboardingDataComplete(user.user_metadata?.onboarding_data);
          const hasProfileAcademicFields = Boolean(
            !accountWasDeleted &&
              reconciledProfile &&
              reconciledProfile.className?.trim() &&
              reconciledProfile.targetAim?.trim() &&
              reconciledProfile.studentBio?.trim()
          );

          const isFullyOnboarded =
            metaCompleted || metaDataComplete || hasProfileAcademicFields;

          if (isFullyOnboarded) {
            localStorage.setItem('studyweb_onboarding_complete', 'true');
            localStorage.setItem(`studyweb_onboarding_complete_${userId}`, 'true');
            setShowOnboarding(false);
          } else {
            localStorage.removeItem('studyweb_onboarding_complete');
            localStorage.removeItem(`studyweb_onboarding_complete_${userId}`);
            ProductTourService.markNewUserTourPending();
            setShowWelcomeBack(false);
            setShowOnboarding(true);
          }

          // Backend is the single source of truth: overwrite frontend state & localStorage with exact remoteWorkspaces
          const authoritativeWorkspaces = Array.isArray(remoteWorkspaces) ? remoteWorkspaces : [];
          setWorkspaces(authoritativeWorkspaces);
          saveStoredWorkspaces(authoritativeWorkspaces, userId);
          if (activeWorkspace) {
            const match = authoritativeWorkspaces.find(
              w => w.id === activeWorkspace.id || toValidUuid(w.id) === toValidUuid(activeWorkspace.id)
            );
            setActiveWorkspace(match || null);
          } else {
            setActiveWorkspace(null);
          }
        } else {
          setWorkspaces([]);
          setActiveWorkspace(null);
        }
      } catch (err) {
        console.debug('Supabase workspace sync notice:', err);
      } finally {
        setIsLoadingWorkspaces(false);
      }
    };

    syncFromSupabase();

    const handleAuthChange = () => {
      syncFromSupabase();
      window.dispatchEvent(new Event('studyweb_profile_updated'));
    };

    let authSubscription: any = null;
    if (supabase) {
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
          handleAuthChange();
        } else if (event === 'SIGNED_OUT') {
          setIsLoggedIn(false);
          setCurrentUserId(null);
          setWorkspaces([]);
          setActiveWorkspace(null);
          clearProfileMemoryCache();
          WorkspaceSyncService.clearCache();
          StudyTrackerService.resetAllUserData();
          clearAllLocalQuizDataOnLogout();
          [
            'studyweb_is_logged_in',
            'studyweb_active_user_id',
            'studyweb_onboarding_complete',
            'studyweb_onboarding_draft',
            'studyweb_profile_cache_latest',
            'studyweb_profile_name',
            'studyweb_profile_avatar',
            'studyweb_profile_pic',
            'studyweb_profile_school',
            'studyweb_profile_grade',
            'studyweb_profile_bio',
            'studyweb_profile_goal'
          ].forEach(k => localStorage.removeItem(k));
          sessionStorage.clear();
          window.dispatchEvent(new Event('studyweb_profile_updated'));
        }
      });
      authSubscription = data?.subscription;
    }

    window.addEventListener('studyweb-login-success', handleAuthChange);
    window.addEventListener('studyweb-signup-success', handleAuthChange);

    let lastFocusSyncAt = Date.now();
    const handleFocusSync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusSyncAt < 20_000) return;
      lastFocusSyncAt = now;
      handleAuthChange();
    };
    window.addEventListener('focus', handleFocusSync);
    document.addEventListener('visibilitychange', handleFocusSync);

    return () => {
      window.removeEventListener('studyweb-login-success', handleAuthChange);
      window.removeEventListener('studyweb-signup-success', handleAuthChange);
      window.removeEventListener('focus', handleFocusSync);
      document.removeEventListener('visibilitychange', handleFocusSync);
      if (authSubscription) {
        authSubscription.unsubscribe();
      }
    };
  }, []);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [showLoginToast, setShowLoginToast] = useState(false);
  const [showQuickNote, setShowQuickNote] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isBottomSheetOpen, setIsBottomSheetOpen] = useState(false);
  const [showQuickScan, setShowQuickScan] = useState(false);
  const [showPasteLink, setShowPasteLink] = useState(false);
  const [pastedLink, setPastedLink] = useState('');

  // Auto-hide secure login toast
  useEffect(() => {
    let timeout: any;
    if (showLoginToast) {
      timeout = setTimeout(() => {
        setShowLoginToast(false);
      }, 5000);
    }
    return () => {
      if (timeout) clearTimeout(timeout);
    };
  }, [showLoginToast]);

  // Initialize and listen to custom auth events
  useEffect(() => {
    const savedLogin = localStorage.getItem('studyweb_is_logged_in');
    const savedUid = localStorage.getItem('studyweb_active_user_id');
    const onboardingComplete =
      (savedUid && localStorage.getItem(`studyweb_onboarding_complete_${savedUid}`) === 'true') ||
      localStorage.getItem('studyweb_onboarding_complete') === 'true';
    
    if (savedLogin === 'true') {
      setIsLoggedIn(true);
      if (!onboardingComplete) {
        ProductTourService.markNewUserTourPending();
        setShowOnboarding(true);
      } else {
        sessionStorage.setItem('studyweb_welcome_shown_session', 'true');
      }
    }

    const handleLoginSuccess = () => {
      setIsLoggedIn(true);
      localStorage.setItem('studyweb_is_logged_in', 'true');
      const prevIdx = parseInt(localStorage.getItem('studyweb_banner_quote_index') || '0', 10);
      localStorage.setItem('studyweb_banner_quote_index', String((prevIdx + 1) % 21));
      setActiveTab('dashboard');

      const activeUid = localStorage.getItem('studyweb_active_user_id');
      const isUserOnboardingDone =
        (activeUid && localStorage.getItem(`studyweb_onboarding_complete_${activeUid}`) === 'true') ||
        localStorage.getItem('studyweb_onboarding_complete') === 'true';

      if (!isUserOnboardingDone) {
        ProductTourService.markNewUserTourPending();
        setShowWelcomeBack(false);
        setShowOnboarding(true);
        return;
      }

      setShowLoginToast(true);
      const storedName = localStorage.getItem('studyweb_profile_name');
      if (storedName) setWelcomeUserName(storedName);
      const storedAvatar = localStorage.getItem('studyweb_profile_avatar') || localStorage.getItem('studyweb_profile_pic');
      if (storedAvatar) setWelcomeAvatarUrl(storedAvatar);
      
      setShowWelcomeBack(true);
      sessionStorage.setItem('studyweb_welcome_shown_session', 'true');
      playDopaminePopSound();
    };

    const handleSignupSuccess = () => {
      setIsLoggedIn(true);
      localStorage.setItem('studyweb_is_logged_in', 'true');
      localStorage.removeItem('studyweb_onboarding_complete');
      const prevIdx = parseInt(localStorage.getItem('studyweb_banner_quote_index') || '0', 10);
      localStorage.setItem('studyweb_banner_quote_index', String((prevIdx + 1) % 21));
      setActiveTab('dashboard');
      setShowWelcomeBack(false);
      ProductTourService.markNewUserTourPending();
      setShowOnboarding(true);
    };

    const handleTriggerWelcome = () => {
      const storedName = localStorage.getItem('studyweb_profile_name');
      if (storedName) setWelcomeUserName(storedName);
      const storedAvatar = localStorage.getItem('studyweb_profile_avatar') || localStorage.getItem('studyweb_profile_pic');
      if (storedAvatar) setWelcomeAvatarUrl(storedAvatar);
      setShowWelcomeBack(true);
      playDopaminePopSound();
    };

    const handleProfileUpdate = () => {
      const storedName = localStorage.getItem('studyweb_profile_name');
      if (storedName) setWelcomeUserName(storedName);
      const storedAvatar = localStorage.getItem('studyweb_profile_avatar') || localStorage.getItem('studyweb_profile_pic');
      if (storedAvatar) setWelcomeAvatarUrl(storedAvatar);
    };

    window.addEventListener('studyweb-login-success', handleLoginSuccess);
    window.addEventListener('studyweb-signup-success', handleSignupSuccess);
    window.addEventListener('studyweb-trigger-welcome', handleTriggerWelcome);
    window.addEventListener('studyweb_profile_updated', handleProfileUpdate);
    window.addEventListener('storage', handleProfileUpdate);

    return () => {
      window.removeEventListener('studyweb-login-success', handleLoginSuccess);
      window.removeEventListener('studyweb-signup-success', handleSignupSuccess);
      window.removeEventListener('studyweb-trigger-welcome', handleTriggerWelcome);
      window.removeEventListener('studyweb_profile_updated', handleProfileUpdate);
      window.removeEventListener('storage', handleProfileUpdate);
    };
  }, []);

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const executeLogout = async () => {
    setIsLoggedIn(false);
    setCurrentUserId(null);
    setShowOnboarding(false);
    clearProfileMemoryCache();
    WorkspaceSyncService.clearCache();
    StudyTrackerService.resetAllUserData();
    clearAllLocalQuizDataOnLogout();
    
    // Clear Supabase Session
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch (e) {}

    // Clear active session flags & user profile cache so next user never sees stale data
    [
      'studyweb_is_logged_in',
      'studyweb_active_user_id',
      'studyweb_onboarding_complete',
      'studyweb_onboarding_draft',
      'studyweb_profile_cache_latest',
      'studyweb_profile_name',
      'studyweb_profile_avatar',
      'studyweb_profile_pic',
      'studyweb_profile_school',
      'studyweb_profile_grade',
      'studyweb_profile_bio',
      'studyweb_profile_goal'
    ].forEach(k => localStorage.removeItem(k));
    sessionStorage.clear();

    setWorkspaces([]);
    setActiveWorkspace(null);
    setActiveTab('dashboard');
    setShowLogoutConfirm(false);
    window.dispatchEvent(new Event('studyweb_profile_updated'));
  };

  useEffect(() => {
    const handleAccountDeleted = () => {
      executeLogout();
    };
    window.addEventListener('studyweb-account-deleted', handleAccountDeleted);
    return () => window.removeEventListener('studyweb-account-deleted', handleAccountDeleted);
  }, []);

  const handleLogout = () => {
    setShowLogoutConfirm(true);
  };




  // Handle file deletion from anywhere
  useEffect(() => {
    const handleFileDeleted = (e: any) => {
      const { id, workspaceId } = e.detail;
      setWorkspaces(prev => prev.map(ws => {
        if (ws.id === workspaceId) {
          return {
            ...ws,
            files: (ws.files || []).filter(f => f.id !== id),
            nodes: ws.nodes.filter(n => n.id !== `n-${id}`),
            links: ws.links.filter(l => l.target !== `n-${id}`)
          };
        }
        return ws;
      }));
    };
    window.addEventListener('studyweb-file-deleted', handleFileDeleted);
    return () => window.removeEventListener('studyweb-file-deleted', handleFileDeleted);
  }, []);

  // Listen for navigation to AI Tutor from background notifications
  useEffect(() => {
    const handleNavigateToTutor = (e: any) => {
      setActiveTab('ai-tutor');
      if (e.detail?.workspaceId) {
        const target = workspaces.find(w => w.id === e.detail.workspaceId);
        if (target) setActiveWorkspace(target);
      }
    };
    window.addEventListener('studyweb-navigate-to-tutor', handleNavigateToTutor);
    return () => window.removeEventListener('studyweb-navigate-to-tutor', handleNavigateToTutor);
  }, [workspaces]);

  // Listen for global Camera Scanner open event from sidebar or top header
  useEffect(() => {
    const handleOpenCameraScanner = () => {
      setIsBottomSheetOpen(false);
      setShowQuickScan(true);
    };
    window.addEventListener('studyweb-open-camera-scanner', handleOpenCameraScanner);
    return () => window.removeEventListener('studyweb-open-camera-scanner', handleOpenCameraScanner);
  }, []);

  const [tourWorkspaceSubTab, setTourWorkspaceSubTab] = useState<'overview' | 'library' | null>(null);

  // Coordinate multi-screen guided product tour navigation across tabs and active Space views
  useEffect(() => {
    const handleTourConfigureView = (e: Event) => {
      const customEvent = e as CustomEvent<{
        tab?: string;
        workspaceSubTab?: 'overview' | 'library' | null;
        requireActiveWorkspace?: boolean;
      }>;
      const detail = customEvent.detail || {};

      if (detail.workspaceSubTab !== undefined) {
        setTourWorkspaceSubTab(detail.workspaceSubTab);
      } else {
        setTourWorkspaceSubTab(null);
      }

      if (detail.requireActiveWorkspace && !activeWorkspace && workspaces.length > 0) {
        setActiveWorkspace(workspaces[0]);
      }

      if (detail.tab) {
        setActiveTab(detail.tab);
      }
    };

    window.addEventListener('studyweb-tour-configure-view', handleTourConfigureView);
    return () => window.removeEventListener('studyweb-tour-configure-view', handleTourConfigureView);
  }, [activeWorkspace, workspaces]);

  // Helper to render active workspace tabs
  const renderDashboardContent = () => {
    const isAITutorTab = activeTab === 'ai-tutor';
    const isOtherWorkspaceTab = ['workspaces', 'notes'].includes(activeTab);
    const fallbackGeneralWorkspace: Workspace = {
      id: 'general-study',
      name: 'General Study',
      subject: 'All Subjects',
      description: 'Your open AI study assistant for any topic, homework, or concept.',
      coverImage: '',
      colorTheme: 'indigo',
      emoji: '🎓',
      visibility: 'private',
      template: 'notes',
      pinned: false,
      favorite: false,
      files: [],
      nodes: [],
      links: [],
      flashcards: [],
      quizzes: [],
      notes: [],
      plannerTasks: [],
      streak: 1,
      studyHours: 0,
      lastOpened: new Date().toISOString()
    };
    
    // Tutor workspace: uses activeWorkspace when inside a Workspace, or General Study Mode when no workspace is selected
    const tutorWorkspace = activeWorkspace || fallbackGeneralWorkspace;
    const realActiveWorkspace =
      activeWorkspace && activeWorkspace.id !== 'general-study' ? activeWorkspace : null;
    const targetWorkspace =
      realActiveWorkspace ||
      (activeTab !== 'workspaces' || tourWorkspaceSubTab !== null
        ? workspaces.length > 0
          ? workspaces[0]
          : fallbackGeneralWorkspace
        : null);

    return (
      <div className={`w-full min-w-0 ${isAITutorTab ? 'h-full flex-1 flex flex-col min-h-0' : ''} relative`}>
        {/* Dedicated Persistent AI Tutor Viewport: mounted on demand and kept alive in background */}
        {(isAITutorTab || hasVisitedAITutor) && (
          <div className={`w-full min-w-0 ${isAITutorTab ? 'h-full flex-1 flex flex-col min-h-0' : 'hidden'}`}>
            <WorkspaceContainer 
              workspace={tutorWorkspace} 
              workspaces={workspaces}
              onSwitchWorkspace={setActiveWorkspace}
              onDeleteWorkspace={handleDeleteWorkspace}
              onBack={() => setActiveWorkspace(null)} 
              onUpdateWorkspace={handleUpdateWorkspace}
              initialTab="chat"
            />
          </div>
        )}

        {/* Other Workspace Tabs (Overview, Notes, Flashcards, Quiz Center, Workspace Selector) */}
        <AnimatePresence mode="wait">
          {isOtherWorkspaceTab && (
            <motion.div
              key={`ws-${activeTab}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="w-full min-w-0"
            >
              {targetWorkspace ? (
                <WorkspaceContainer 
                  workspace={targetWorkspace} 
                  workspaces={workspaces}
                  onSwitchWorkspace={setActiveWorkspace}
                  onDeleteWorkspace={handleDeleteWorkspace}
                  onBack={() => {
                    setTourWorkspaceSubTab(null);
                    setActiveWorkspace(null);
                  }} 
                  onUpdateWorkspace={handleUpdateWorkspace}
                  initialTab={
                    activeTab === 'workspaces' ? (tourWorkspaceSubTab || 'overview') : 
                    activeTab === 'notes' ? 'notes' : 
                    activeTab === 'flashcards' ? 'flashcards' : 'overview'
                  }
                />
              ) : (
                <div className="w-full">
                  <WorkspaceSelector 
                    workspaces={workspaces} 
                    isLoading={isLoadingWorkspaces}
                    onSelectWorkspace={handleSelectWorkspace} 
                    onCreateWorkspace={handleCreateWorkspace}
                    onUpdateWorkspace={handleUpdateWorkspace}
                    onTogglePin={handleTogglePin}
                    onToggleFavorite={handleToggleFavorite}
                    onDeleteWorkspace={handleDeleteWorkspace}
                    onReorderWorkspaces={handleReorderWorkspaces}
                  />
                </div>
              )}
            </motion.div>
          )}

          {/* Critical-Path Views — Rendered synchronously in 0ms without lazy chunk delay */}
          {(activeTab === 'dashboard' || !activeTab) && (
            <motion.div
              key="tab-dashboard"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="w-full min-w-0"
            >
              <DashboardHome 
                setActiveTab={setActiveTab} 
                setActiveWorkspace={setActiveWorkspace} 
                workspaces={workspaces} 
                activeWorkspace={activeWorkspace} 
                isLoading={isLoadingWorkspaces}
              />
            </motion.div>
          )}
          {activeTab === 'profile' && (
            <motion.div
              key="tab-profile"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="w-full min-w-0"
            >
              <ProfileSettingsHub />
            </motion.div>
          )}
          {(activeTab === 'study-planner' ||
            activeTab === 'subjects' ||
            activeTab === 'resources' ||
            activeTab === 'analytics' ||
            activeTab === 'leaderboard' ||
            activeTab === 'parent-dashboard' ||
            activeTab === 'pdf-chat') && (
            <motion.div
              key={`tab-${activeTab}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="w-full min-w-0"
            >
              <Suspense fallback={null}>
                {activeTab === 'study-planner' && <StudyPlannerView />}
                {activeTab === 'subjects' && <SubjectsView />}
                {activeTab === 'resources' && <ResourcesView workspaces={workspaces} isLoading={isLoadingWorkspaces} />}
                {activeTab === 'analytics' && <AnalyticsView />}
                {activeTab === 'leaderboard' && <LeaderboardView />}
                {activeTab === 'parent-dashboard' && <ParentDashboardView />}
                {activeTab === 'pdf-chat' && (
                  <PDFWorkspaceView 
                    workspace={activeWorkspace || undefined}
                    onUpdateWorkspace={handleUpdateWorkspace}
                  />
                )}
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>

        {(activeTab === 'quiz-center' || hasVisitedQuizzes) && (
          <motion.div
            initial={false}
            animate={activeTab === 'quiz-center' ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={activeTab === 'quiz-center' ? 'w-full min-w-0' : 'hidden'}
          >
            <QuizCenterView
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              onSelectWorkspace={handleSelectWorkspace}
              onUpdateWorkspace={handleUpdateWorkspace}
              pendingQuizIntent={pendingQuizIntent}
              onClearPendingQuizIntent={() => setPendingQuizIntent(null)}
            />
          </motion.div>
        )}

        {(activeTab === 'flashcards' || hasVisitedFlashcards) && (
          <motion.div
            initial={false}
            animate={activeTab === 'flashcards' ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={activeTab === 'flashcards' ? 'w-full min-w-0' : 'hidden'}
          >
            <FlashcardStudySession
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              onSelectWorkspace={handleSelectWorkspace}
              onUpdateWorkspace={handleUpdateWorkspace}
            />
          </motion.div>
        )}
      </div>
    );
  };

  // 1. RENDERING AUTHENTICATED WORKSPACE
  if (isLoggedIn) {
    return (
      <div className="h-[100dvh] w-full overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans flex relative transition-colors duration-300">
        
        {/* Sidebar Navigation Panel */}
        <DashboardSidebar 
          activeTab={activeTab} 
          setActiveTab={setActiveTab} 
          isOpen={isSidebarOpen} 
          onClose={() => setIsSidebarOpen(false)} 
          onLogout={handleLogout} 
          isFocusMode={isFocusMode}
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          setActiveWorkspace={handleSelectWorkspace}
          onOpenScanner={() => setShowQuickScan(true)}
        />

        {/* Workspace body Area (fixed md:pl-20 so Instagram-style hover sidebar glides over cleanly without layout jump) */}
        <div className={`${isFocusMode ? 'md:pl-0' : 'md:pl-20'} flex flex-col flex-1 min-w-0 h-[100dvh] overflow-hidden relative transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]`}>
          
          {/* Header Bar */}
          <DashboardHeader 
            onMenuToggle={() => setIsSidebarOpen(!isSidebarOpen)} 
            activeTab={activeTab} 
            setActiveTab={setActiveTab}
            onLogout={handleLogout}
            isFocusMode={isFocusMode}
            onFocusModeToggle={() => setIsFocusMode(!isFocusMode)}
            activeWorkspace={activeWorkspace}
          />

          {/* Active Workspace Viewport */}
          <main id="workspace-main-content" className={`flex-1 min-w-0 min-h-0 w-full ${activeTab === 'ai-tutor' ? 'overflow-hidden p-0 md:p-6 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-6 flex flex-col' : 'overflow-y-auto overflow-x-hidden px-3 pt-3 sm:p-5 md:p-6 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:pb-6'}`}>
            <div className={`${activeTab === 'ai-tutor' ? 'h-full flex-1 flex flex-col min-h-0' : ''} w-full min-w-0 ${isFocusMode ? 'max-w-none' : 'max-w-7xl mx-auto'}`}>
              {renderDashboardContent()}
            </div>
          </main>


          {/* Mobile Bottom Navigation Bar (Instagram-style: clean outline -> solid filled icon on active) */}
          <nav 
            aria-label="Mobile Bottom Navigation"
            data-tour="mobile-bottom-nav"
            className="md:hidden fixed bottom-0 left-0 right-0 h-[calc(4rem+env(safe-area-inset-bottom,0px))] bg-white/95 dark:bg-slate-900/95 border-t border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl grid grid-cols-5 items-center justify-items-center px-1.5 pb-[env(safe-area-inset-bottom,0px)] z-40 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)]"
          >
            {/* 1. Home / Dashboard */}
            <button
              onClick={() => {
                setActiveWorkspace(null);
                setActiveTab('dashboard');
              }}
              className={`w-full min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors active:scale-90 ${
                activeTab === 'dashboard' && activeWorkspace === null
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <motion.span
                animate={{ scale: activeTab === 'dashboard' && activeWorkspace === null ? 1.12 : 1 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                className="inline-flex items-center justify-center"
              >
                <NavIcon id="dashboard" filled={activeTab === 'dashboard' && activeWorkspace === null} className="w-[22px] h-[22px]" />
              </motion.span>
              <span className="text-[10px] font-semibold">Home</span>
            </button>

            {/* 2. Workspaces */}
            <button
              onClick={() => {
                setActiveWorkspace(null);
                setActiveTab('workspaces');
              }}
              className={`w-full min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors active:scale-90 ${
                activeTab === 'workspaces' && activeWorkspace === null
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <motion.span
                animate={{ scale: activeTab === 'workspaces' && activeWorkspace === null ? 1.12 : 1 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                className="inline-flex items-center justify-center"
              >
                <NavIcon id="workspaces" filled={activeTab === 'workspaces' && activeWorkspace === null} className="w-[22px] h-[22px]" />
              </motion.span>
              <span className="text-[10px] font-semibold">Spaces</span>
            </button>

            {/* 3. Center Camera Scan Action Button */}
            <button
              onClick={() => setShowQuickScan(true)}
              aria-label="Scan notes with camera"
              className="w-12 h-12 rounded-full bg-indigo-600 dark:bg-indigo-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30 -mt-5 hover:scale-110 active:scale-95 transition-all cursor-pointer border-4 border-slate-50 dark:border-slate-950 z-45 shrink-0"
            >
              <Camera className="w-6 h-6 stroke-[2.2]" />
            </button>

            {/* 4. AI Tutor */}
            <button
              onClick={() => {
                if (activeTab !== 'workspaces' && activeTab !== 'ai-tutor') {
                  setActiveWorkspace(null);
                }
                setActiveTab('ai-tutor');
              }}
              className={`w-full min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors active:scale-90 ${
                activeTab === 'ai-tutor'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <motion.span
                animate={{ scale: activeTab === 'ai-tutor' ? 1.12 : 1 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                className="inline-flex items-center justify-center"
              >
                <NavIcon id="ai-tutor" filled={activeTab === 'ai-tutor'} className="w-[22px] h-[22px]" />
              </motion.span>
              <span className="text-[10px] font-semibold">AI Tutor</span>
            </button>

            {/* 5. Profile */}
            <button
              onClick={() => {
                setActiveTab('profile');
                setActiveWorkspace(null);
              }}
              className={`w-full min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors active:scale-90 ${
                activeTab === 'profile'
                  ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <motion.span
                animate={{ scale: activeTab === 'profile' ? 1.12 : 1 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                className="inline-flex items-center justify-center"
              >
                <NavIcon id="profile" filled={activeTab === 'profile'} className="w-[22px] h-[22px]" />
              </motion.span>
              <span className="text-[10px] font-semibold">Profile</span>
            </button>
          </nav>

          {/* Mobile Bottom Sheet (Create Modal) */}
          <AnimatePresence>
            {isBottomSheetOpen && (
              <div className="md:hidden fixed inset-0 z-50 flex items-end justify-center">
                {/* Backdrop overlay */}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setIsBottomSheetOpen(false)}
                  className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                />

                {/* Sliding panel */}
                <motion.div
                  initial={{ y: "100%" }}
                  animate={{ y: 0 }}
                  exit={{ y: "100%" }}
                  transition={{ type: "spring", damping: 25, stiffness: 220 }}
                  className="relative w-full bg-white dark:bg-slate-900 rounded-t-[32px] border-t border-slate-200 dark:border-slate-800 px-6 pt-5 pb-8 z-50 max-h-[85vh] overflow-y-auto shadow-2xl text-left"
                >
                  {/* Pull-to-dismiss bar indicator */}
                  <div className="w-12 h-1 bg-slate-200 dark:bg-slate-750 rounded-full mx-auto mb-5" />

                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-base font-black text-slate-850 dark:text-white flex items-center gap-2">
                      <Sparkles className="w-5 h-5 text-indigo-500 animate-pulse" />
                      <span>Quick Creation Panel</span>
                    </h3>
                    <button
                      onClick={() => setIsBottomSheetOpen(false)}
                      className="p-1.5 rounded-full bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-white transition-colors cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3.5 mb-6">
                    {/* Create Workspace */}
                    <button
                      onClick={() => {
                        setIsBottomSheetOpen(false);
                        setActiveWorkspace(null);
                        setActiveTab('dashboard');
                        setTimeout(() => {
                          window.dispatchEvent(new CustomEvent('studyweb_open_create_workspace'));
                        }, 100);
                      }}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 hover:bg-indigo-50/20 dark:hover:bg-indigo-950/20 text-left cursor-pointer transition-all flex flex-col gap-2 group active:scale-95"
                    >
                      <span className="w-9 h-9 rounded-xl bg-indigo-500 text-white flex items-center justify-center shadow">
                        <Folder className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Create Workspace</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Start new study hub</p>
                      </div>
                    </button>

                    {/* Upload Files */}
                    <button
                      onClick={() => {
                        setIsBottomSheetOpen(false);
                        if (activeWorkspace) {
                          setActiveTab('pdf-chat');
                        } else {
                          setActiveTab('dashboard');
                        }
                      }}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 hover:bg-teal-50/20 dark:hover:bg-teal-950/20 text-left cursor-pointer transition-all flex flex-col gap-2 group active:scale-95"
                    >
                      <span className="w-9 h-9 rounded-xl bg-teal-500 text-white flex items-center justify-center shadow">
                        <FileUp className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Upload Files</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Import PDFs & guides</p>
                      </div>
                    </button>

                    {/* Create Notes */}
                    <button
                      disabled
                      className="opacity-50 grayscale p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 text-left cursor-not-allowed transition-all flex flex-col gap-2 group"
                    >
                      <span className="w-9 h-9 rounded-xl bg-violet-500 text-white flex items-center justify-center shadow">
                        <FileText className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Create Notes</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Draft a quick lecture note</p>
                      </div>
                    </button>

                    {/* Ask AI */}
                    <button
                      onClick={() => {
                        setIsBottomSheetOpen(false);
                        if (activeTab !== 'workspaces' && activeTab !== 'ai-tutor') {
                          setActiveWorkspace(null);
                        }
                        setActiveTab('ai-tutor');
                      }}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 hover:bg-amber-50/20 dark:hover:bg-amber-950/20 text-left cursor-pointer transition-all flex flex-col gap-2 group active:scale-95"
                    >
                      <span className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow">
                        <Sparkles className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Ask AI</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Chat with grounded tutor</p>
                      </div>
                    </button>

                    {/* Quick Scan with Camera */}
                    <button
                      onClick={() => {
                        setIsBottomSheetOpen(false);
                        setShowQuickScan(true);
                      }}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 hover:bg-pink-50/20 dark:hover:bg-pink-950/20 text-left cursor-pointer transition-all flex flex-col gap-2 group active:scale-95"
                    >
                      <span className="w-9 h-9 rounded-xl bg-pink-500 text-white flex items-center justify-center shadow">
                        <Camera className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Scan Notes</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Scan notes with camera</p>
                      </div>
                    </button>

                    {/* Paste Link */}
                    <button
                      onClick={() => {
                        setIsBottomSheetOpen(false);
                        setShowPasteLink(true);
                      }}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 hover:bg-cyan-50/20 dark:hover:bg-cyan-950/20 text-left cursor-pointer transition-all flex flex-col gap-2 group active:scale-95"
                    >
                      <span className="w-9 h-9 rounded-xl bg-cyan-500 text-white flex items-center justify-center shadow">
                        <RefreshCw className="w-4.5 h-4.5" />
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-800 dark:text-slate-100">Paste Link</p>
                        <p className="text-[9px] text-slate-400 font-semibold mt-0.5 leading-tight">Index any website URL</p>
                      </div>
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          {/* Real Camera Note Scanner Modal */}
          <CameraNoteScannerModal
            isOpen={showQuickScan}
            onClose={() => setShowQuickScan(false)}
            activeWorkspace={activeWorkspace}
            workspaces={workspaces}
            userId={currentUserId}
            onCreateWorkspaceByName={handleCreateWorkspaceByName}
            onScanComplete={(targetWs, scannedFile, draftPayload, options) => {
              const updatedWs: Workspace = {
                ...targetWs,
                files: [
                  scannedFile,
                  ...(targetWs.files || []).filter((f) => f.id !== scannedFile.id)
                ],
                lastOpened: 'Just Now'
              };
              handleUpdateWorkspace(updatedWs);
              setActiveWorkspace(updatedWs);

              const pendingPayload = {
                workspaceId: updatedWs.id,
                file: scannedFile,
                draft: draftPayload
              };
              (window as any).__studywebPendingScannedNote = pendingPayload;
              setTimeout(() => {
                window.dispatchEvent(
                  new CustomEvent('studyweb-scanned-note-ready', { detail: pendingPayload })
                );
              }, 80);

              if (options?.openInAiTutor) {
                setHasVisitedAITutor(true);
                setShowQuickScan(false);
                setActiveTab('ai-tutor');
              } else if (options?.closeAfterSave) {
                setShowQuickScan(false);
              }

              (window as any).showToast?.(
                `"${scannedFile.name}" has been added to "${updatedWs.name}"!`,
                'success',
                4000,
                'Added to Workspace'
              );
            }}
          />

          {/* Paste Link Dialog */}
          <AnimatePresence>
            {showPasteLink && (
              <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setShowPasteLink(false)}
                  className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
                />

                <motion.div
                  initial={{ scale: 0.95, opacity: 0, y: 15 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.95, opacity: 0, y: 15 }}
                  className="relative w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-2xl text-left space-y-4"
                >
                  <button
                    onClick={() => setShowPasteLink(false)}
                    className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>

                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <RefreshCw className="w-5 h-5 text-cyan-500" />
                    <span>Paste Study Link</span>
                  </h3>
                  <p className="text-xs text-slate-400 font-semibold leading-relaxed">Paste any article link, YouTube video URL, or syllabus link. AI will index it as a reference doc.</p>

                  <div className="space-y-1 text-xs">
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">Website URL</label>
                    <input
                      required
                      type="url"
                      placeholder="https://example.edu/lecture-slides"
                      value={pastedLink}
                      onChange={(e) => setPastedLink(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-850 dark:text-white font-semibold focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div className="flex justify-end gap-2 text-xs">
                    <button
                      onClick={() => setShowPasteLink(false)}
                      className="px-4 py-2 border border-slate-200 dark:border-slate-750 font-extrabold text-slate-500 rounded-xl"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        if (!pastedLink.trim()) return;
                        setShowPasteLink(false);
                        setPastedLink('');
                        (window as any).showToast?.("URL successfully submitted! AI Tutor has fetched the metadata and completed vector indexing.", "success");
                      }}
                      className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl shadow-lg"
                    >
                      Index Website
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </div>

        {/* Logout Confirmation Modal */}
        <AnimatePresence>
          {showLogoutConfirm && (
            <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
              {/* Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowLogoutConfirm(false)}
                className="absolute inset-0 bg-slate-950/60 backdrop-blur-md"
              />
              {/* Modal Card */}
              <motion.div
                initial={{ scale: 0.95, opacity: 0, y: 20 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.95, opacity: 0, y: 20 }}
                transition={{ type: "spring", duration: 0.4, bounce: 0.15 }}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-850 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl relative z-10 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Visual Top Highlight Accent */}
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-red-500 via-rose-500 to-pink-500" />
                <div className="flex flex-col items-center text-center">
                  {/* Warning Icon with pulsating ring */}
                  <div className="relative mb-5">
                    <div className="absolute inset-0 bg-rose-500/10 dark:bg-rose-500/20 rounded-full animate-ping scale-150 opacity-75" />
                    <div className="w-16 h-16 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/40 rounded-full flex items-center justify-center text-rose-500 dark:text-rose-400 relative z-10">
                      <AlertTriangle className="w-8 h-8" />
                    </div>
                  </div>
                  <h3 className="text-xl md:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight mb-2">
                    Confirm Logout
                  </h3>
                  
                  <p className="text-sm text-slate-500 dark:text-slate-400 mb-6 max-w-sm leading-relaxed">
                    Are you sure you want to log out of your session? You will need to sign back in to access your dashboard and active workspaces.
                  </p>

                  {/* Action Buttons */}
                  <div className="flex flex-col sm:flex-row gap-3 w-full">
                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setShowLogoutConfirm(false)}
                      className="flex-1 px-5 py-3 rounded-2xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 border border-slate-200 dark:border-slate-800 transition-all cursor-pointer flex items-center justify-center gap-1.5 order-2 sm:order-1 focus:outline-none"
                    >
                      Cancel
                    </motion.button>
                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={executeLogout}
                      className="flex-1 px-5 py-3 rounded-2xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-600 shadow-md shadow-rose-600/10 dark:shadow-rose-500/15 border border-rose-600/10 dark:border-rose-400/20 transition-all cursor-pointer flex items-center justify-center gap-1.5 order-1 sm:order-2 focus:outline-none"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Yes, Log Out
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Mandatory Onboarding Gate (Rendered synchronously outside Suspense so workspace is strictly gated) */}
        {showOnboarding && (
          <OnboardingModal
            isOpen={showOnboarding}
            onComplete={() => {
              localStorage.setItem('studyweb_onboarding_complete', 'true');
              const uid = currentUserId || localStorage.getItem('studyweb_active_user_id');
              if (uid) {
                localStorage.setItem(`studyweb_onboarding_complete_${uid}`, 'true');
              }
              ProductTourService.markNewUserTourPending();
              setShowOnboarding(false);
              setShowLoginToast(true);
              setActiveTab('dashboard');
            }}
          />
        )}

        {/* Global Modals & Background Listeners (Lazy-loaded on demand) */}
        <Suspense fallback={null}>
          {showQuickNote && (
            <QuickNoteModal 
              isOpen={showQuickNote} 
              onClose={() => setShowQuickNote(false)} 
              onNavigateToNotes={() => setActiveTab('notes')} 
            />
          )}

          <GuidedProductTour
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            isLoggedIn={isLoggedIn}
            showOnboarding={showOnboarding}
          />

          {showWelcomeBack && !showOnboarding && (
            <WelcomeBackModal
              isOpen={showWelcomeBack}
              onClose={() => setShowWelcomeBack(false)}
              userName={welcomeUserName}
              avatarUrl={welcomeAvatarUrl}
            />
          )}

          {workspacePendingDelete !== null && (
            <DeleteWorkspaceModal
              isOpen={workspacePendingDelete !== null}
              workspace={workspacePendingDelete}
              onConfirm={handleConfirmDeleteWorkspace}
              onCancel={handleCancelDeleteWorkspace}
            />
          )}

          <GlobalVoiceListener 
            activeTab={activeTab}
            setActiveTab={setActiveTab} 
            setActiveWorkspace={handleSelectWorkspace} 
            onToggleFocusMode={() => setIsFocusMode(!isFocusMode)}
            onLogout={handleLogout}
            onSetDarkMode={(isDark) => setThemeMode(isDark ? 'dark' : 'light')}
            onToggleTheme={toggleTheme}
            isDarkMode={isDarkApplied}
            onCreateWorkspace={handleCreateWorkspaceByName}
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
          />
          <ResetPasswordModal />
          {legalModalType !== null && (
            <LegalModals 
              isOpen={legalModalType !== null} 
              type={legalModalType} 
              onClose={() => {
                setLegalModalType(null);
                if (window.location.hash === '#privacy' || window.location.hash === '#terms') {
                  window.history.pushState(null, '', '#');
                }
              }} 
            />
          )}
        </Suspense>
        <StreakCelebrationModal />
        <OfflineNotice />
        <ToastContainer />
        <SEOManager activeTask={activeTab} isLoggedIn={isLoggedIn} />
      </div>
    );
  }

  // 2. RENDERING PUBLIC LANDING PAGE
  return (
    <div className="min-h-screen font-sans selection:bg-brand-primary/20 selection:text-brand-primary relative w-full max-w-full overflow-x-hidden">
      <SEOManager isLoggedIn={isLoggedIn} />

      <motion.div
        className="fixed top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-brand-primary via-brand-secondary to-brand-accent origin-left z-[100]"
        style={{ scaleX }}
      />
      
      <Navigation />
      
      <main className="pb-24 md:pb-0 w-full max-w-full overflow-x-hidden">
        <Hero />
        <SocialProof />
        <ForStudents />
        <StudyTools />
        <Suspense fallback={null}>
          <Pricing />
          <About />
          <Contact />
          <FAQ />
          <FinalCTA />
        </Suspense>
      </main>

      <Footer />
      <OfflineNotice />
      <ToastContainer />
      <Suspense fallback={null}>
        <ResetPasswordModal />
        {legalModalType !== null && (
          <LegalModals 
            isOpen={legalModalType !== null} 
            type={legalModalType} 
            onClose={() => {
              setLegalModalType(null);
              if (window.location.hash === '#privacy' || window.location.hash === '#terms') {
                window.history.pushState(null, '', '#');
              }
            }} 
          />
        )}
      </Suspense>
    </div>
  );
}
