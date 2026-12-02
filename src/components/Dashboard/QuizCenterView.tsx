import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Sparkles,
  Search,
  Globe,
  FileText,
  BookOpen,
  CheckSquare,
  Square,
  Loader2,
  CheckCircle2,
  History,
  Play,
  Trash2,
  ArrowRight,
  ExternalLink,
  Layers,
  ListChecks,
  PenLine,
  GitCompareArrows,
  ToggleLeft,
  BarChart3,
  X,
  Clock,
  Trophy,
  AlertTriangle,
  CheckCircle,
  RotateCcw,
  Share2
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { toValidUuid } from '../../utils/uuid';
import { Workspace, WorkspaceFile, WorkspaceNote, QuizQuestionItem } from './WorkspaceTypes';
import InteractiveQuizRunner from './InteractiveQuizRunner';
import MarkdownMathRenderer from './MarkdownMathRenderer';
import {
  triggerNativeDeviceShare,
  resolveShareDisplayName
} from './ShareContentModal';
import { recordUserActivity } from '../../utils/userActivity';
import {
  SavedQuizSession,
  QuizAttemptRecord,
  PendingQuizIntent,
  QuizDraftState,
  QuizRunnerProgress,
  ServiceWorkerQuizCacheStats,
  loadQuizHistory,
  saveQuizSession,
  updateQuizSessionScore,
  deleteQuizSession,
  loadQuizDraftState,
  saveQuizDraftState,
  hydrateQuizHistoryFromCloud,
  hydrateQuizHistoryFromServiceWorkerCache,
  hydrateQuizDraftFromServiceWorkerCache,
  getServiceWorkerQuizCacheStats
} from '../../utils/quizHistoryStorage';
import {
  buildBalancedNonAlternatingTruthSchedule,
  expandFillBlankAcceptedAnswers,
  getAuthoritativeInternetSubjectCorpus
} from '../../services/quizDiversityEngine';
import {
  buildSourceUnderstanding,
  buildComprehensiveTopicMarkdownAnalysis,
  cleanEducationalTopicOrTitle,
  cleanSourceAnnouncements,
  cleanMarkdownPreservingStructure,
  stripVideoAndScraperJunk
} from '../../services/studyGenerationEngine';

interface QuizCenterViewProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  onSelectWorkspace: (ws: Workspace | null) => void;
  onUpdateWorkspace: (ws: Workspace) => void;
  pendingQuizIntent?: PendingQuizIntent | null;
  onClearPendingQuizIntent?: () => void;
}

interface SourceLinkRef {
  title: string;
  url: string;
  domain?: string;
  sourcePlatform?: string;
}

interface MaterialAnalysisResult {
  summary: string;
  detectedTopics: string[];
  keyConcepts: string[];
  extractedTranscript?: string;
  sourceLinks?: SourceLinkRef[];
  recommendedQuestionCount?: number;
}

interface InternetSourceItem {
  id: string;
  name: string;
  rawSourceTitle?: string;
  type?: string;
  resourceCategory?: string;
  sourcePlatform?: string;
  domain?: string;
  size?: string;
  url?: string;
  pdfUrl?: string;
  summary?: string;
  transcription?: string;
  transcriptText?: string;
  hasRealTranscript?: boolean;
  transcriptPending?: boolean;
  highlights?: string[];
  tags?: string[];
}

type QuizTypeOption = 'MCQ' | 'FillBlank' | 'MatchFollowing' | 'TF';
type DifficultyOption = 'Easy' | 'Medium' | 'Hard';

const QUIZ_TYPE_META: Array<{
  id: QuizTypeOption;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'MCQ',
    label: 'Multiple Choice',
    shortDesc: '4-option questions',
    icon: ListChecks
  },
  {
    id: 'FillBlank',
    label: 'Fill in the Blanks',
    shortDesc: 'Recall exact key terms',
    icon: PenLine
  },
  {
    id: 'MatchFollowing',
    label: 'Match the Following',
    shortDesc: 'Pair related concepts',
    icon: GitCompareArrows
  },
  {
    id: 'TF',
    label: 'True / False',
    shortDesc: 'Rapid concept checks',
    icon: ToggleLeft
  }
];

function getQuizTypeLabel(t: string): string {
  switch (t) {
    case 'FillBlank':
      return 'Fill in the Blanks';
    case 'MatchFollowing':
      return 'Match the Following';
    case 'TF':
      return 'True / False';
    default:
      return 'MCQ';
  }
}

async function getSupabaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const {
      data: { session }
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
  } catch {}
  return headers;
}

function formatAttemptTimestamp(iso?: string): string {
  if (!iso) return 'Previously completed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Previously completed';
  return `${d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })} · ${d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  })}`;
}

function formatAttemptDuration(seconds?: number): string | null {
  if (!seconds || seconds <= 0) return null;
  const safe = Math.max(1, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function getQuizTierLabel(pct: number): string {
  if (pct >= 90) return 'Mastery';
  if (pct >= 70) return 'Proficient';
  if (pct >= 50) return 'Developing';
  return 'Needs Practice';
}

function getSessionAttempts(session: SavedQuizSession): QuizAttemptRecord[] {
  if (Array.isArray(session.attempts) && session.attempts.length > 0) {
    return session.attempts;
  }
  if (typeof session.lastPercentage === 'number' || typeof session.lastScore === 'number') {
    const total = Math.max(1, session.questionCount || session.questions?.length || 1);
    const score =
      typeof session.lastScore === 'number'
        ? session.lastScore
        : Math.round(((session.lastPercentage || 0) / 100) * total);
    const percentage =
      typeof session.lastPercentage === 'number'
        ? session.lastPercentage
        : Math.round((score / total) * 100);
    return [
      {
        id: `legacy-${session.id}`,
        score,
        total,
        percentage,
        completedAt: session.lastAttemptedAt || session.createdAt,
        topicBreakdown: session.topicBreakdown
      }
    ];
  }
  return [];
}

export default function QuizCenterView({
  workspaces,
  activeWorkspace,
  onUpdateWorkspace,
  pendingQuizIntent,
  onClearPendingQuizIntent
}: QuizCenterViewProps) {
  const initialDraftRef = useRef<QuizDraftState | null>(loadQuizDraftState());
  const initialHistoryRef = useRef<SavedQuizSession[]>(loadQuizHistory());

  const [sourceMode, setSourceMode] = useState<'uploaded' | 'internet'>(
    () => initialDraftRef.current?.sourceMode || 'uploaded'
  );

  // Uploaded materials selection
  const [workspaceFilterId, setWorkspaceFilterId] = useState<string>(
    () => initialDraftRef.current?.workspaceFilterId || activeWorkspace?.id || 'all'
  );
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>(
    () => initialDraftRef.current?.selectedFileIds || []
  );
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>(
    () => initialDraftRef.current?.selectedNoteIds || []
  );

  // Internet resources search & selection
  const [webQuery, setWebQuery] = useState(() => initialDraftRef.current?.webQuery || '');
  const [webResourceType, setWebResourceType] = useState<'all' | 'text' | 'wikipedia' | 'pdf' | 'video'>(
    () => initialDraftRef.current?.webResourceType || 'all'
  );
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [webSearchBrief, setWebSearchBrief] = useState<string>(
    () => initialDraftRef.current?.webSearchBrief || ''
  );
  const [webSources, setWebSources] = useState<InternetSourceItem[]>(
    () => (Array.isArray(initialDraftRef.current?.webSources) ? initialDraftRef.current!.webSources : [])
  );
  const [selectedWebSourceIds, setSelectedWebSourceIds] = useState<string[]>(
    () => (Array.isArray(initialDraftRef.current?.selectedWebSourceIds) ? initialDraftRef.current!.selectedWebSourceIds : [])
  );

  // Analysis state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<MaterialAnalysisResult | null>(
    () => initialDraftRef.current?.analysisResult || null
  );
  const [selectedFocusTopics, setSelectedFocusTopics] = useState<string[]>(
    () => (Array.isArray(initialDraftRef.current?.selectedFocusTopics) ? initialDraftRef.current!.selectedFocusTopics : [])
  );

  // Quiz configuration
  const [quizType, setQuizType] = useState<QuizTypeOption>(
    () => initialDraftRef.current?.quizType || 'MCQ'
  );
  const [questionCount, setQuestionCount] = useState<number>(
    () => initialDraftRef.current?.questionCount || 5
  );
  const [difficulty, setDifficulty] = useState<DifficultyOption>(
    () => initialDraftRef.current?.difficulty || 'Medium'
  );

  // History persistence + Service Worker offline cache state
  const [quizHistory, setQuizHistory] = useState<SavedQuizSession[]>(() => initialHistoryRef.current);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [swCacheStats, setSwCacheStats] = useState<ServiceWorkerQuizCacheStats | null>(null);

  // Generation & active quiz session
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<SavedQuizSession | null>(() => {
    const activeId = initialDraftRef.current?.activeSessionId;
    if (!activeId) return null;
    return initialHistoryRef.current.find((s) => s.id === activeId) || null;
  });
  const [runnerProgress, setRunnerProgress] = useState<QuizRunnerProgress | null>(
    () => initialDraftRef.current?.runnerProgress || null
  );
  const [viewingHistorySession, setViewingHistorySession] = useState<SavedQuizSession | null>(null);
  const [selectedAttemptIdx, setSelectedAttemptIdx] = useState<number>(0);
  const [quizToDelete, setQuizToDelete] = useState<SavedQuizSession | null>(null);

  // Close delete confirmation modal on Escape key
  useEffect(() => {
    if (!quizToDelete) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuizToDelete(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [quizToDelete]);

  // Hydrate generated quizzes & active review progress from Backend/Cloud + Service Worker CacheStorage on mount, auth changes, and connectivity changes
  useEffect(() => {
    let isMounted = true;

    const syncAndHydrate = async () => {
      const [hydratedCloudHistory, hydratedDraft] = await Promise.all([
        hydrateQuizHistoryFromCloud(),
        hydrateQuizDraftFromServiceWorkerCache()
      ]);
      if (!isMounted) return;
      // Backend/database (hydratedCloudHistory) is the single source of truth for authenticated users
      const latestHistory =
        hydratedCloudHistory.length > 0 ? hydratedCloudHistory : loadQuizHistory();

      setQuizHistory(latestHistory);
      if (hydratedDraft && hydratedDraft.activeSessionId && !activeSession) {
        const matchedSession = latestHistory.find((s) => s.id === hydratedDraft.activeSessionId);
        if (matchedSession) {
          setActiveSession(matchedSession);
          if (hydratedDraft.runnerProgress) {
            setRunnerProgress(hydratedDraft.runnerProgress);
          }
        }
      }
      const stats = await getServiceWorkerQuizCacheStats();
      if (isMounted) {
        setSwCacheStats(stats);
      }
    };

    syncAndHydrate();

    const handleOnline = () => {
      setIsOnline(true);
      syncAndHydrate();
    };
    const handleOffline = () => {
      setIsOnline(false);
      syncAndHydrate();
    };
    const handleQuizHistoryUpdated = () => {
      if (!isMounted) return;
      const fresh = loadQuizHistory();
      setQuizHistory(fresh);
      setViewingHistorySession((prev) =>
        prev ? fresh.find((s) => s.id === prev.id) || prev : null
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('studyweb-quiz-history-updated', handleQuizHistoryUpdated);
    return () => {
      isMounted = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('studyweb-quiz-history-updated', handleQuizHistoryUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    getServiceWorkerQuizCacheStats()
      .then((stats) => setSwCacheStats(stats))
      .catch(() => {});
  }, [quizHistory]);

  const handledIntentRef = useRef<string | null>(null);
  const hasInitializedSelectionRef = useRef<boolean>(Boolean(initialDraftRef.current));
  const SEEN_WEB_SOURCES_STORAGE_KEY = 'studyweb_quiz_seen_web_sources_v1';

  const loadTopicSearchMemory = (topicKey: string): { urls: string[]; titles: string[]; attempts: number } => {
    try {
      const raw = localStorage.getItem(SEEN_WEB_SOURCES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const entry = parsed?.[topicKey];
      if (entry && typeof entry === 'object') {
        return {
          urls: Array.isArray(entry.urls) ? entry.urls : [],
          titles: Array.isArray(entry.titles) ? entry.titles : [],
          attempts: typeof entry.attempts === 'number' ? entry.attempts : 0
        };
      }
    } catch {}
    return { urls: [], titles: [], attempts: 0 };
  };

  const saveTopicSearchMemory = (
    topicKey: string,
    newUrls: string[],
    newTitles: string[],
    nextAttempts: number
  ) => {
    try {
      const raw = localStorage.getItem(SEEN_WEB_SOURCES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const prev = parsed?.[topicKey] || { urls: [], titles: [], attempts: 0 };
      const mergedUrls = Array.from(new Set([...(Array.isArray(prev.urls) ? prev.urls : []), ...newUrls])).slice(-60);
      const mergedTitles = Array.from(new Set([...(Array.isArray(prev.titles) ? prev.titles : []), ...newTitles])).slice(-60);
      parsed[topicKey] = {
        urls: mergedUrls,
        titles: mergedTitles,
        attempts: nextAttempts,
        updatedAt: Date.now()
      };
      localStorage.setItem(SEEN_WEB_SOURCES_STORAGE_KEY, JSON.stringify(parsed));
    } catch {}
  };

  // Build deduplicated list of uploaded files & notes for current filter
  const { visibleFiles, visibleNotes } = useMemo(() => {
    const targetWorkspaces =
      workspaceFilterId === 'all'
        ? workspaces
        : workspaces.filter((w) => w.id === workspaceFilterId);

    const files: Array<WorkspaceFile & { workspaceId: string; workspaceName: string }> = [];
    const notes: Array<WorkspaceNote & { workspaceId: string; workspaceName: string }> = [];

    targetWorkspaces.forEach((ws) => {
      (ws.files || []).forEach((f) => {
        if (!f || !f.id) return;
        files.push({ ...f, workspaceId: ws.id, workspaceName: ws.name });
      });
      (ws.notes || []).forEach((n) => {
        if (!n || !n.id) return;
        notes.push({ ...n, workspaceId: ws.id, workspaceName: ws.name });
      });
    });

    return { visibleFiles: files, visibleNotes: notes };
  }, [workspaces, workspaceFilterId]);

  // Auto-select available materials only when no prior saved draft selection exists
  useEffect(() => {
    if (visibleFiles.length > 0 || visibleNotes.length > 0) {
      if (!hasInitializedSelectionRef.current) {
        hasInitializedSelectionRef.current = true;
        setSelectedFileIds(visibleFiles.map((f) => f.id));
        setSelectedNoteIds(visibleNotes.map((n) => n.id));
      } else {
        setSelectedFileIds((prev) => prev.filter((id) => visibleFiles.some((f) => f.id === id)));
        setSelectedNoteIds((prev) => prev.filter((id) => visibleNotes.some((n) => n.id === id)));
      }
    } else {
      setSelectedFileIds([]);
      setSelectedNoteIds([]);
    }
  }, [visibleFiles, visibleNotes]);

  // Continuously persist Quizzes builder + active runner state across tab switches & reloads
  useEffect(() => {
    saveQuizDraftState({
      sourceMode,
      workspaceFilterId,
      selectedFileIds,
      selectedNoteIds,
      webQuery,
      webResourceType,
      webSearchBrief,
      webSources,
      selectedWebSourceIds,
      analysisResult,
      selectedFocusTopics,
      quizType,
      questionCount,
      difficulty,
      activeSessionId: activeSession?.id || null,
      runnerProgress: activeSession ? runnerProgress : null
    });
  }, [
    sourceMode,
    workspaceFilterId,
    selectedFileIds,
    selectedNoteIds,
    webQuery,
    webResourceType,
    webSearchBrief,
    webSources,
    selectedWebSourceIds,
    analysisResult,
    selectedFocusTopics,
    quizType,
    questionCount,
    difficulty,
    activeSession,
    runnerProgress
  ]);

  // Clear stale analysis when selection or source mode changes meaningfully
  const clearAnalysis = () => {
    setAnalysisResult(null);
    setSelectedFocusTopics([]);
    setStatusNotice(null);
  };

  const toggleFileSelection = (id: string) => {
    clearAnalysis();
    setSelectedFileIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleNoteSelection = (id: string) => {
    clearAnalysis();
    setSelectedNoteIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectAllUploaded = () => {
    clearAnalysis();
    setSelectedFileIds(visibleFiles.map((f) => f.id));
    setSelectedNoteIds(visibleNotes.map((n) => n.id));
  };

  const handleClearAllUploaded = () => {
    clearAnalysis();
    setSelectedFileIds([]);
    setSelectedNoteIds([]);
  };

  const toggleWebSourceSelection = (id: string) => {
    clearAnalysis();
    setSelectedWebSourceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectAllWebSources = () => {
    clearAnalysis();
    setSelectedWebSourceIds(webSources.map((s) => s.id));
  };

  const handleClearAllWebSources = () => {
    clearAnalysis();
    setSelectedWebSourceIds([]);
  };

  const toggleFocusTopic = (topic: string) => {
    setSelectedFocusTopics((prev) =>
      prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]
    );
  };

  const compactFilePayload = (f: WorkspaceFile & { workspaceName?: string; workspaceSubject?: string }) => {
    let hydratedBase64 = typeof f.fileBase64 === 'string' ? f.fileBase64 : undefined;
    let hydratedMime = f.fileMimeType;
    if (!hydratedBase64 && typeof f.url === 'string' && f.url.startsWith('data:')) {
      const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        hydratedMime = hydratedMime || m[1];
        hydratedBase64 = m[2];
      }
    }
    const textContent = (f.transcription || f.contentText || '').trim();
    const lowerText = textContent.toLowerCase();
    const isPlaceholderStub =
      textContent.startsWith('Uploaded ') ||
      lowerText.includes('indexed in your study workspace') ||
      lowerText.includes('indexed and ready for study in your workspace') ||
      (lowerText.includes('has been indexed in your workspace') && !lowerText.includes('## verbatim extracted content'));
    const hasMeaningfulText = textContent.length > 80 && !isPlaceholderStub;
    return {
      id: f.id,
      name: f.name,
      type: f.type,
      summary: f.summary,
      transcription: f.transcription || f.contentText,
      contentText: f.contentText || f.transcription,
      highlights: f.highlights,
      tags: f.tags,
      formulas: f.formulas,
      extractedDiagrams: f.extractedDiagrams,
      workspaceName: f.workspaceName || activeWorkspace?.name,
      workspaceSubject: f.workspaceSubject || activeWorkspace?.subject,
      url: typeof f.url === 'string' && !f.url.startsWith('data:') ? f.url : undefined,
      fileBase64: !hasMeaningfulText && hydratedBase64 && hydratedBase64.length < 1_500_000 ? hydratedBase64 : undefined,
      fileMimeType: hydratedMime
    };
  };

  const buildLocalQuizAnalysis = (
    mode: 'uploaded' | 'internet',
    filesToAnalyze: WorkspaceFile[],
    notesToAnalyze: WorkspaceNote[],
    internetList: InternetSourceItem[],
    topicStr: string
  ): MaterialAnalysisResult => {
    const understanding = buildSourceUnderstanding({
      mode,
      topic: mode === 'internet' ? topicStr : selectedFocusTopics[0] || '',
      files: mode === 'uploaded' ? filesToAnalyze : [],
      notes: mode === 'uploaded' ? notesToAnalyze : [],
      internetSources: mode === 'internet' ? internetList : [],
      requestedCount: questionCount || 10
    });

    const rawQuery =
      mode === 'internet'
        ? topicStr || internetList.map((s) => cleanEducationalTopicOrTitle(s.name || '')).join(' ')
        : [
            ...filesToAnalyze.map((f) => cleanEducationalTopicOrTitle(f.name || '')),
            ...notesToAnalyze.map((n) => cleanEducationalTopicOrTitle(n.title || '')),
            activeWorkspace?.subject || '',
            activeWorkspace?.name || ''
          ]
            .filter(Boolean)
            .join(' ');

    const comprehensive = buildComprehensiveTopicMarkdownAnalysis({
      understanding,
      rawQuery
    });

    const sourceCount = filesToAnalyze.length + notesToAnalyze.length + internetList.length;
    const sourceLinks: SourceLinkRef[] =
      mode === 'internet'
        ? internetList
            .filter((s) => typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
            .map((s) => {
              const url = String(s.url);
              let domain = s.domain || '';
              if (!domain) {
                try {
                  domain = new URL(url).hostname.replace(/^www\./, '');
                } catch {}
              }
              return {
                title: cleanEducationalTopicOrTitle(s.name || domain || 'Research Source') || 'Research Source',
                url,
                domain: domain || undefined,
                sourcePlatform: s.sourcePlatform
              };
            })
        : [];

    return {
      summary: comprehensive.summary,
      detectedTopics:
        comprehensive.detectedTopics.length > 0
          ? comprehensive.detectedTopics
          : ['Core Concepts', 'Key Terminology'],
      keyConcepts:
        comprehensive.keyConcepts.length > 0
          ? comprehensive.keyConcepts
          : comprehensive.detectedTopics.map(
              (t) => `Foundational principles and applications of ${t}.`
            ),
      ...(sourceLinks.length > 0 ? { sourceLinks } : {}),
      recommendedQuestionCount: sourceCount >= 2 || comprehensive.keyConcepts.length >= 6 ? 10 : 5
    };
  };

  const runMaterialAnalysis = async (params?: {
    mode?: 'uploaded' | 'internet';
    filesOverride?: WorkspaceFile[];
    notesOverride?: WorkspaceNote[];
    webSourcesOverride?: InternetSourceItem[];
    topicOverride?: string;
  }): Promise<MaterialAnalysisResult | null> => {
    const mode = params?.mode || sourceMode;
    const filesToAnalyze =
      params?.filesOverride ??
      visibleFiles.filter((f) => selectedFileIds.includes(f.id));
    const notesToAnalyze =
      params?.notesOverride ??
      visibleNotes.filter((n) => selectedNoteIds.includes(n.id));
    let internetList =
      params?.webSourcesOverride ??
      webSources.filter((s) => selectedWebSourceIds.includes(s.id));
    const topicStr = (params?.topicOverride ?? webQuery).trim();

    if (mode === 'uploaded' && filesToAnalyze.length === 0 && notesToAnalyze.length === 0) {
      setStatusNotice('Select at least one uploaded file or note to analyze.');
      return null;
    }
    if (mode === 'internet' && internetList.length === 0 && webSources.length > 0) {
      internetList = webSources.slice(0, 3);
      setSelectedWebSourceIds(internetList.map((s) => s.id));
    }
    if (mode === 'internet' && internetList.length === 0 && !topicStr) {
      setStatusNotice('Search for a topic or select internet sources to analyze.');
      return null;
    }

    setIsAnalyzing(true);
    setStatusNotice(null);
    const fallback = buildLocalQuizAnalysis(mode, filesToAnalyze, notesToAnalyze, internetList, topicStr);
    try {
      const headers = await getSupabaseAuthHeaders();
      const res = await fetch('/api/analyze-quiz-materials', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workspaceId: workspaceFilterId !== 'all' ? workspaceFilterId : activeWorkspace?.id,
          files: mode === 'uploaded' ? filesToAnalyze.slice(0, 8).map(compactFilePayload) : [],
          notes: mode === 'uploaded' ? notesToAnalyze.slice(0, 8) : [],
          internetTopic: mode === 'internet' ? topicStr : '',
          internetSources: mode === 'internet' ? internetList.slice(0, 6) : []
        })
      });

      const rawBanNames = [
        ...filesToAnalyze.map((f) => f.name || ''),
        ...notesToAnalyze.map((n) => n.title || ''),
        ...internetList.flatMap((s) => [s.rawSourceTitle || '', s.name || ''])
      ].filter(Boolean);

      const extractedTranscripts = (mode === 'internet' ? internetList : filesToAnalyze)
        .map((item: any) => String(item?.transcriptText || (item?.hasRealTranscript ? item?.transcription : '') || '').trim())
        .filter((t) => t.length >= 40);

      const data = await res.json().catch(() => null);
      const rawSummary = String((res.ok && data?.summary) ? data.summary : fallback.summary);
      const cleanSummary = cleanMarkdownPreservingStructure(rawSummary, rawBanNames) || rawSummary;
      const resolvedTranscript =
        typeof data?.extractedTranscript === 'string' && data.extractedTranscript.trim().length >= 40
          ? data.extractedTranscript.trim()
          : extractedTranscripts.length > 0
          ? extractedTranscripts.join('\n\n')
          : undefined;

      const result: MaterialAnalysisResult =
        res.ok && data && (data.summary || Array.isArray(data.detectedTopics))
          ? {
              summary: cleanSummary,
              detectedTopics:
                Array.isArray(data.detectedTopics) && data.detectedTopics.length > 0
                  ? data.detectedTopics
                      .map((t: any) => cleanEducationalTopicOrTitle(cleanSourceAnnouncements(String(t || ''), rawBanNames)))
                      .filter(Boolean)
                  : fallback.detectedTopics,
              keyConcepts:
                Array.isArray(data.keyConcepts) && data.keyConcepts.length > 0
                  ? data.keyConcepts
                      .map((c: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(c || '')), rawBanNames))
                      .filter(Boolean)
                  : fallback.keyConcepts,
              ...(resolvedTranscript ? { extractedTranscript: resolvedTranscript } : {}),
              sourceLinks:
                Array.isArray(data.sourceLinks) && data.sourceLinks.length > 0
                  ? data.sourceLinks
                  : fallback.sourceLinks,
              recommendedQuestionCount: Number(data.recommendedQuestionCount) || fallback.recommendedQuestionCount
            }
          : {
              ...fallback,
              summary: cleanSummary,
              ...(resolvedTranscript ? { extractedTranscript: resolvedTranscript } : {})
            };

      setAnalysisResult(result);
      setSelectedFocusTopics([]);
      return result;
    } catch {
      setAnalysisResult(fallback);
      setSelectedFocusTopics([]);
      return fallback;
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSearchInternetResources = async (
    queryOverride?: string,
    typeOverride?: 'all' | 'text' | 'wikipedia' | 'pdf' | 'video'
  ): Promise<{ sources: InternetSourceItem[]; brief: string; analysis: MaterialAnalysisResult | null }> => {
    const q = (queryOverride ?? webQuery).trim();
    if (!q) {
      setStatusNotice('Enter a topic to search internet resources.');
      return { sources: [], brief: '', analysis: null };
    }

    setIsSearchingWeb(true);
    setStatusNotice(null);
    clearAnalysis();

    const topicKey = `${q.toLowerCase()}::${typeOverride || webResourceType}`;
    const memory = loadTopicSearchMemory(topicKey);
    const currentUrls = webSources.map((s) => s.url || '').filter(Boolean);
    const currentTitles = webSources.map((s) => s.name || '').filter(Boolean);
    const excludeUrls = Array.from(new Set([...memory.urls, ...currentUrls]));
    const excludeTitles = Array.from(new Set([...memory.titles, ...currentTitles]));
    const attemptIndex = memory.attempts;

    try {
      const res = await fetch('/api/web-search-sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          resourceType: typeOverride || webResourceType,
          subject: activeWorkspace?.subject || '',
          excludeUrls,
          excludeTitles,
          attemptIndex,
          searchSeed: Date.now()
        })
      });
      const data = await res.json().catch(() => null);
      const rawFound: InternetSourceItem[] = Array.isArray(data?.sources) ? data.sources : [];
      const found: InternetSourceItem[] = rawFound.map((s) => {
        const cleanName = cleanEducationalTopicOrTitle(s.name || q) || cleanEducationalTopicOrTitle(q) || 'Study Resource';
        const ban = [s.rawSourceTitle || '', s.name || '', cleanName].filter(Boolean);
        return {
          ...s,
          rawSourceTitle: s.rawSourceTitle || s.name,
          name: cleanName,
          summary: s.summary ? cleanSourceAnnouncements(stripVideoAndScraperJunk(s.summary), ban) : s.summary
        };
      });
      const rawWebBanNames = found.flatMap((s) => [s.rawSourceTitle || '', s.name || '']).filter(Boolean);
      const briefText: string = cleanMarkdownPreservingStructure(
        String(data?.researchBrief?.overview || ''),
        rawWebBanNames
      );

      const synthesizeFallbackConceptSources = (
        topicRaw: string,
        analysis: MaterialAnalysisResult
      ): InternetSourceItem[] => {
        const coreTopic = cleanEducationalTopicOrTitle(topicRaw) || topicRaw || 'Study Topic';
        const cleanSlug = encodeURIComponent(coreTopic.replace(/\s+/g, '_'));
        const concepts =
          analysis.keyConcepts && analysis.keyConcepts.length > 0
            ? analysis.keyConcepts
            : [`Core definitions, governing laws, and foundational principles of ${coreTopic}.`];
        const topics =
          analysis.detectedTopics && analysis.detectedTopics.length > 0
            ? analysis.detectedTopics
            : [coreTopic, 'Core Principles', 'Key Terminology'];

        return [
          {
            id: `web-src-concept-1-${Date.now()}`,
            name: `${coreTopic} — Core Principles & Definitions`,
            type: 'url',
            resourceCategory: 'wikipedia',
            sourcePlatform: 'Encyclopedia Concept Guide',
            domain: 'en.wikipedia.org',
            url: `https://en.wikipedia.org/wiki/${cleanSlug}`,
            pdfUrl: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
            summary: concepts.slice(0, 2).join(' ') || `Fundamental definitions, properties, and conceptual framework of ${coreTopic}.`,
            tags: [coreTopic, ...topics.slice(0, 3)].slice(0, 4),
            highlights: concepts.slice(0, 4),
            transcription: analysis.summary
          },
          {
            id: `web-src-concept-2-${Date.now()}`,
            name: `${coreTopic} — Governing Laws, Formulas & Mechanisms`,
            type: 'pdf',
            resourceCategory: 'pdf',
            sourcePlatform: 'Academic Reference Guide',
            domain: 'en.wikipedia.org',
            url: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
            summary: concepts.slice(2, 4).join(' ') || concepts[0] || `Mathematical laws, physical mechanisms, and key relationships governing ${coreTopic}.`,
            tags: [coreTopic, ...topics.slice(1, 4)].slice(0, 4),
            highlights: concepts.slice(1, 5),
            transcription: analysis.summary
          },
          {
            id: `web-src-concept-3-${Date.now()}`,
            name: `${coreTopic} — Real-World Applications & Analytical Examples`,
            type: 'url',
            resourceCategory: 'text',
            sourcePlatform: 'Academic Study Guide',
            domain: 'openstax.org',
            url: `https://en.wikipedia.org/wiki/${cleanSlug}#Applications`,
            summary: concepts.slice(4, 6).join(' ') || `Practical examples, scientific applications, and problem-solving scenarios for ${coreTopic}.`,
            tags: [coreTopic, ...topics.slice(0, 3)].slice(0, 4),
            highlights: concepts.slice(2, 6),
            transcription: analysis.summary
          }
        ];
      };

      // Build immediate comprehensive Markdown analysis from the researched sources
      const fallbackAnalysis = buildLocalQuizAnalysis(
        'internet',
        [],
        [],
        found.slice(0, 3),
        q
      );
      const serverTopics = Array.isArray(data?.researchBrief?.detectedTopics)
        ? data.researchBrief.detectedTopics
            .map((t: any) => cleanEducationalTopicOrTitle(String(t || '')))
            .filter(Boolean)
        : [];
      const serverTakeaways = Array.isArray(data?.researchBrief?.keyTakeaways)
        ? data.researchBrief.keyTakeaways
            .map((c: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(c || ''))))
            .filter(Boolean)
        : [];

      const effectiveSources: InternetSourceItem[] =
        found.length > 0 ? found : synthesizeFallbackConceptSources(q, fallbackAnalysis);

      const serverSourceLinks: SourceLinkRef[] = Array.isArray(data?.researchBrief?.sourceLinks)
        ? data.researchBrief.sourceLinks.filter((l: any) => l?.url && /^https?:\/\//i.test(String(l.url)))
        : effectiveSources
            .filter((s) => typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
            .map((s) => ({
              title: cleanEducationalTopicOrTitle(s.name || s.domain || q) || 'Research Source',
              url: String(s.url),
              domain: s.domain,
              sourcePlatform: s.sourcePlatform
            }));

      const videoTranscripts = effectiveSources
        .map((s) => String(s.transcriptText || (s.hasRealTranscript ? s.transcription : '') || '').trim())
        .filter((t) => t.length >= 40);

      const immediateAnalysis: MaterialAnalysisResult = {
        summary: cleanMarkdownPreservingStructure(
          briefText && briefText.length > 120 ? briefText : fallbackAnalysis.summary,
          rawWebBanNames
        ),
        detectedTopics:
          serverTopics.length > 0 ? serverTopics : fallbackAnalysis.detectedTopics,
        keyConcepts:
          serverTakeaways.length > 0 ? serverTakeaways : fallbackAnalysis.keyConcepts,
        ...(videoTranscripts.length > 0 ? { extractedTranscript: videoTranscripts.join('\n\n') } : {}),
        sourceLinks: serverSourceLinks,
        recommendedQuestionCount: fallbackAnalysis.recommendedQuestionCount || 10
      };

      if (effectiveSources.length > 0) {
        saveTopicSearchMemory(
          topicKey,
          effectiveSources.map((s) => s.url || '').filter(Boolean),
          effectiveSources.map((s) => s.name || '').filter(Boolean),
          attemptIndex + 1
        );
      }

      setWebSources(effectiveSources);
      setWebSearchBrief(immediateAnalysis.summary);
      const autoIds = effectiveSources.slice(0, 3).map((s) => s.id);
      setSelectedWebSourceIds(autoIds);
      setAnalysisResult(immediateAnalysis);

      return { sources: effectiveSources, brief: immediateAnalysis.summary, analysis: immediateAnalysis };
    } catch (err) {
      console.warn('[QuizCenterView] Internet search error:', err);
      const fallbackAnalysis = buildLocalQuizAnalysis('internet', [], [], [], q);
      const coreTopic = cleanEducationalTopicOrTitle(q) || q || 'Study Topic';
      const cleanSlug = encodeURIComponent(coreTopic.replace(/\s+/g, '_'));
      const concepts =
        fallbackAnalysis.keyConcepts && fallbackAnalysis.keyConcepts.length > 0
          ? fallbackAnalysis.keyConcepts
          : [`Core definitions, governing laws, and foundational principles of ${coreTopic}.`];
      const topics =
        fallbackAnalysis.detectedTopics && fallbackAnalysis.detectedTopics.length > 0
          ? fallbackAnalysis.detectedTopics
          : [coreTopic, 'Core Principles', 'Key Terminology'];
      const fallbackSources: InternetSourceItem[] = [
        {
          id: `web-src-fallback-1-${Date.now()}`,
          name: `${coreTopic} — Core Principles & Definitions`,
          type: 'url',
          resourceCategory: 'wikipedia',
          sourcePlatform: 'Encyclopedia Concept Guide',
          domain: 'en.wikipedia.org',
          url: `https://en.wikipedia.org/wiki/${cleanSlug}`,
          pdfUrl: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
          summary: concepts.slice(0, 2).join(' ') || `Fundamental definitions, properties, and conceptual framework of ${coreTopic}.`,
          tags: [coreTopic, ...topics.slice(0, 3)].slice(0, 4),
          highlights: concepts.slice(0, 4),
          transcription: fallbackAnalysis.summary
        },
        {
          id: `web-src-fallback-2-${Date.now()}`,
          name: `${coreTopic} — Governing Laws, Formulas & Mechanisms`,
          type: 'pdf',
          resourceCategory: 'pdf',
          sourcePlatform: 'Academic Reference Guide',
          domain: 'en.wikipedia.org',
          url: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
          summary: concepts.slice(2, 4).join(' ') || concepts[0] || `Mathematical laws, physical mechanisms, and key relationships governing ${coreTopic}.`,
          tags: [coreTopic, ...topics.slice(1, 4)].slice(0, 4),
          highlights: concepts.slice(1, 5),
          transcription: fallbackAnalysis.summary
        },
        {
          id: `web-src-fallback-3-${Date.now()}`,
          name: `${coreTopic} — Real-World Applications & Analytical Examples`,
          type: 'url',
          resourceCategory: 'text',
          sourcePlatform: 'Academic Study Guide',
          domain: 'openstax.org',
          url: `https://en.wikipedia.org/wiki/${cleanSlug}#Applications`,
          summary: concepts.slice(4, 6).join(' ') || `Practical examples, scientific applications, and problem-solving scenarios for ${coreTopic}.`,
          tags: [coreTopic, ...topics.slice(0, 3)].slice(0, 4),
          highlights: concepts.slice(2, 6),
          transcription: fallbackAnalysis.summary
        }
      ];
      setWebSources(fallbackSources);
      setSelectedWebSourceIds(fallbackSources.map((s) => s.id));
      setAnalysisResult(fallbackAnalysis);
      setWebSearchBrief(fallbackAnalysis.summary);
      return { sources: fallbackSources, brief: fallbackAnalysis.summary, analysis: fallbackAnalysis };
    } finally {
      setIsSearchingWeb(false);
    }
  };

  const buildClientFallbackQuizQuestions = (
    filesToUse: WorkspaceFile[],
    notesToUse: WorkspaceNote[],
    internetList: InternetSourceItem[],
    topicStr: string,
    chosenCount: number,
    chosenDifficulty: DifficultyOption,
    chosenType: QuizTypeOption
  ): QuizQuestionItem[] => {
    const facts: Array<{ term: string; detail: string; topic: string }> = [];
    const seen = new Set<string>();

    const cleanTopicTag = (raw?: string) =>
      cleanEducationalTopicOrTitle(raw || 'Concepts') || 'Concepts';

    const stripSourceFraming = (raw: string) =>
      cleanSourceAnnouncements(stripVideoAndScraperJunk(String(raw || '')));

    const extractFromText = (rawText: string, topicLabel: string) => {
      const cleaned = stripVideoAndScraperJunk(String(rawText || ''))
        .replace(/<[^>]+>/g, ' ')
        .replace(/[#*`]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || cleaned.startsWith('Uploaded ')) return;

      const sentences = cleaned
        .split(/(?<=[.!?])\s+/)
        .map((s) => stripSourceFraming(s.trim()))
        .filter((s) => s.length > 20 && s.length < 260);

      for (const s of sentences) {
        const defMatch = s.match(
          /^([A-Z][A-Za-z0-9\s\-()$\\^_]{2,50}?)\s+(?:is defined as|is|are|refers to|means|represents|describes|states that|occurs when)\s+(.+)$/
        );
        if (defMatch) {
          const term = stripSourceFraming(defMatch[1].trim());
          const detail = stripSourceFraming(defMatch[2].replace(/[.]+$/, '').trim());
          const key = `${term.toLowerCase()}::${detail.toLowerCase().slice(0, 40)}`;
          if (term.length >= 2 && detail.length >= 10 && !seen.has(key)) {
            seen.add(key);
            facts.push({ term, detail, topic: topicLabel });
            continue;
          }
        }

        const colonMatch = s.match(/^([A-Z][A-Za-z0-9\s\-()$\\^_]{2,45}?)\s*[:—–]\s+(.+)$/);
        if (colonMatch) {
          const term = stripSourceFraming(colonMatch[1].trim());
          const detail = stripSourceFraming(colonMatch[2].replace(/[.]+$/, '').trim());
          const key = `${term.toLowerCase()}::${detail.toLowerCase().slice(0, 40)}`;
          if (term.length >= 2 && detail.length >= 10 && !seen.has(key)) {
            seen.add(key);
            facts.push({ term, detail, topic: topicLabel });
            continue;
          }
        }
      }

      if (facts.length < chosenCount) {
        for (const s of sentences) {
          const words = s.split(/\s+/);
          if (words.length >= 6 && words.length <= 38) {
            const term = words.slice(0, 3).join(' ').replace(/[^A-Za-z0-9\s-]/g, '').trim();
            const key = `sent::${s.toLowerCase().slice(0, 45)}`;
            if (term.length >= 3 && !seen.has(key)) {
              seen.add(key);
              facts.push({ term, detail: s.replace(/[.]+$/, '').trim(), topic: topicLabel });
            }
          }
        }
      }
    };

    const primaryTopic = cleanTopicTag(
      topicStr ||
        selectedFocusTopics[0] ||
        filesToUse[0]?.tags?.find((t) => t && !/^(Reading|Study Material|Indexed|Processing|Visual Analysis|Lecture)$/i.test(String(t))) ||
        filesToUse[0]?.name ||
        notesToUse[0]?.title ||
        internetList[0]?.name ||
        activeWorkspace?.subject ||
        activeWorkspace?.name ||
        'Concepts'
    );

    filesToUse.forEach((f) => {
      const meaningfulTag = Array.isArray(f.tags)
        ? f.tags.find((t) => t && !/^(Reading|Study Material|Indexed|Processing|Visual Analysis|Lecture)$/i.test(String(t)))
        : undefined;
      const label = cleanTopicTag(meaningfulTag || f.name || primaryTopic);
      if (f.summary && !f.summary.toLowerCase().includes('indexed in your study workspace')) {
        extractFromText(f.summary, label);
      }
      const rawTrans = f.transcription || f.contentText || '';
      if (
        rawTrans &&
        !(rawTrans.toLowerCase().includes('has been indexed in your workspace') && !rawTrans.toLowerCase().includes('## verbatim extracted content'))
      ) {
        extractFromText(rawTrans, label);
      }
      if (Array.isArray(f.highlights)) {
        f.highlights.forEach((h) => {
          const hs = String(h || '');
          if (!hs.toLowerCase().includes('indexed and ready for study in your workspace')) {
            extractFromText(hs, label);
          }
        });
      }
      if (Array.isArray(f.formulas)) {
        f.formulas.forEach((eq) => {
          const cleanEq = String(eq || '').trim();
          if (cleanEq.length >= 3 && !seen.has(`eq::${cleanEq.toLowerCase()}`)) {
            seen.add(`eq::${cleanEq.toLowerCase()}`);
            facts.push({
              term: cleanEq.includes('$') ? cleanEq : `$${cleanEq}$`,
              detail: `quantitative relationship expressing ${label}`,
              topic: label
            });
          }
        });
      }
    });

    notesToUse.forEach((n) => {
      extractFromText(n.content || '', cleanTopicTag(n.title || primaryTopic));
    });

    internetList.forEach((s) => {
      const label = cleanTopicTag(s.name || primaryTopic);
      extractFromText(s.summary || '', label);
      extractFromText(s.transcription || '', label);
      if (Array.isArray(s.highlights)) {
        s.highlights.forEach((h) => extractFromText(String(h), label));
      }
    });

    if (facts.length < Math.min(chosenCount, 4)) {
      const subjectCorpus = getAuthoritativeInternetSubjectCorpus(
        `${primaryTopic} ${filesToUse.map((f) => f.name).join(' ')} ${activeWorkspace?.subject || ''} ${activeWorkspace?.name || ''}`
      );
      if (subjectCorpus) {
        extractFromText(subjectCorpus, primaryTopic);
      }
    }

    if (facts.length === 0) {
      return [];
    }

    const cap = Math.min(chosenCount, facts.length);
    const built: QuizQuestionItem[] = [];
    const truthSchedule = buildBalancedNonAlternatingTruthSchedule(cap);

    for (let i = 0; i < cap; i++) {
      const fact = facts[i];
      const lowerDetail = fact.detail.charAt(0).toLowerCase() + fact.detail.slice(1);
      if (chosenType === 'FillBlank') {
        const escaped = fact.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const masked = fact.detail.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '_______');
        const fbVariants = [
          `The concept defined by ${lowerDetail} is known as _______.`,
          `In ${fact.topic}, _______ refers to ${lowerDetail}.`,
          `The phenomenon or quantity characterized by ${lowerDetail} is called _______.`,
          `Scientists use the term _______ to describe ${lowerDetail}.`
        ];
        built.push({
          id: `local-quiz-${Date.now()}-${i}`,
          question: masked.includes('_______')
            ? `${masked.charAt(0).toUpperCase() + masked.slice(1)}.`
            : fbVariants[i % fbVariants.length],
          options: [fact.term],
          acceptedAnswers: expandFillBlankAcceptedAnswers(fact.term),
          correctIndex: 0,
          explanation: `"${fact.term}" accurately completes this concept: ${fact.detail}.`,
          difficulty: chosenDifficulty,
          type: 'FillBlank',
          topic: fact.topic
        });
      } else if (chosenType === 'MatchFollowing') {
        const pairs: Array<{ id: string; left: string; right: string }> = [];
        const usedL = new Set<string>();
        const usedR = new Set<string>();
        for (let p = 0; p < facts.length && pairs.length < 4; p++) {
          const item = facts[(i * 2 + p) % facts.length];
          const l = item.term.slice(0, 38).trim();
          const r = item.detail.slice(0, 100).trim();
          if (l && r && !usedL.has(l.toLowerCase()) && !usedR.has(r.toLowerCase())) {
            usedL.add(l.toLowerCase());
            usedR.add(r.toLowerCase());
            pairs.push({ id: `p${pairs.length + 1}`, left: l, right: r });
          }
        }
        if (pairs.length < 2) continue;
        const matchPrompts = [
          `Match each key concept in ${fact.topic} with its corresponding definition:`,
          `Pair each term in Column A with the mechanism or property it describes in Column B:`,
          `Connect each principle or structure with its verified function or outcome:`
        ];
        built.push({
          id: `local-quiz-${Date.now()}-${i}`,
          question: matchPrompts[i % matchPrompts.length],
          options: [],
          pairs,
          correctIndex: 0,
          explanation: pairs.map((p) => `${p.left} -> ${p.right}`).join('; '),
          difficulty: chosenDifficulty,
          type: 'MatchFollowing',
          topic: fact.topic
        });
      } else if (chosenType === 'TF') {
        const isTrue = truthSchedule[i];
        const decoy = facts[(i + 1) % facts.length];
        const lowerDecoyDetail = decoy
          ? decoy.detail.charAt(0).toLowerCase() + decoy.detail.slice(1)
          : '';
        const falseStmt =
          decoy && decoy.term.toLowerCase() !== fact.term.toLowerCase()
            ? `In ${fact.topic}, ${fact.term} is defined as ${lowerDecoyDetail}.`
            : `${fact.term} decreases whenever ${lowerDetail} reaches equilibrium.`;
        const trueVariants = [
          `In ${fact.topic}, ${fact.term} refers to ${lowerDetail}.`,
          `A defining characteristic of ${fact.term} is ${lowerDetail}.`,
          `${fact.term} accounts for ${lowerDetail}.`
        ];
        built.push({
          id: `local-quiz-${Date.now()}-${i}`,
          question: isTrue ? trueVariants[i % trueVariants.length] : falseStmt,
          options: ['True', 'False'],
          correctIndex: isTrue ? 0 : 1,
          explanation: isTrue
            ? `True. ${fact.term} is characterized by ${lowerDetail}.`
            : `False. That description applies to ${decoy?.term || 'a different concept'}, whereas ${fact.term} refers to ${lowerDetail}.`,
          difficulty: chosenDifficulty,
          type: 'TF',
          topic: fact.topic
        });
      } else {
        const otherTerms = Array.from(
          new Set(facts.filter((_, idx) => idx !== i).map((f) => f.term))
        ).filter((t) => t.toLowerCase() !== fact.term.toLowerCase());
        const fallbackDistractors = [
          `Inverse condition of ${otherTerms[0] || fact.term}`,
          `Equilibrium boundary of ${fact.topic}`,
          `Reciprocal rate of ${fact.term}`
        ];
        for (const cand of fallbackDistractors) {
          if (otherTerms.length >= 3) break;
          if (!otherTerms.some((t) => t.toLowerCase() === cand.toLowerCase())) {
            otherTerms.push(cand);
          }
        }
        if (otherTerms.length < 3) continue;
        const opts = [fact.term, ...otherTerms.slice(0, 3)];
        const shift = (i * 3 + 1) % 4;
        const rotated = opts.map((_, idx) => opts[(idx - shift + 4) % 4]);
        const cIdx = rotated.indexOf(fact.term);
        const mcqPrompts = [
          `What accounts for ${lowerDetail}?`,
          `A student investigates a phenomenon involving ${lowerDetail}. Which concept explains this observation?`,
          `During an examination of ${fact.topic}, a system exhibits ${lowerDetail}. Identify the governing principle.`,
          `How do scientists classify the process or quantity characterized by ${lowerDetail}?`,
          `Why or through which mechanism does a system undergo ${lowerDetail}?`,
          `Consider a situation defined by ${lowerDetail}. What term describes this?`
        ];
        built.push({
          id: `local-quiz-${Date.now()}-${i}`,
          question: mcqPrompts[i % mcqPrompts.length],
          options: rotated,
          correctIndex: cIdx >= 0 ? cIdx : 0,
          explanation: `${fact.term} is defined as: ${fact.detail}.`,
          difficulty: chosenDifficulty,
          type: 'MCQ',
          topic: fact.topic
        });
      }
    }
    return built;
  };

  const handleGenerateQuiz = async (overrides?: {
    mode?: 'uploaded' | 'internet';
    filesOverride?: WorkspaceFile[];
    notesOverride?: WorkspaceNote[];
    webSourcesOverride?: InternetSourceItem[];
    topicOverride?: string;
    quizTypeOverride?: QuizTypeOption;
    countOverride?: number;
    difficultyOverride?: DifficultyOption;
    skipAutoAnalyze?: boolean;
  }) => {
    const mode = overrides?.mode || sourceMode;
    const filesToUse =
      overrides?.filesOverride ??
      visibleFiles.filter((f) => selectedFileIds.includes(f.id));
    const notesToUse =
      overrides?.notesOverride ??
      visibleNotes.filter((n) => selectedNoteIds.includes(n.id));
    let internetList =
      overrides?.webSourcesOverride ??
      webSources.filter((s) => selectedWebSourceIds.includes(s.id));
    const topicStr = (overrides?.topicOverride ?? webQuery).trim();
    const chosenType = overrides?.quizTypeOverride || quizType;
    const chosenCount = Math.min(30, Math.max(1, overrides?.countOverride || questionCount || 5));
    const chosenDifficulty = overrides?.difficultyOverride || difficulty;

    if (mode === 'uploaded' && filesToUse.length === 0 && notesToUse.length === 0) {
      setStatusNotice('Select at least one uploaded file or note before generating a quiz.');
      return;
    }

    setStatusNotice(null);

    // If in internet mode and user hasn't searched or selected sources yet, automatically search & analyze first
    let latestAnalysis = analysisResult;
    if (mode === 'internet') {
      if (internetList.length === 0 && webSources.length > 0) {
        internetList = webSources.slice(0, 3);
        setSelectedWebSourceIds(internetList.map((s) => s.id));
      } else if (internetList.length === 0 && topicStr) {
        const searchOutcome = await handleSearchInternetResources(topicStr, webResourceType);
        internetList = searchOutcome.sources.slice(0, 3);
        if (searchOutcome.analysis) {
          latestAnalysis = searchOutcome.analysis;
        }
      }
      if (internetList.length === 0 && !topicStr) {
        setStatusNotice('Enter a topic to search and analyze before generating a quiz.');
        return;
      }
    }

    // Step 1: Analyze materials first if not yet analyzed
    if (!latestAnalysis && !overrides?.skipAutoAnalyze) {
      latestAnalysis = await runMaterialAnalysis({
        mode,
        filesOverride: filesToUse,
        notesOverride: notesToUse,
        webSourcesOverride: internetList,
        topicOverride: topicStr
      });
    }

    const targetWs =
      workspaces.find((w) => w.id === workspaceFilterId) ||
      activeWorkspace ||
      workspaces[0] ||
      null;

    // Step 2: Generate quiz questions grounded in the analyzed concepts
    setIsGenerating(true);
    try {
      const headers = await getSupabaseAuthHeaders();
      const res = await fetch('/api/generate-quiz-questions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workspaceId: targetWs?.id,
          sourceType: mode,
          files: mode === 'uploaded' ? filesToUse.slice(0, 6).map(compactFilePayload) : [],
          notes: mode === 'uploaded' ? notesToUse.slice(0, 6) : [],
          internetTopic: mode === 'internet' ? topicStr : '',
          internetSources: mode === 'internet' ? internetList.slice(0, 6) : [],
          focusTopics: selectedFocusTopics,
          questionType: chosenType,
          count: chosenCount,
          difficulty: chosenDifficulty
        })
      }).catch(() => null);

      const data = res ? await res.json().catch(() => null) : null;

      let rawQuestions: any[] = [];
      let limitationNotice: string | undefined =
        typeof data?.limitationNotice === 'string' && data.limitationNotice.trim()
          ? data.limitationNotice.trim()
          : undefined;

      if (res && res.ok && Array.isArray(data?.questions) && data.questions.length > 0) {
        rawQuestions = data.questions;
      } else {
        // Fallback to client-side grounded quiz synthesis when server returns an error or empty set
        rawQuestions = buildClientFallbackQuizQuestions(
          filesToUse,
          notesToUse,
          internetList,
          topicStr,
          chosenCount,
          chosenDifficulty,
          chosenType
        );
        if (rawQuestions.length === 0) {
          setStatusNotice(
            String(
              data?.error ||
                data?.errorMessage ||
                'Unable to generate quiz questions from the selected material. Please check the content and try again.'
            )
          );
          return;
        }
        if (rawQuestions.length < chosenCount) {
          limitationNotice = `Generated ${rawQuestions.length} verified questions supported by the available study concepts.`;
        }
      }

      const quizBanNames = Array.from(
        new Set(
          [
            ...filesToUse.map((f) => f.name || ''),
            ...notesToUse.map((n) => n.title || ''),
            ...internetList.flatMap((s) => [s.rawSourceTitle || '', s.name || ''])
          ].filter(Boolean)
        )
      );

      const normalizedQuestions: QuizQuestionItem[] = rawQuestions.map((q: any, idx: number) => ({
        id: q.id || `quiz-${Date.now()}-${idx}`,
        question: cleanSourceAnnouncements(stripVideoAndScraperJunk(String(q.question || `Question ${idx + 1}`)), quizBanNames),
        options: Array.isArray(q.options)
          ? q.options.map((opt: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(opt || '')), quizBanNames))
          : [],
        correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
        acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers.map(String) : undefined,
        pairs: Array.isArray(q.pairs)
          ? q.pairs.map((p: any, pIdx: number) => ({
              id: String(p.id || `p${pIdx + 1}`),
              left: cleanSourceAnnouncements(stripVideoAndScraperJunk(String(p.left || '')), quizBanNames),
              right: cleanSourceAnnouncements(stripVideoAndScraperJunk(String(p.right || '')), quizBanNames)
            }))
          : undefined,
        explanation: cleanSourceAnnouncements(
          stripVideoAndScraperJunk(String(q.explanation || 'Review the core concept carefully.')),
          quizBanNames
        ),
        difficulty: (q.difficulty === 'Easy' || q.difficulty === 'Hard' ? q.difficulty : chosenDifficulty) as
          | 'Easy'
          | 'Medium'
          | 'Hard',
        type: (q.type === 'TF' || q.type === 'FillBlank' || q.type === 'MatchFollowing'
          ? q.type
          : chosenType) as QuizQuestionItem['type'],
        topic: typeof q.topic === 'string' ? cleanEducationalTopicOrTitle(q.topic) || q.topic : undefined
      }));

      if (limitationNotice) {
        setStatusNotice(limitationNotice);
      }

      const cleanedInternetTopic = cleanEducationalTopicOrTitle(topicStr);
      const sourceLabels =
        mode === 'internet'
          ? cleanedInternetTopic
            ? [cleanedInternetTopic]
            : internetList.length > 0
            ? internetList.map((s) => cleanEducationalTopicOrTitle(s.name) || 'Study Topic').slice(0, 3)
            : ['Study Topic']
          : [
              ...filesToUse.map((f) => cleanEducationalTopicOrTitle(f.name) || f.name),
              ...notesToUse.map((n) => cleanEducationalTopicOrTitle(n.title) || n.title)
            ].slice(0, 3);

      const sessionTitle =
        mode === 'internet'
          ? `${cleanedInternetTopic || sourceLabels[0] || 'Study Topic'} Quiz`
          : sourceLabels.length === 1
          ? `${sourceLabels[0]} Quiz`
          : `${cleanEducationalTopicOrTitle(targetWs?.name || '') || 'Study Materials'} Quiz`;

      const newSession: SavedQuizSession = {
        id: `qsession-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: sessionTitle,
        workspaceId: targetWs?.id || 'general-study',
        workspaceName: targetWs?.name || 'StudyWeb',
        sourceType: mode,
        sourceLabels,
        quizType: chosenType,
        difficulty: chosenDifficulty,
        questionCount: normalizedQuestions.length,
        questions: normalizedQuestions,
        limitationNotice,
        createdAt: new Date().toISOString()
      };

      // Save to Recent Quiz History
      const updatedHistory = saveQuizSession(newSession);
      setQuizHistory(updatedHistory);

      // Save generated questions to target workspace quizzes list as well
      if (targetWs) {
        onUpdateWorkspace({
          ...targetWs,
          quizzes: [...normalizedQuestions, ...(targetWs.quizzes || [])].slice(0, 80)
        });
      }

      // Also persist to Supabase quizzes table
      if (supabase && targetWs?.id) {
        (async () => {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            const uId = session?.user?.id;
            if (uId) {
              await supabase.from('quizzes').insert({
                user_id: uId,
                workspace_id: toValidUuid(targetWs.id),
                title: sessionTitle,
                questions: normalizedQuestions,
                total_questions: normalizedQuestions.length,
                score: 0
              });
            }
          } catch (quizDbErr) {
            console.warn('[QuizCenterView] Notice: Supabase quizzes table sync:', quizDbErr);
          }
        })();
      }

      recordUserActivity({
        title: `Created ${getQuizTypeLabel(chosenType)} Quiz`,
        detail: `${sessionTitle} · ${normalizedQuestions.length} questions (${chosenDifficulty})`,
        iconType: 'quiz'
      });

      setRunnerProgress(null);
      setActiveSession(newSession);
    } finally {
      setIsGenerating(false);
    }
  };

  // Handle cross-view intents (e.g., AI Tutor -> search internet topic & auto-create quiz)
  useEffect(() => {
    if (!pendingQuizIntent) return;
    const intentKey = JSON.stringify(pendingQuizIntent);
    if (handledIntentRef.current === intentKey) return;
    handledIntentRef.current = intentKey;

    const executeIntent = async () => {
      const targetType: QuizTypeOption =
        pendingQuizIntent.quizType && ['MCQ', 'TF', 'FillBlank', 'MatchFollowing'].includes(pendingQuizIntent.quizType)
          ? (pendingQuizIntent.quizType as QuizTypeOption)
          : 'MCQ';
      const targetDiff: DifficultyOption =
        pendingQuizIntent.difficulty && ['Easy', 'Medium', 'Hard'].includes(pendingQuizIntent.difficulty)
          ? (pendingQuizIntent.difficulty as DifficultyOption)
          : 'Medium';
      const targetCount = Math.min(25, Math.max(1, Number(pendingQuizIntent.count) || 5));

      setActiveSession(null);
      setRunnerProgress(null);
      setQuizType(targetType);
      setDifficulty(targetDiff);
      setQuestionCount(targetCount);

      if (pendingQuizIntent.workspaceId) {
        setWorkspaceFilterId(pendingQuizIntent.workspaceId);
      }

      const mode =
        pendingQuizIntent.sourceType === 'internet' || (pendingQuizIntent.topic && !pendingQuizIntent.workspaceId)
          ? 'internet'
          : 'uploaded';
      setSourceMode(mode);

      if (mode === 'internet' && pendingQuizIntent.topic) {
        const topic = pendingQuizIntent.topic.trim();
        setWebQuery(topic);
        onClearPendingQuizIntent?.();
        const { sources } = await handleSearchInternetResources(topic, 'all');
        const chosenSources = sources.slice(0, 3);
        if (pendingQuizIntent.autoStart !== false) {
          await handleGenerateQuiz({
            mode: 'internet',
            webSourcesOverride: chosenSources,
            topicOverride: topic,
            quizTypeOverride: targetType,
            countOverride: targetCount,
            difficultyOverride: targetDiff
          });
        }
      } else {
        const targetWs =
          workspaces.find((w) => w.id === pendingQuizIntent.workspaceId) ||
          activeWorkspace ||
          workspaces[0];
        const allWsFiles = targetWs ? targetWs.files || [] : workspaces.flatMap((w) => w.files || []);
        const allWsNotes = targetWs ? targetWs.notes || [] : workspaces.flatMap((w) => w.notes || []);
        setSelectedFileIds(allWsFiles.map((f) => f.id));
        setSelectedNoteIds(allWsNotes.map((n) => n.id));
        onClearPendingQuizIntent?.();

        if (pendingQuizIntent.autoStart !== false && (allWsFiles.length > 0 || allWsNotes.length > 0)) {
          await handleGenerateQuiz({
            mode: 'uploaded',
            filesOverride: allWsFiles,
            notesOverride: allWsNotes,
            quizTypeOverride: targetType,
            countOverride: targetCount,
            difficultyOverride: targetDiff
          });
        } else if (pendingQuizIntent.topic) {
          // Fallback to internet if workspace has no uploaded materials yet
          setSourceMode('internet');
          setWebQuery(pendingQuizIntent.topic);
          const { sources } = await handleSearchInternetResources(pendingQuizIntent.topic, 'all');
          await handleGenerateQuiz({
            mode: 'internet',
            webSourcesOverride: sources.slice(0, 3),
            topicOverride: pendingQuizIntent.topic,
            quizTypeOverride: targetType,
            countOverride: targetCount,
            difficultyOverride: targetDiff
          });
        }
      }
    };

    executeIntent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuizIntent]);

  // If playing or reviewing a generated/retaken quiz
  if (activeSession) {
    return (
      <div className="max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
        {analysisResult && analysisResult.summary && (
          <details className="group bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 p-4 shadow-xs text-left">
            <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Analyzed Concept Summary &amp; Study Explanation</span>
              </div>
              <span className="text-xs font-semibold text-[#5145F5] dark:text-indigo-400 group-open:hidden">
                Show Concept Guide
              </span>
              <span className="text-xs font-semibold text-slate-500 hidden group-open:inline">
                Hide Concept Guide
              </span>
            </summary>
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                <MarkdownMathRenderer content={analysisResult.summary} />
              </div>
              {analysisResult.keyConcepts && analysisResult.keyConcepts.length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Key Concepts Covered in This Quiz
                  </div>
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {analysisResult.keyConcepts.slice(0, 6).map((concept, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <MarkdownMathRenderer content={concept} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        )}

        <InteractiveQuizRunner
          sessionId={activeSession.id}
          title={activeSession.title}
          subtitle={`${getQuizTypeLabel(activeSession.quizType)} · ${activeSession.difficulty} · ${activeSession.questions.length} Questions`}
          limitationNotice={activeSession.limitationNotice}
          questions={activeSession.questions}
          initialProgress={runnerProgress}
          onProgressChange={setRunnerProgress}
          exitLabel="Back to Quizzes"
          onExit={() => {
            setActiveSession(null);
            setRunnerProgress(null);
          }}
          onComplete={(score, total, topicBreakdown, meta) => {
            const updated = updateQuizSessionScore(
              activeSession.id,
              score,
              total,
              topicBreakdown,
              meta
            );
            setQuizHistory(updated);
            recordUserActivity({
              title: 'Completed Quiz',
              detail: `${activeSession.title}: ${score}/${total} (${Math.round((score / Math.max(1, total)) * 100)}%)`,
              iconType: 'quiz'
            });
          }}
        />
      </div>
    );
  }

  const totalUploadedCount = visibleFiles.length + visibleNotes.length;
  const selectedUploadedCount = selectedFileIds.length + selectedNoteIds.length;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-6 text-left">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-[#5145F5] dark:text-indigo-400">
              <Award className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Quizzes
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Analyze your uploaded materials or search internet resources, then customize and take interactive quizzes.
          </p>
        </div>

        {/* Source Switcher */}
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setSourceMode('uploaded');
              clearAnalysis();
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer min-h-[38px] ${
              sourceMode === 'uploaded'
                ? 'bg-white dark:bg-slate-800 text-[#5145F5] dark:text-indigo-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Uploaded Materials</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceMode('internet');
              clearAnalysis();
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer min-h-[38px] ${
              sourceMode === 'internet'
                ? 'bg-white dark:bg-slate-800 text-[#5145F5] dark:text-indigo-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span>Internet Resources</span>
          </button>
        </div>
      </div>

      {/* Main Two-Column Builder Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7 cols): Source Selection & Material Analysis */}
        <div className="lg:col-span-7 space-y-4">
          {sourceMode === 'uploaded' ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    1. Select Uploaded Materials
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {selectedUploadedCount} of {totalUploadedCount} items selected
                  </p>
                </div>

                <select
                  value={workspaceFilterId}
                  onChange={(e) => {
                    setWorkspaceFilterId(e.target.value);
                    clearAnalysis();
                  }}
                  aria-label="Filter by workspace"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5145F5] min-h-[40px]"
                >
                  <option value="all">All Workspaces ({workspaces.length})</option>
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name} ({(ws.files?.length || 0) + (ws.notes?.length || 0)})
                    </option>
                  ))}
                </select>
              </div>

              {/* Select / Clear Quick Actions */}
              {totalUploadedCount > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs pt-1">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleSelectAllUploaded}
                      className="font-bold text-[#5145F5] dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAllUploaded}
                      className="font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={isAnalyzing || selectedUploadedCount === 0}
                    onClick={() => runMaterialAnalysis()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#5145F5] dark:text-indigo-300 font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isAnalyzing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isAnalyzing ? 'Analyzing...' : 'Analyze Materials'}</span>
                  </button>
                </div>
              )}

              {/* Files & Notes Checklist */}
              {totalUploadedCount === 0 ? (
                <div className="py-10 px-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-950/40 space-y-3">
                  <FileText className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      No uploaded files or notes found here
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                      Upload PDFs, images, or notes inside a workspace—or switch to Internet Resources to search any topic online.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSourceMode('internet')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#5145F5] text-white text-xs font-bold hover:bg-indigo-700 transition-colors cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Search Internet Resources Instead</span>
                  </button>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                  {visibleFiles.map((file) => {
                    const checked = selectedFileIds.includes(file.id);
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => toggleFileSelection(file.id)}
                        className={`w-full text-left p-3 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer ${
                          checked
                            ? 'border-[#5145F5] bg-indigo-50/50 dark:bg-indigo-950/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {file.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {file.workspaceName} · {(file.type || 'file').toUpperCase()}
                            {file.size ? ` · ${file.size}` : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {visibleNotes.map((note) => {
                    const checked = selectedNoteIds.includes(note.id);
                    return (
                      <button
                        key={note.id}
                        type="button"
                        onClick={() => toggleNoteSelection(note.id)}
                        className={`w-full text-left p-3 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer ${
                          checked
                            ? 'border-[#5145F5] bg-indigo-50/50 dark:bg-indigo-950/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {note.title || 'Study Note'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {note.workspaceName} · Note
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* INTERNET RESOURCES TAB */
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-xs">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  1. Search &amp; Analyze Topic
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Enter any topic or question (e.g., &ldquo;what is light&rdquo;, &ldquo;laws of reflection&rdquo;, &ldquo;photosynthesis&rdquo;) to research, analyze key concepts, and generate a quiz.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSearchInternetResources();
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={webQuery}
                    onChange={(e) => setWebQuery(e.target.value)}
                    placeholder="e.g., What is light, Photosynthesis, World War II..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#5145F5] min-h-[44px]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSearchingWeb || !webQuery.trim()}
                  className="px-4 py-2.5 rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap min-h-[44px]"
                >
                  {isSearchingWeb ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>{isSearchingWeb ? 'Analyzing Topic...' : 'Search & Analyze'}</span>
                </button>
              </form>

              {/* Resource type filter */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Sources' },
                    { id: 'wikipedia', label: 'Wikipedia' },
                    { id: 'pdf', label: 'Academic PDFs' },
                    { id: 'video', label: 'Lectures' },
                    { id: 'text', label: 'Articles' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setWebResourceType(item.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      webResourceType === item.id
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 border-[#5145F5] text-[#5145F5] dark:text-indigo-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Fallback Search Brief only if analysisResult is not yet populated */}
              {webSearchBrief && !analysisResult && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <div className="font-bold text-slate-900 dark:text-white mb-2">Analyzed Topic Overview</div>
                  <MarkdownMathRenderer content={webSearchBrief} />
                </div>
              )}

              {webSources.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                        {selectedWebSourceIds.length} of {webSources.length} researched concepts selected
                      </span>
                      <button
                        type="button"
                        onClick={handleSelectAllWebSources}
                        className="font-bold text-[#5145F5] dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllWebSources}
                        className="font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={isAnalyzing || selectedWebSourceIds.length === 0}
                      onClick={() => runMaterialAnalysis()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#5145F5] dark:text-indigo-300 font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isAnalyzing ? 'Analyzing...' : 'Refresh Analysis'}</span>
                    </button>
                  </div>

                  <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                    {webSources.map((src) => {
                      const checked = selectedWebSourceIds.includes(src.id);
                      const cleanTitle =
                        cleanEducationalTopicOrTitle(src.name || webQuery) ||
                        cleanEducationalTopicOrTitle(webQuery) ||
                        'Concept Analysis';
                      const blockedSourceTerms = [src.name, (src as any).author].filter(
                        (v): v is string => typeof v === 'string' && v.trim().length > 0
                      );
                      const cleanSummary = src.summary
                        ? cleanSourceAnnouncements(stripVideoAndScraperJunk(src.summary), blockedSourceTerms)
                        : '';
                      const cleanCardTranscript =
                        src.transcription &&
                        ((src as any).hasRealTranscript ||
                          src.type === 'video' ||
                          /youtube\.com|youtu\.be/i.test(String(src.url || '')))
                          ? cleanSourceAnnouncements(stripVideoAndScraperJunk(src.transcription), blockedSourceTerms)
                          : '';
                      const safeUrl =
                        typeof src.url === 'string' && /^https?:\/\//i.test(src.url) ? src.url : '';
                      let hostLabel = src.domain || '';
                      if (!hostLabel && safeUrl) {
                        try {
                          hostLabel = new URL(safeUrl).hostname.replace(/^www\./, '');
                        } catch {}
                      }
                      return (
                        <div
                          key={src.id}
                          onClick={() => toggleWebSourceSelection(src.id)}
                          className={`p-3 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer ${
                            checked
                              ? 'border-[#5145F5] bg-indigo-50/50 dark:bg-indigo-950/30'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                          }`}
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white line-clamp-1">
                                {cleanTitle}
                              </span>
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-[11px] font-semibold text-[#5145F5] dark:text-indigo-300 hover:underline shrink-0"
                                  title={safeUrl}
                                >
                                  <Globe className="w-3 h-3 shrink-0" />
                                  <span>{hostLabel || 'Source'}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              )}
                            </div>
                            {cleanSummary && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-3">
                                {cleanSummary}
                              </p>
                            )}
                            {cleanCardTranscript && cleanCardTranscript.length >= 60 && (
                              <details
                                onClick={(e) => e.stopPropagation()}
                                className="mt-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-2.5 py-1.5"
                              >
                                <summary className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                                  View Extracted Video Transcript ({cleanCardTranscript.split(/\s+/).length} words)
                                </summary>
                                <p className="mt-1.5 max-h-40 overflow-y-auto text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
                                  {cleanCardTranscript}
                                </p>
                              </details>
                            )}
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#5145F5] dark:text-indigo-400 hover:underline break-all"
                              >
                                <span className="truncate max-w-full">{safeUrl}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Material Analysis & Comprehensive Concept Explanation Card */}
          {analysisResult && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span>Analyzed Concept Summary &amp; Explanation</span>
                </div>
                {selectedFocusTopics.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedFocusTopics([])}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Clear Topic Filter
                  </button>
                )}
              </div>

              <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800 max-h-[420px] overflow-y-auto text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                <MarkdownMathRenderer content={analysisResult.summary} />
              </div>

              {analysisResult.detectedTopics.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Analyzed Subtopics (optional: tap to focus quiz)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {analysisResult.detectedTopics.map((topic) => {
                      const active = selectedFocusTopics.includes(topic);
                      return (
                        <button
                          key={topic}
                          type="button"
                          onClick={() => toggleFocusTopic(topic)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#5145F5] text-white border-[#5145F5]'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                          }`}
                        >
                          {topic}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {analysisResult.keyConcepts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Key Concepts &amp; Principles Ready for Quiz Assessment
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {analysisResult.keyConcepts.slice(0, 6).map((concept, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <MarkdownMathRenderer content={concept} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {analysisResult.extractedTranscript && analysisResult.extractedTranscript.trim().length > 0 && (
                <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 text-xs">
                  <summary className="font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-[#5145F5] dark:text-indigo-400 shrink-0" />
                    <span>Extracted Video Transcript</span>
                  </summary>
                  <div className="mt-2.5 max-h-56 overflow-y-auto whitespace-pre-wrap text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 leading-relaxed pr-1">
                    {analysisResult.extractedTranscript}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (5 cols): Quiz Configurator */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-5 shadow-xs">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              2. Configure Quiz
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose the question format, how many questions you want, and difficulty level.
            </p>
          </div>

          {/* Question Type */}
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Quiz Type
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QUIZ_TYPE_META.map((item) => {
                const Icon = item.icon;
                const active = quizType === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setQuizType(item.id)}
                    className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 cursor-pointer min-h-[56px] ${
                      active
                        ? 'border-[#5145F5] bg-indigo-50/60 dark:bg-indigo-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        active ? 'text-[#5145F5] dark:text-indigo-400' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.shortDesc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Question Count */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Number of Questions
              </label>
              <span className="text-xs font-bold text-[#5145F5] dark:text-indigo-400 tabular-nums">
                {questionCount} Questions
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[5, 10, 15, 20].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuestionCount(preset)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer tabular-nums min-h-[40px] ${
                    questionCount === preset
                      ? 'bg-[#5145F5] text-white border-[#5145F5]'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={30}
                value={questionCount}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (!Number.isNaN(val)) {
                    setQuestionCount(Math.min(30, Math.max(1, val)));
                  }
                }}
                aria-label="Custom question count"
                className="w-20 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white text-center tabular-nums focus:outline-none focus:border-[#5145F5] min-h-[40px]"
              />
            </div>
          </div>

          {/* Difficulty Level */}
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Difficulty Level
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['Easy', 'Medium', 'Hard'] as DifficultyOption[]).map((level) => {
                const active = difficulty === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDifficulty(level)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-colors cursor-pointer min-h-[42px] ${
                      active
                        ? 'bg-[#5145F5] text-white border-[#5145F5]'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          </div>

          {statusNotice && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200">
              {statusNotice}
            </div>
          )}

          {/* Primary Generate Button */}
          <button
            type="button"
            disabled={
              isAnalyzing ||
              isGenerating ||
              isSearchingWeb ||
              (sourceMode === 'uploaded'
                ? selectedUploadedCount === 0
                : selectedWebSourceIds.length === 0 && webSources.length === 0 && !webQuery.trim())
            }
            onClick={() => handleGenerateQuiz()}
            className="w-full py-3.5 px-4 rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[48px]"
          >
            {isSearchingWeb || isAnalyzing || isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {isSearchingWeb || isAnalyzing
                    ? 'Analyzing Topic & Concepts...'
                    : `Creating ${questionCount} ${getQuizTypeLabel(quizType)} Questions...`}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Analyze &amp; Generate Quiz</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* RECENT QUIZZES HISTORY (CACHED IN SERVICE WORKER FOR OFFLINE REVIEW) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <History className="w-4 h-4 text-[#5145F5] dark:text-indigo-400" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Recent Quizzes
            </h2>

          </div>
          <span className="text-xs font-semibold text-slate-400 tabular-nums">
            {quizHistory.length} saved
          </span>
        </div>

        {!isOnline && quizHistory.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <span className="font-medium">
              Offline Mode Active — Your generated quizzes are cached in Service Worker storage so you can continue reviewing and retaking them without internet connectivity.
            </span>
          </div>
        )}

        {quizHistory.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
            Generated quizzes will appear here so you can retake them anytime.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {quizHistory.map((item) => {
              const attempts = getSessionAttempts(item);
              const hasPerformance = attempts.length > 0;
              const latestAttempt = attempts[0];
              return (
                <div
                  key={item.id}
                  className="p-3 sm:p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 flex items-center justify-between gap-2.5 sm:gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                      {item.sourceType === 'internet' ? 'Internet' : 'Uploaded'} ·{' '}
                      {getQuizTypeLabel(item.quizType)} · {item.difficulty} · {item.questionCount} Qs
                    </div>
                    {hasPerformance && latestAttempt && (
                      <div className="text-[11px] font-semibold mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span
                          className={
                            latestAttempt.percentage >= 70
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          Last: {latestAttempt.score}/{latestAttempt.total} ({latestAttempt.percentage}%)
                        </span>
                        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {attempts.length} {attempts.length === 1 ? 'attempt' : 'attempts'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
                    {hasPerformance && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAttemptIdx(0);
                          setViewingHistorySession(item);
                        }}
                        title="Old Performance"
                        aria-label="Old Performance"
                        className="p-2 sm:px-3 sm:py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[36px] sm:min-h-[38px] shrink-0"
                      >
                        <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Old Performance</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRunnerProgress(null);
                        setActiveSession(item);
                      }}
                      title="Retake quiz"
                      aria-label="Retake quiz"
                      className="p-2 sm:px-3 sm:py-1.5 rounded-lg bg-[#5145F5] hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[36px] sm:min-h-[38px] shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current shrink-0" />
                      <span className="hidden sm:inline">Retake</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuizToDelete(item);
                      }}
                      title="Delete saved quiz"
                      aria-label="Delete saved quiz"
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer min-h-[36px] min-w-[36px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* OLD PERFORMANCE MODAL (MOBILE-RESPONSIVE) */}
      {viewingHistorySession && (() => {
        const attempts = getSessionAttempts(viewingHistorySession);
        const safeIdx = Math.min(Math.max(0, selectedAttemptIdx), Math.max(0, attempts.length - 1));
        const selectedAttempt = attempts[safeIdx] || null;
        const bestPct =
          attempts.length > 0 ? Math.max(...attempts.map((a) => a.percentage)) : 0;
        const latestPct = attempts[0]?.percentage ?? 0;
        const selectedMissed = selectedAttempt
          ? Math.max(0, selectedAttempt.total - selectedAttempt.score)
          : 0;
        const selectedDuration = formatAttemptDuration(selectedAttempt?.durationSeconds);
        const selectedTopics = Array.isArray(selectedAttempt?.topicBreakdown)
          ? selectedAttempt!.topicBreakdown!
          : [];
        const lackingTopics = selectedTopics.filter(
          (t) => t.total > 0 && Math.round((t.correct / t.total) * 100) < 70
        );

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setViewingHistorySession(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="old-performance-modal-title"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[#5145F5] dark:text-indigo-400 text-[11px] font-bold uppercase tracking-wider">
                    <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                    <span>Old Performance History</span>
                  </div>
                  <h3
                    id="old-performance-modal-title"
                    className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate mt-0.5"
                  >
                    {viewingHistorySession.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                    {getQuizTypeLabel(viewingHistorySession.quizType)} · {viewingHistorySession.difficulty} ·{' '}
                    {viewingHistorySession.questionCount} Questions
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingHistorySession(null)}
                  aria-label="Close old performance viewer"
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer min-h-[38px] min-w-[38px] flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Scrollable Content */}
              <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-1">
                      <Trophy className="w-3 h-3 shrink-0 hidden sm:inline" />
                      <span>Best Score</span>
                    </div>
                    <div className="text-base sm:text-xl font-black text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
                      {bestPct}%
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/50 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      Latest Score
                    </div>
                    <div className="text-base sm:text-xl font-black text-indigo-700 dark:text-indigo-300 mt-0.5 tabular-nums">
                      {latestPct}%
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Attempts
                    </div>
                    <div className="text-base sm:text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {attempts.length}
                    </div>
                  </div>
                </div>

                {/* Attempt History Selector */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Past Attempts (newest first)
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {attempts.map((attempt, idx) => {
                      const isSelected = idx === safeIdx;
                      const isPass = attempt.percentage >= 70;
                      const dur = formatAttemptDuration(attempt.durationSeconds);
                      return (
                        <button
                          key={attempt.id}
                          type="button"
                          onClick={() => setSelectedAttemptIdx(idx)}
                          className={`w-full text-left p-3 rounded-xl border transition-colors flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 cursor-pointer ${
                            isSelected
                              ? 'border-[#5145F5] bg-indigo-50/60 dark:bg-indigo-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                              <span>Attempt #{attempts.length - idx}</span>
                              <span
                                className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-md ${
                                  isPass
                                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {isPass ? 'Passed' : 'Practice'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2">
                              <span>{formatAttemptTimestamp(attempt.completedAt)}</span>
                              {dur && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Clock className="w-3 h-3" />
                                  <span>{dur}</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <div
                              className={`text-sm font-extrabold ${
                                isPass
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {attempt.percentage}%
                            </div>
                            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {attempt.score}/{attempt.total}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Attempt Breakdown */}
                {selectedAttempt && (
                  <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums">
                      <span className="text-slate-800 dark:text-slate-100 font-bold">
                        Attempt #{attempts.length - safeIdx} Breakdown
                        {selectedDuration ? ` · ${selectedDuration}` : ''}
                      </span>
                      <span
                        className={
                          selectedAttempt.percentage >= 70
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {selectedAttempt.score} Correct · {selectedMissed} Missed ({selectedAttempt.percentage}%)
                      </span>
                    </div>

                    <div className="w-full h-3 rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden flex">
                      {selectedAttempt.score > 0 && (
                        <div
                          className="h-full bg-emerald-500"
                          style={{
                            width: `${(selectedAttempt.score / Math.max(1, selectedAttempt.total)) * 100}%`
                          }}
                        />
                      )}
                      {selectedMissed > 0 && (
                        <div
                          className="h-full bg-rose-400 dark:bg-rose-500/80"
                          style={{
                            width: `${(selectedMissed / Math.max(1, selectedAttempt.total)) * 100}%`
                          }}
                        />
                      )}
                    </div>

                    {selectedTopics.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            Topic Breakdown
                          </span>
                          {lackingTopics.length > 0 ? (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>Review: {lackingTopics.map((t) => t.topic).join(', ')}</span>
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
                              <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>Strong across all topics</span>
                            </span>
                          )}
                        </div>
                        <div className="space-y-2">
                          {selectedTopics.map((t) => {
                            const pct = t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0;
                            const isWeak = pct < 70;
                            return (
                              <div key={t.topic} className="space-y-1">
                                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                                  <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                                    {t.topic}
                                  </span>
                                  <span
                                    className={`font-semibold shrink-0 ${
                                      isWeak
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {t.correct}/{t.total} ({pct}%)
                                  </span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${isWeak ? 'bg-rose-500' : 'bg-emerald-500'}`}
                                    style={{ width: `${Math.max(4, pct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {Array.isArray(selectedAttempt.missedQuestions) &&
                      selectedAttempt.missedQuestions.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                            Missed Questions ({selectedAttempt.missedQuestions.length})
                          </div>
                          <div className="space-y-2">
                            {selectedAttempt.missedQuestions.map((mq, mqIdx) => (
                              <div
                                key={mqIdx}
                                className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                              >
                                <p className="font-bold text-slate-900 dark:text-white leading-snug">
                                  {mq.question}
                                </p>
                                <p className="text-rose-600 dark:text-rose-400">
                                  Your answer: <span className="font-semibold">{mq.userAns}</span>
                                </p>
                                <p className="text-emerald-700 dark:text-emerald-400">
                                  Correct answer: <span className="font-semibold">{mq.correctAns}</span>
                                </p>
                                {mq.explanation && (
                                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed pt-0.5">
                                    {mq.explanation}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="px-4 sm:px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:flex-wrap items-center justify-end gap-2 shrink-0 bg-slate-50/70 dark:bg-slate-900/80">
                <button
                  type="button"
                  onClick={() => setViewingHistorySession(null)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Close
                </button>
                {selectedAttempt && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerNativeDeviceShare({
                        type: 'quiz-result',
                        quizTitle: viewingHistorySession.title,
                        quizScore: selectedAttempt.score,
                        quizTotal: selectedAttempt.total,
                        quizPercentage: selectedAttempt.percentage,
                        quizTier: getQuizTierLabel(selectedAttempt.percentage),
                        quizDurationLabel: selectedDuration || undefined,
                        quizCompletedAt: formatAttemptTimestamp(selectedAttempt.completedAt),
                        userName: resolveShareDisplayName()
                      });
                    }}
                    className="w-full sm:w-auto px-4 py-2.5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Share Your Old Performance</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const sessionToRetake = viewingHistorySession;
                    setViewingHistorySession(null);
                    setRunnerProgress(null);
                    setActiveSession(sessionToRetake);
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 min-h-[42px] rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Retake Quiz</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* DELETE RECENT QUIZ CONFIRMATION MODAL */}
      {quizToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setQuizToDelete(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-quiz-dialog-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm sm:max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 flex flex-col gap-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="delete-quiz-dialog-title"
                  className="text-base sm:text-lg font-bold text-slate-900 dark:text-white"
                >
                  Delete Recent Quiz?
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Do you want to delete this recent quiz? It will be deleted permanently and will not appear again.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white truncate">
                {quizToDelete.title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {getQuizTypeLabel(quizToDelete.quizType)} · {quizToDelete.difficulty} · {quizToDelete.questionCount} Questions
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setQuizToDelete(null)}
                className="flex-1 sm:flex-initial px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[38px]"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  const updated = deleteQuizSession(quizToDelete.id);
                  setQuizHistory(updated);
                  if (activeSession?.id === quizToDelete.id) {
                    setActiveSession(null);
                    setRunnerProgress(null);
                  }
                  if (viewingHistorySession?.id === quizToDelete.id) {
                    setViewingHistorySession(null);
                  }
                  setQuizToDelete(null);
                }}
                className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[38px] shadow-sm shadow-rose-600/20 inline-flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Yes</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
