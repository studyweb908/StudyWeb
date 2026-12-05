import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import confetti from 'canvas-confetti';
import {
  RotateCw,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Bookmark,
  Plus,
  Trash2,
  Pencil,
  Globe,
  Folder,
  Trophy,
  Shuffle,
  RefreshCw,
  Search,
  Check,
  X,
  FileText,
  CheckSquare,
  Square,
  ExternalLink,
  Loader2,
  BookOpen,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Layers,
  AlertCircle,
  Sparkles
} from 'lucide-react';
import { NavIcon } from './NavIcons';
import { FlashcardItem, Workspace, WorkspaceFile, WorkspaceNote } from './WorkspaceTypes';
import { supabase } from '../../lib/supabase';
import { toValidUuid } from '../../utils/uuid';
import { StudyTrackerService } from '../../services/StudyTrackerService';
import { getActiveUserIdSync, recordUserActivity } from '../../utils/userActivity';
import {
  playCardFlipSound,
  playCardSuccessSound,
  playCardAgainSound,
  playSessionCompleteSound
} from '../../utils/soundEffects';
import MarkdownMathRenderer from './MarkdownMathRenderer';

export interface FlashcardStudySessionProps {
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  onSelectWorkspace?: (ws: Workspace | null) => void;
  onUpdateWorkspace?: (updatedWorkspace: Workspace) => void;
  scopedToWorkspace?: boolean;
}

interface InternetSourceItem {
  id: string;
  name: string;
  type?: string;
  sourcePlatform?: string;
  domain?: string;
  url?: string;
  summary?: string;
  transcription?: string;
  highlights?: string[];
}

interface SavedInternetDeck {
  id: string;
  title: string;
  topic: string;
  coverageSummary?: string;
  questionSummaries?: string[];
  cards: FlashcardItem[];
  createdAt: string;
}

interface MaterialAnalysisResult {
  summary: string;
  detectedTopics: string[];
  keyConcepts: string[];
  recommendedCardCount?: number;
}

interface PendingDeckOverview {
  title: string;
  topic: string;
  coverageSummary: string;
  thematicPillars?: string[];
  questionSummaries: string[];
  cards: FlashcardItem[];
  sourceMode: 'uploaded' | 'internet';
  targetWorkspaceId?: string;
  limitationNotice?: string;
}

const INTERNET_DECKS_KEY_PREFIX = 'studyweb_internet_flashcard_decks_v1_';

function getInternetDecksStorageKey(): string {
  const uid = getActiveUserIdSync() || 'anonymous';
  return `${INTERNET_DECKS_KEY_PREFIX}${uid}`;
}

function loadSavedInternetDecks(): SavedInternetDeck[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getInternetDecksStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedInternetDecks(decks: SavedInternetDeck[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getInternetDecksStorageKey(), JSON.stringify(decks.slice(0, 30)));
  } catch {}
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

/**
 * 110% AI-Generated Emblem Spark SVG + Custom Styling (Zero Purple & Zero Blue)
 */
function AiStarburstIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="aiGoldMintGrad" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#FB923C" />
        </linearGradient>
      </defs>
      <path
        d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"
        fill="url(#aiGoldMintGrad)"
      />
      <path
        d="M19 16L19.8 18.2L22 19L19.8 19.8L19 22L18.2 19.8L16 19L18.2 18.2L19 16Z"
        fill="#A7F3D0"
      />
    </svg>
  );
}

export default function FlashcardStudySession({
  workspaces = [],
  activeWorkspace = null,
  onUpdateWorkspace,
  scopedToWorkspace = false
}: FlashcardStudySessionProps) {
  // Saved Internet Flashcard Decks
  const [internetDecks, setInternetDecks] = useState<SavedInternetDeck[]>(() => loadSavedInternetDecks());

  // 1. Source Builder State — Strictly 2 options: Uploaded Materials OR Internet Resources
  const [sourceMode, setSourceMode] = useState<'uploaded' | 'internet'>('uploaded');
  const [isBuilderOpen, setIsBuilderOpen] = useState<boolean>(true);

  // Uploaded Materials Selection
  const [workspaceFilterId, setWorkspaceFilterId] = useState<string>(() =>
    scopedToWorkspace && activeWorkspace ? activeWorkspace.id : activeWorkspace?.id || 'all'
  );
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>([]);

  // Internet Resources Search & Topic Generation
  const [webQuery, setWebQuery] = useState('');
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [webSearchBrief, setWebSearchBrief] = useState('');
  const [webSources, setWebSources] = useState<InternetSourceItem[]>([]);
  const [selectedWebSourceIds, setSelectedWebSourceIds] = useState<string[]>([]);

  // Flashcards Generation Options
  const [genCardCount, setGenCardCount] = useState<number>(6);
  const [genDifficulty, setGenDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  // Preliminary Document Analysis State (Queries Supabase & RAG before creating flashcards)
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<MaterialAnalysisResult | null>(null);
  const [selectedFocusTopics, setSelectedFocusTopics] = useState<string[]>([]);

  // 2. Pre-Flashcard Reading Overview Gate ("Summary -> auto read check -> I have read it (+XP) -> Reveal Cards")
  const [pendingOverview, setPendingOverview] = useState<PendingDeckOverview | null>(null);
  const [readProgressPct, setReadProgressPct] = useState<number>(0);
  const [hasFinishedReading, setHasFinishedReading] = useState<boolean>(false);
  const overviewScrollRef = useRef<HTMLDivElement | null>(null);

  // 3. Active Deck Being Studied
  const [activeDeckId, setActiveDeckId] = useState<string>(() => {
    if (scopedToWorkspace && activeWorkspace) return `ws-${activeWorkspace.id}`;
    const wsWithCards = workspaces.find((w) => (w.flashcards?.length || 0) > 0);
    if (wsWithCards) return `ws-${wsWithCards.id}`;
    const savedInet = loadSavedInternetDecks();
    if (savedInet.length > 0) return savedInet[0].id;
    return workspaces[0] ? `ws-${workspaces[0].id}` : '';
  });

  // Track which deck's cards we currently have in view without wiping index on box promotion
  const [activeBoxFilter, setActiveBoxFilter] = useState<'all' | 1 | 2 | 3 | 'bookmarked'>('all');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isDeckListExpanded, setIsDeckListExpanded] = useState(false);
  const [undoDeleted, setUndoDeleted] = useState<{ deckId: string; card: FlashcardItem; index: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // 4. Create / Edit Card Modals
  const [isCardModalOpen, setIsCardModalOpen] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardFrontInput, setCardFrontInput] = useState('');
  const [cardBackInput, setCardBackInput] = useState('');
  const [cardTopicInput, setCardTopicInput] = useState('');
  const [cardDiffInput, setCardDiffInput] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');

  // Build visible uploaded files & notes from selected workspace(s)
  const { visibleFiles, visibleNotes } = useMemo(() => {
    const targetWorkspaces = scopedToWorkspace && activeWorkspace
      ? [activeWorkspace]
      : workspaceFilterId === 'all'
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
  }, [workspaces, workspaceFilterId, scopedToWorkspace, activeWorkspace]);

  // Auto-select initial uploaded materials only if none selected yet
  useEffect(() => {
    setSelectedFileIds((prev) => {
      const stillValid = prev.filter((id) => visibleFiles.some((f) => f.id === id));
      if (stillValid.length === 0 && visibleFiles.length > 0 && prev.length === 0) {
        return [visibleFiles[0].id];
      }
      return stillValid;
    });
    setSelectedNoteIds((prev) => prev.filter((id) => visibleNotes.some((n) => n.id === id)));
  }, [visibleFiles, visibleNotes]);

  // Reset analysis when material selections or mode change
  useEffect(() => {
    setAnalysisResult(null);
    setSelectedFocusTopics([]);
  }, [workspaceFilterId, selectedFileIds, selectedNoteIds, sourceMode]);

  // Resolve all available user decks (Workspaces + Saved Internet Decks — NO Curated Master Decks!)
  const availableDecks = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      subtitle: string;
      sourceType: 'uploaded' | 'internet';
      cards: FlashcardItem[];
      workspace?: Workspace;
    }> = [];

    const sourceWorkspaces = scopedToWorkspace && activeWorkspace ? [activeWorkspace] : workspaces;
    sourceWorkspaces.forEach((ws) => {
      list.push({
        id: `ws-${ws.id}`,
        title: ws.name,
        subtitle: `${ws.subject || 'Workspace'} · Uploaded Materials`,
        sourceType: 'uploaded',
        cards: Array.isArray(ws.flashcards) ? ws.flashcards : [],
        workspace: ws
      });
    });

    if (!scopedToWorkspace) {
      internetDecks.forEach((d) => {
        list.push({
          id: d.id,
          title: d.title,
          subtitle: `Internet Topic · ${d.topic}`,
          sourceType: 'internet',
          cards: Array.isArray(d.cards) ? d.cards : []
        });
      });
    }

    return list;
  }, [workspaces, activeWorkspace, internetDecks, scopedToWorkspace]);

  // Keep activeDeckId valid when decks change
  useEffect(() => {
    if (scopedToWorkspace && activeWorkspace) {
      setActiveDeckId(`ws-${activeWorkspace.id}`);
      return;
    }
    if (activeDeckId && availableDecks.some((d) => d.id === activeDeckId)) return;
    const withCards = availableDecks.find((d) => d.cards.length > 0) || availableDecks[0];
    if (withCards) {
      setActiveDeckId(withCards.id);
    }
  }, [availableDecks, activeDeckId, scopedToWorkspace, activeWorkspace]);

  const activeDeck = useMemo(
    () => availableDecks.find((d) => d.id === activeDeckId) || availableDecks[0] || null,
    [availableDecks, activeDeckId]
  );

  const deckCards = useMemo(() => activeDeck?.cards || [], [activeDeck]);

  // Filter cards cleanly without breaking on promotion
  const filteredCards = useMemo(() => {
    if (activeBoxFilter === 'all') return deckCards;
    if (activeBoxFilter === 'bookmarked') return deckCards.filter((c) => c.bookmarked);
    return deckCards.filter((c) => (c.box || 1) === activeBoxFilter);
  }, [deckCards, activeBoxFilter]);

  // Clamp currentIndex smoothly if cards are deleted or moved between boxes
  useEffect(() => {
    if (filteredCards.length === 0) {
      if (currentIndex !== 0) setCurrentIndex(0);
    } else if (currentIndex >= filteredCards.length) {
      setCurrentIndex(filteredCards.length - 1);
    }
  }, [filteredCards.length, currentIndex]);

  const currentCard = filteredCards[currentIndex] || null;

  // Accurate Weighted Mastery Progress Calculation across entire active deck
  const masteryStats = useMemo(() => {
    const total = deckCards.length;
    if (total === 0) {
      return { box1: 0, box2: 0, box3: 0, total: 0, masteryPct: 0 };
    }
    let box1 = 0;
    let box2 = 0;
    let box3 = 0;
    for (const c of deckCards) {
      const b = c.box || 1;
      if (b === 3) box3++;
      else if (b === 2) box2++;
      else box1++;
    }
    // Box 1 = 0% mastered, Box 2 = 50% mastered (learning/familiar), Box 3 = 100% mastered
    const weightedScore = box2 * 0.5 + box3 * 1.0;
    const masteryPct = Math.round((weightedScore / total) * 100);
    return { box1, box2, box3, total, masteryPct };
  }, [deckCards]);

  // Hydrate saved Internet Flashcard Decks and Workspace card review progress from Supabase on mount/login
  useEffect(() => {
    let isCancelled = false;
    (async () => {
      try {
        const headers = await getSupabaseAuthHeaders();
        if (!headers.Authorization) return;
        const res = await fetch('/api/flashcards/sync', {
          method: 'GET',
          headers
        });
        if (!res.ok || isCancelled) return;
        const data = await res.json().catch(() => null);
        if (!data || isCancelled) return;

        if (Array.isArray(data.internetDecks) && data.internetDecks.length > 0) {
          setInternetDecks((prev) => {
            const byId = new Map<string, SavedInternetDeck>();
            for (const d of [...data.internetDecks, ...prev]) {
              if (d && d.id && Array.isArray(d.cards)) {
                byId.set(d.id, d);
              }
            }
            const merged = Array.from(byId.values());
            persistSavedInternetDecks(merged);
            return merged;
          });
        }
      } catch {}
    })();
    return () => {
      isCancelled = true;
    };
  }, []);

  const syncFlashcardsToCloud = useCallback(
    async (payload: {
      internetDecks?: SavedInternetDeck[];
      workspaceId?: string;
      deckTitle?: string;
      workspaceCards?: FlashcardItem[];
      reviewEvent?: { cardId: string; deckId?: string; rating: string; newBox: number };
    }) => {
      try {
        const headers = await getSupabaseAuthHeaders();
        if (!headers.Authorization) return;
        await fetch('/api/flashcards/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
      } catch {}
    },
    []
  );

  // Persist card updates to the exact target deck (ALWAYS passes FULL Workspace object when updating workspace)
  const saveCardsToDeck = useCallback(
    (
      targetDeckId: string,
      nextCards: FlashcardItem[],
      reviewEvent?: { cardId: string; deckId?: string; rating: string; newBox: number }
    ) => {
      if (targetDeckId.startsWith('ws-')) {
        const wsId = targetDeckId.replace('ws-', '');
        const targetWs =
          (activeWorkspace?.id === wsId ? activeWorkspace : null) ||
          workspaces.find((w) => w.id === wsId);
        if (targetWs && onUpdateWorkspace) {
          onUpdateWorkspace({
            ...targetWs,
            flashcards: nextCards
          });
        }
        syncFlashcardsToCloud({
          workspaceId: wsId,
          deckTitle: targetWs?.name || 'Workspace Flashcards',
          workspaceCards: nextCards,
          reviewEvent
        });
      } else {
        setInternetDecks((prev) => {
          const next = prev.map((d) => (d.id === targetDeckId ? { ...d, cards: nextCards } : d));
          persistSavedInternetDecks(next);
          syncFlashcardsToCloud({
            internetDecks: next,
            reviewEvent
          });
          return next;
        });
      }
    },
    [activeWorkspace, workspaces, onUpdateWorkspace, syncFlashcardsToCloud]
  );

  // Reading Overview Auto-Timer & Scroll Detector
  useEffect(() => {
    if (!pendingOverview) {
      setReadProgressPct(0);
      setHasFinishedReading(false);
      return;
    }

    setReadProgressPct(0);
    setHasFinishedReading(false);

    // Automatically track reading progress smoothly (~2.5s) and reveal "I have read it"
    const startMs = Date.now();
    const readDurationMs = 2400;
    const timer = setInterval(() => {
      const elapsed = Date.now() - startMs;
      const pct = Math.min(100, Math.round((elapsed / readDurationMs) * 100));
      setReadProgressPct(pct);
      if (pct >= 100) {
        setHasFinishedReading(true);
        clearInterval(timer);
      }
    }, 80);

    return () => clearInterval(timer);
  }, [pendingOverview]);

  const handleOverviewScroll = () => {
    const el = overviewScrollRef.current;
    if (!el || hasFinishedReading) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      setReadProgressPct(100);
      setHasFinishedReading(true);
    }
  };

  // Speak text helper
  const speakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.0;
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  const handleFlip = useCallback(() => {
    if (!currentCard) return;
    playCardFlipSound();
    setIsFlipped((prev) => !prev);
  }, [currentCard]);

  // Leitner Box Rating — Updates Mastery Progress Bar accurately
  const handleRateCard = useCallback(
    (rating: 'again' | 'hard' | 'good' | 'easy') => {
      if (!currentCard || !activeDeck) return;

      let nextBox: 1 | 2 | 3 = 1;

      if (rating === 'again') {
        playCardAgainSound();
        nextBox = 1;
      } else if (rating === 'hard') {
        playCardAgainSound();
        nextBox = 1;
      } else if (rating === 'good') {
        playCardSuccessSound();
        nextBox = 2;
      } else if (rating === 'easy') {
        playCardSuccessSound();
        nextBox = 3;
      }

      const nextCards = deckCards.map((c) =>
        c.id === currentCard.id
          ? { ...c, box: nextBox, lastStudied: new Date().toISOString() }
          : c
      );

      saveCardsToDeck(activeDeck.id, nextCards, {
        cardId: currentCard.id,
        deckId: activeDeck.id,
        rating,
        newBox: nextBox
      });
      StudyTrackerService.recordStudyAction('flashcard', activeDeck.title);

      // Compute updated filtered cards to advance smoothly
      const nextFiltered =
        activeBoxFilter === 'all'
          ? nextCards
          : activeBoxFilter === 'bookmarked'
          ? nextCards.filter((c) => c.bookmarked)
          : nextCards.filter((c) => (c.box || 1) === activeBoxFilter);

      setIsFlipped(false);

      if (activeBoxFilter !== 'all' && activeBoxFilter !== nextBox) {
        // Card moved out of the filtered box; stay at currentIndex (next card slides in) or wrap
        setCurrentIndex((idx) => (nextFiltered.length === 0 ? 0 : Math.min(idx, nextFiltered.length - 1)));
      } else if (currentIndex < nextFiltered.length - 1) {
        setCurrentIndex((idx) => idx + 1);
      } else if (nextFiltered.length > 0) {
        setCurrentIndex(0);
      }

      // Celebrate if entire deck just hit 100% Mastery!
      const allBox3 = nextCards.length > 0 && nextCards.every((c) => c.box === 3);
      if (allBox3) {
        playSessionCompleteSound();
        confetti({ particleCount: 75, spread: 70, origin: { y: 0.6 } });
        setStatusMessage(`100% Mastery reached on "${activeDeck.title}"!`);
      }
    },
    [currentCard, activeDeck, deckCards, saveCardsToDeck, activeBoxFilter, currentIndex]
  );

  // Keyboard shortcuts during active card review
  useEffect(() => {
    if (pendingOverview || isCardModalOpen || !currentCard) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleFlip();
      } else if (e.key === '1') {
        e.preventDefault();
        handleRateCard('again');
      } else if (e.key === '2') {
        e.preventDefault();
        handleRateCard('hard');
      } else if (e.key === '3') {
        e.preventDefault();
        handleRateCard('good');
      } else if (e.key === '4') {
        e.preventDefault();
        handleRateCard('easy');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (currentIndex < filteredCards.length - 1) {
          setIsFlipped(false);
          setCurrentIndex((i) => i + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (currentIndex > 0) {
          setIsFlipped(false);
          setCurrentIndex((i) => i - 1);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingOverview, isCardModalOpen, currentCard, handleFlip, handleRateCard, currentIndex, filteredCards.length]);

  // Card Actions: Toggle Bookmark, Edit, Delete, Undo Delete
  const handleToggleBookmark = (cardId: string) => {
    if (!activeDeck) return;
    const nextCards = deckCards.map((c) => (c.id === cardId ? { ...c, bookmarked: !c.bookmarked } : c));
    saveCardsToDeck(activeDeck.id, nextCards);
  };

  const handleDeleteCard = (cardId: string) => {
    if (!activeDeck) return;
    const idx = deckCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;
    const deletedCard = deckCards[idx];
    const nextCards = deckCards.filter((c) => c.id !== cardId);
    saveCardsToDeck(activeDeck.id, nextCards);
    setIsFlipped(false);
    setUndoDeleted({ deckId: activeDeck.id, card: deletedCard, index: idx });
  };

  const handleUndoDelete = () => {
    if (!undoDeleted) return;
    const targetDeck = availableDecks.find((d) => d.id === undoDeleted.deckId);
    if (targetDeck) {
      const restored = [...targetDeck.cards];
      restored.splice(Math.min(undoDeleted.index, restored.length), 0, undoDeleted.card);
      saveCardsToDeck(targetDeck.id, restored);
    }
    setUndoDeleted(null);
  };

  const handleShuffleDeck = () => {
    if (!activeDeck || deckCards.length <= 1) return;
    const shuffled = [...deckCards].sort(() => Math.random() - 0.5);
    saveCardsToDeck(activeDeck.id, shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
  };

  const handleResetDeckProgress = () => {
    if (!activeDeck || deckCards.length === 0) return;
    const reset = deckCards.map((c) => ({ ...c, box: 1 as const }));
    saveCardsToDeck(activeDeck.id, reset);
    setActiveBoxFilter('all');
    setCurrentIndex(0);
    setIsFlipped(false);
  };

  const handleDeleteInternetDeck = (deckId: string) => {
    setInternetDecks((prev) => {
      const next = prev.filter((d) => d.id !== deckId);
      persistSavedInternetDecks(next);
      return next;
    });
    if (activeDeckId === deckId) {
      setActiveDeckId('');
    }
  };

  // Search Web Sources (same endpoint as QuizCenterView)
  const handleSearchWeb = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = webQuery.trim();
    if (!q) {
      setGenError('Enter a topic or question to search internet resources.');
      return;
    }

    setIsSearchingWeb(true);
    setGenError(null);
    try {
      const res = await fetch('/api/web-search-sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          resourceType: 'all',
          subject: activeWorkspace?.subject || '',
          searchSeed: Date.now()
        })
      });
      const data = await res.json().catch(() => null);
      const found: InternetSourceItem[] = Array.isArray(data?.sources) ? data.sources : [];
      setWebSources(found);
      setWebSearchBrief(String(data?.researchBrief?.overview || ''));
      setSelectedWebSourceIds(found.slice(0, 3).map((s) => s.id));
    } catch {
      setGenError('Unable to reach internet search right now. You can still click Generate Flashcards directly.');
    } finally {
      setIsSearchingWeb(false);
    }
  };

  const compactFilePayload = (f: WorkspaceFile) => {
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
    const hasMeaningfulText = textContent.length > 80 && !textContent.startsWith('Uploaded ');
    return {
      id: f.id,
      name: f.name,
      type: f.type,
      summary: f.summary,
      transcription: f.transcription || f.contentText,
      contentText: f.contentText || f.transcription,
      highlights: f.highlights,
      formulas: f.formulas,
      tags: f.tags,
      url: typeof f.url === 'string' && !f.url.startsWith('data:') ? f.url : undefined,
      fileBase64: !hasMeaningfulText && hydratedBase64 && hydratedBase64.length < 1_500_000 ? hydratedBase64 : undefined,
      fileMimeType: hydratedMime
    };
  };

  const buildLocalFlashcardAnalysis = (
    filesToUse: WorkspaceFile[],
    notesToUse: WorkspaceNote[],
    internetList: InternetSourceItem[],
    queryStr: string
  ): MaterialAnalysisResult => {
    const detectedTopics: string[] = [];
    const keyConcepts: string[] = [];

    filesToUse.forEach((f) => {
      if (f.name) {
        detectedTopics.push(f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim());
      }
      if (Array.isArray(f.tags)) {
        f.tags.slice(0, 3).forEach((t) => t && detectedTopics.push(String(t).trim()));
      }
      if (Array.isArray(f.highlights)) {
        f.highlights.slice(0, 3).forEach((h) => h && keyConcepts.push(String(h).slice(0, 140)));
      }
      if (f.summary && keyConcepts.length < 6) {
        keyConcepts.push(String(f.summary).slice(0, 140));
      }
    });

    notesToUse.forEach((n) => {
      if (n.title) detectedTopics.push(n.title.trim());
      if (n.content && keyConcepts.length < 6) {
        const cleanText = n.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleanText.length > 15) {
          keyConcepts.push(cleanText.slice(0, 140));
        }
      }
    });

    internetList.forEach((s) => {
      if (s.name) detectedTopics.push(s.name.trim());
      if (Array.isArray(s.highlights)) {
        s.highlights.slice(0, 2).forEach((h) => h && keyConcepts.push(String(h).slice(0, 140)));
      } else if (s.summary && keyConcepts.length < 6) {
        keyConcepts.push(String(s.summary).slice(0, 140));
      }
    });

    if (queryStr && !detectedTopics.includes(queryStr)) {
      detectedTopics.unshift(queryStr);
    }

    const uniqueTopics = Array.from(new Set(detectedTopics.filter(Boolean))).slice(0, 8);
    const uniqueConcepts = Array.from(new Set(keyConcepts.filter(Boolean))).slice(0, 6);
    const sourceCount = filesToUse.length + notesToUse.length + internetList.length;

    return {
      summary:
        sourceMode === 'internet'
          ? `Analyzed ${sourceCount || 1} web resource(s) for "${queryStr || uniqueTopics[0] || 'Study Topic'}" and extracted core concepts for active recall.`
          : `Analyzed ${sourceCount} selected study material(s) (${filesToUse.length} file(s), ${notesToUse.length} note(s)) and identified key concepts for active recall.`,
      detectedTopics: uniqueTopics.length > 0 ? uniqueTopics : ['Core Concepts', 'Key Terminology'],
      keyConcepts:
        uniqueConcepts.length > 0
          ? uniqueConcepts
          : (uniqueTopics.length > 0 ? uniqueTopics : ['Core Concepts']).map(
              (t) => `Key principles, definitions, and applications of ${t}.`
            ),
      recommendedCardCount: sourceCount >= 3 ? 10 : 6
    };
  };

  const buildLocalFallbackFlashcards = (
    filesToUse: WorkspaceFile[],
    notesToUse: WorkspaceNote[],
    internetList: InternetSourceItem[],
    queryStr: string,
    targetTopic: string,
    count: number,
    difficulty: 'Easy' | 'Medium' | 'Hard',
    focusTopics: string[]
  ): FlashcardItem[] => {
    const facts: Array<{ front: string; back: string; topic: string }> = [];
    const seenKeys = new Set<string>();

    const cleanTopicLabel = (raw?: string) =>
      String(raw || 'Concepts')
        .replace(/\.[^/.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\b(notes|guide|chapter\s*\d+|lecture|pdf|slides|handout|transcript|document)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Concepts';

    const stripSourceFraming = (raw: string) =>
      String(raw || '')
        .replace(/^(?:according to|based on|from|as (?:stated|mentioned|discussed|shown|explained|noted) in)\s+(?:your\s+)?(?:the\s+)?(?:uploaded\s+|provided\s+)?(?:study\s+master\s+guide|study\s+guide|reference\s+guide|notes?|pdf|document|article|chapter\s*\d+|textbook|video|source|workspace\s+resources?)[^,.:;]*[,.:;]?\s*/gi, '')
        .replace(/^(?:your\s+(?:document|notes?|pdf|guide)\s+(?:explains?|states?|shows?|mentions?|describes?)\s+(?:that\s+)?)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    const pushFact = (front: string, back: string, topic: string) => {
      const cleanFront = stripSourceFraming(front).trim();
      const cleanBack = stripSourceFraming(back).trim();
      if (!cleanFront || !cleanBack || cleanFront.length < 8 || cleanBack.length < 6) return;
      const key = cleanFront.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      facts.push({
        front: cleanFront,
        back: cleanBack,
        topic: cleanTopicLabel(topic).slice(0, 40)
      });
    };

    const primaryTopic = cleanTopicLabel(
      queryStr ||
        focusTopics[0] ||
        filesToUse[0]?.tags?.[0] ||
        notesToUse[0]?.title ||
        targetTopic ||
        'Concepts'
    );

    const extractSentences = (rawText: string, topicLabel: string) => {
      const cleaned = String(rawText || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[#*`]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || cleaned.startsWith('Uploaded ')) return;

      const sentences = cleaned
        .split(/(?<=[.!?])\s+/)
        .map((s) => stripSourceFraming(s.trim()))
        .filter((s) => s.length > 20 && s.length < 250);

      for (const s of sentences) {
        const colonMatch = s.match(/^([A-Z][A-Za-z0-9\s\-()$\\^_]{2,45}?)\s*[:—–]\s+(.+)$/);
        if (colonMatch) {
          const term = colonMatch[1].trim();
          pushFact(`What is ${term}?`, colonMatch[2].trim(), topicLabel || term);
          continue;
        }
        const defMatch = s.match(
          /^([A-Z][A-Za-z0-9\s\-()$\\^_]{2,45}?)\s+(?:is defined as|is|are|refers to|means|represents|describes|states that)\s+(.+)$/
        );
        if (defMatch) {
          const term = defMatch[1].trim();
          pushFact(`What is ${term}?`, defMatch[2].replace(/[.]+$/, '').trim(), topicLabel || term);
          continue;
        }
        if (facts.length < count * 2) {
          const words = s.split(/\s+/).slice(0, 4).join(' ').replace(/[^A-Za-z0-9\s-]/g, '').trim();
          if (words.length >= 4) {
            pushFact(`Explain the principle involving ${words}:`, s, topicLabel);
          }
        }
      }
    };

    filesToUse.forEach((f) => {
      const label = cleanTopicLabel(f.tags?.[0] || primaryTopic);
      if (Array.isArray(f.formulas)) {
        f.formulas.forEach((eq) => {
          const cleanEq = String(eq || '').trim();
          if (cleanEq.length >= 3) {
            const latexEq = cleanEq.includes('$') ? cleanEq : `$$${cleanEq}$$`;
            const lhs = cleanEq.split('=')[0]?.replace(/\$+/g, '').trim();
            pushFact(
              lhs && lhs.length <= 25 ? `What is the formula for $${lhs}$?` : `State the governing equation for ${label}:`,
              latexEq,
              label
            );
          }
        });
      }
      if (Array.isArray(f.highlights)) {
        f.highlights.forEach((h) => extractSentences(String(h), label));
      }
      if (f.summary) extractSentences(f.summary, label);
      if (f.transcription || f.contentText) extractSentences(f.transcription || f.contentText || '', label);
    });

    notesToUse.forEach((n) => {
      extractSentences(n.content || '', cleanTopicLabel(n.title || primaryTopic));
    });

    internetList.forEach((s) => {
      const label = cleanTopicLabel(s.name || primaryTopic);
      if (Array.isArray(s.highlights)) {
        s.highlights.forEach((h) => extractSentences(String(h), label));
      }
      extractSentences(s.summary || '', label);
      extractSentences(s.transcription || '', label);
    });

    return facts.slice(0, count).map((item, i) => ({
      id: `local-fc-${Date.now()}-${i}`,
      front: item.front,
      back: item.back,
      topic: item.topic,
      difficulty,
      box: 1 as const,
      bookmarked: false
    }));
  };

  // 1. Analyze study materials from Supabase & RAG before generating cards
  const runMaterialAnalysis = async (): Promise<MaterialAnalysisResult | null> => {
    const filesToUse = visibleFiles.filter((f) => selectedFileIds.includes(f.id));
    const notesToUse = visibleNotes.filter((n) => selectedNoteIds.includes(n.id));
    const internetList = webSources.filter((s) => selectedWebSourceIds.includes(s.id));
    const queryStr = webQuery.trim();

    if (sourceMode === 'uploaded' && filesToUse.length === 0 && notesToUse.length === 0) {
      setGenError('Select at least one uploaded file or note above to analyze.');
      return null;
    }
    if (sourceMode === 'internet' && !queryStr && internetList.length === 0) {
      setGenError('Enter any topic or question to analyze internet resources.');
      return null;
    }

    setIsAnalyzing(true);
    setGenError(null);
    try {
      const targetWs =
        workspaces.find((w) => w.id === workspaceFilterId) ||
        activeWorkspace ||
        workspaces[0] ||
        null;

      const headers = await getSupabaseAuthHeaders();
      const res = await fetch('/api/analyze-study-materials', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workspaceId: sourceMode === 'uploaded' ? targetWs?.id : undefined,
          files: sourceMode === 'uploaded' ? filesToUse.slice(0, 8).map(compactFilePayload) : [],
          notes: sourceMode === 'uploaded' ? notesToUse.slice(0, 8) : [],
          internetTopic: sourceMode === 'internet' ? queryStr : '',
          internetSources: sourceMode === 'internet' ? internetList.slice(0, 8).map((s) => ({
            id: s.id,
            name: s.name,
            title: s.name,
            url: s.url,
            summary: s.summary,
            transcription: s.transcription
          })) : []
        })
      });

      const data = await res.json().catch(() => null);
      const fallback = buildLocalFlashcardAnalysis(filesToUse, notesToUse, internetList, queryStr);

      const result: MaterialAnalysisResult =
        res.ok && data && (data.summary || Array.isArray(data.detectedTopics))
          ? {
              summary: String(data.summary || fallback.summary),
              detectedTopics:
                Array.isArray(data.detectedTopics) && data.detectedTopics.length > 0
                  ? data.detectedTopics
                  : fallback.detectedTopics,
              keyConcepts:
                Array.isArray(data.keyConcepts) && data.keyConcepts.length > 0
                  ? data.keyConcepts
                  : fallback.keyConcepts,
              recommendedCardCount: Number(data.recommendedCardCount) || fallback.recommendedCardCount
            }
          : fallback;

      setAnalysisResult(result);
      setSelectedFocusTopics(result.detectedTopics.slice(0, 5));
      if (result.recommendedCardCount) {
        setGenCardCount(Math.min(20, Math.max(3, result.recommendedCardCount)));
      }
      return result;
    } catch {
      const fallback = buildLocalFlashcardAnalysis(filesToUse, notesToUse, internetList, queryStr);
      setAnalysisResult(fallback);
      setSelectedFocusTopics(fallback.detectedTopics.slice(0, 5));
      if (fallback.recommendedCardCount) {
        setGenCardCount(Math.min(20, Math.max(3, fallback.recommendedCardCount)));
      }
      return fallback;
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Generate Flashcards -> Enters Pre-Study Overview Gate First!
  const handleGenerateFlashcards = async () => {
    setGenError(null);

    const filesToUse = visibleFiles.filter((f) => selectedFileIds.includes(f.id));
    const notesToUse = visibleNotes.filter((n) => selectedNoteIds.includes(n.id));
    const internetList = webSources.filter((s) => selectedWebSourceIds.includes(s.id));
    const queryStr = webQuery.trim();

    if (sourceMode === 'uploaded' && filesToUse.length === 0 && notesToUse.length === 0) {
      setGenError('Select at least one uploaded file or note above to generate flashcards.');
      return;
    }
    if (sourceMode === 'internet' && !queryStr && internetList.length === 0) {
      setGenError('Enter any topic or question (e.g. "What is Newton\'s Law?") to generate flashcards.');
      return;
    }

    // First analyze the documents from Supabase and RAG if not analyzed yet!
    let currentAnalysis = analysisResult;
    if (!currentAnalysis && sourceMode === 'uploaded') {
      currentAnalysis = await runMaterialAnalysis();
    }

    const targetWs =
      workspaces.find((w) => w.id === workspaceFilterId) ||
      activeWorkspace ||
      workspaces[0] ||
      null;

    const activeFocus = selectedFocusTopics.length > 0
      ? selectedFocusTopics
      : (currentAnalysis?.detectedTopics || []).slice(0, 6);

    setIsGenerating(true);
    try {
      const headers = await getSupabaseAuthHeaders();
      const res = await fetch('/api/generate-flashcards', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sourceType: sourceMode,
          workspaceId: sourceMode === 'uploaded' ? targetWs?.id : undefined,
          files: sourceMode === 'uploaded' ? filesToUse.slice(0, 8).map(compactFilePayload) : [],
          notes: sourceMode === 'uploaded' ? notesToUse.slice(0, 8) : [],
          internetTopic: sourceMode === 'internet' ? queryStr : '',
          topic: sourceMode === 'internet' ? queryStr : targetWs?.name || '',
          internetSources: sourceMode === 'internet' ? internetList.slice(0, 8).map((s) => ({
            id: s.id,
            name: s.name,
            title: s.name,
            url: s.url,
            type: s.type,
            domain: s.domain,
            summary: s.summary,
            transcription: s.transcription,
            highlights: s.highlights
          })) : [],
          focusTopics: activeFocus,
          count: genCardCount,
          difficulty: genDifficulty
        })
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setGenError(
          String(
            data?.error ||
              data?.errorMessage ||
              'Unable to generate flashcards from the selected materials. Please check your content and try again.'
          )
        );
        return;
      }

      const cards: FlashcardItem[] = Array.isArray(data?.flashcards) ? data.flashcards : [];
      if (cards.length === 0) {
        setGenError('No verifiable flashcards could be generated from the selected material.');
        return;
      }

      const resolvedTopic = String(data?.topic || queryStr || targetWs?.name || 'Study Topic').trim();
      const coverageSummary =
        String(data?.coverageSummary || currentAnalysis?.summary || '').trim() ||
        `Core concepts, governing principles, and analytical relationships for ${resolvedTopic}.`;
      const questionSummaries: string[] =
        Array.isArray(data?.questionSummaries) && data.questionSummaries.length > 0
          ? data.questionSummaries.map((q: any) => String(q))
          : cards.map((c) => `${c.topic}: ${c.front}`);
      const thematicPillars: string[] =
        Array.isArray(data?.thematicPillars) && data.thematicPillars.length > 0
          ? data.thematicPillars.map((p: any) => String(p).trim()).filter(Boolean)
          : (currentAnalysis?.detectedTopics && currentAnalysis.detectedTopics.length > 0)
          ? currentAnalysis.detectedTopics.slice(0, 6)
          : Array.from(new Set(cards.map((c) => c.topic))).slice(0, 6);
      const limitationNotice =
        typeof data?.limitationNotice === 'string' && data.limitationNotice.trim()
          ? data.limitationNotice.trim()
          : undefined;

      // Pause BEFORE showing cards — show Overview + Reading Tracker + "I have read it" button!
      setPendingOverview({
        title: resolvedTopic,
        topic: resolvedTopic,
        coverageSummary,
        thematicPillars,
        questionSummaries,
        cards,
        sourceMode,
        targetWorkspaceId: targetWs?.id,
        limitationNotice
      });
      setIsBuilderOpen(false);
    } catch {
      const cards = buildLocalFallbackFlashcards(
        filesToUse,
        notesToUse,
        internetList,
        queryStr,
        targetWs?.name || 'Study Topic',
        genCardCount,
        genDifficulty,
        activeFocus
      );
      if (cards.length === 0) {
        setGenError('Unable to reach the flashcard service and no readable offline study concepts were found.');
        return;
      }
      const resolvedTopic = String(queryStr || targetWs?.name || 'Concepts').trim();
      const coverageSummary =
        String(currentAnalysis?.summary || '').trim() ||
        `Core concepts, principles, and definitions governing ${resolvedTopic}.`;
      const limitationNotice =
        cards.length < genCardCount && sourceMode === 'uploaded'
          ? `Generated ${cards.length} verified flashcards supported by the offline study concepts without fabricating content.`
          : undefined;
      setPendingOverview({
        title: resolvedTopic,
        topic: resolvedTopic,
        coverageSummary,
        thematicPillars:
          currentAnalysis?.detectedTopics && currentAnalysis.detectedTopics.length > 0
            ? currentAnalysis.detectedTopics.slice(0, 6)
            : Array.from(new Set(cards.map((c) => c.topic))).slice(0, 6),
        questionSummaries: cards.map((c) => `${c.topic}: ${c.front}`),
        cards,
        sourceMode,
        targetWorkspaceId: targetWs?.id,
        limitationNotice
      });
      setIsBuilderOpen(false);
    } finally {
      setIsGenerating(false);
    }
  };

  // Clicking "I have read it" -> Saves Deck + Reveals Interactive 3D Flashcards!
  const handleConfirmOverviewRead = () => {
    if (!pendingOverview) return;
    const overviewNotice = pendingOverview.limitationNotice;

    playCardSuccessSound();

    if (pendingOverview.sourceMode === 'uploaded' && pendingOverview.targetWorkspaceId) {
      const targetWs =
        (activeWorkspace?.id === pendingOverview.targetWorkspaceId ? activeWorkspace : null) ||
        workspaces.find((w) => w.id === pendingOverview.targetWorkspaceId);

      if (targetWs && onUpdateWorkspace) {
        const nextCards = [...pendingOverview.cards, ...(targetWs.flashcards || [])];
        onUpdateWorkspace({
          ...targetWs,
          flashcards: nextCards
        });
        setActiveDeckId(`ws-${targetWs.id}`);

        // Persist to Supabase flashcards table
        if (supabase) {
          (async () => {
            try {
              const { data: { session } } = await supabase.auth.getSession();
              const uId = session?.user?.id;
              if (uId) {
                const rows = pendingOverview.cards.map((c: any) => ({
                  user_id: uId,
                  workspace_id: toValidUuid(targetWs.id),
                  front: c.front || c.question || 'Concept',
                  back: c.back || c.answer || '',
                  difficulty: c.difficulty === 'Hard' ? 3 : c.difficulty === 'Easy' ? 1 : 2
                }));
                await supabase.from('flashcards').insert(rows);
              }
            } catch (fcDbErr) {
              console.warn('[Flashcards] Notice: Supabase flashcards table sync:', fcDbErr);
            }
          })();
        }

        syncFlashcardsToCloud({
          workspaceId: targetWs.id,
          deckTitle: targetWs.name || 'Workspace Flashcards',
          workspaceCards: nextCards
        });
      }
    } else {
      const newDeck: SavedInternetDeck = {
        id: `inet-deck-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: pendingOverview.topic,
        topic: pendingOverview.topic,
        coverageSummary: pendingOverview.coverageSummary,
        questionSummaries: pendingOverview.questionSummaries,
        cards: pendingOverview.cards,
        createdAt: new Date().toISOString()
      };
      setInternetDecks((prev) => {
        const next = [newDeck, ...prev];
        persistSavedInternetDecks(next);
        syncFlashcardsToCloud({ internetDecks: next });
        return next;
      });
      setActiveDeckId(newDeck.id);
    }

    recordUserActivity({
      title: `Created Flashcards Deck`,
      detail: `${pendingOverview.topic} · ${pendingOverview.cards.length} cards`,
      iconType: 'note'
    });
    StudyTrackerService.recordStudyAction('flashcard', pendingOverview.topic);

    if (overviewNotice) {
      setStatusMessage(overviewNotice);
    }

    setActiveBoxFilter('all');
    setCurrentIndex(0);
    setIsFlipped(false);
    setPendingOverview(null);
  };

  // Manual Create / Edit Card Submit
  const openCreateModal = () => {
    setEditingCardId(null);
    setCardFrontInput('');
    setCardBackInput('');
    setCardTopicInput(activeDeck?.title || 'Study Concept');
    setCardDiffInput('Medium');
    setIsCardModalOpen(true);
  };

  const openEditModal = (card: FlashcardItem) => {
    setEditingCardId(card.id);
    setCardFrontInput(card.front);
    setCardBackInput(card.back);
    setCardTopicInput(card.topic || '');
    setCardDiffInput(card.difficulty || 'Medium');
    setIsCardModalOpen(true);
  };

  const handleSaveCardForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardFrontInput.trim() || !cardBackInput.trim()) return;

    // If user currently has no active deck (no workspaces and no saved internet decks), create a personal deck automatically
    if (!activeDeck) {
      const manualCard: FlashcardItem = {
        id: `fc-manual-${Date.now()}`,
        front: cardFrontInput.trim(),
        back: cardBackInput.trim(),
        topic: cardTopicInput.trim() || 'Custom Study',
        difficulty: cardDiffInput,
        box: 1,
        bookmarked: false
      };
      const newDeck: SavedInternetDeck = {
        id: `inet-deck-${Date.now()}`,
        title: cardTopicInput.trim() || 'My Custom Deck',
        topic: cardTopicInput.trim() || 'Custom Study',
        cards: [manualCard],
        createdAt: new Date().toISOString()
      };
      setInternetDecks((prev) => {
        const next = [newDeck, ...prev];
        persistSavedInternetDecks(next);
        return next;
      });
      setActiveDeckId(newDeck.id);
      setIsCardModalOpen(false);
      playCardSuccessSound();
      return;
    }

    if (editingCardId) {
      const nextCards = deckCards.map((c) =>
        c.id === editingCardId
          ? {
              ...c,
              front: cardFrontInput.trim(),
              back: cardBackInput.trim(),
              topic: cardTopicInput.trim() || c.topic,
              difficulty: cardDiffInput
            }
          : c
      );
      saveCardsToDeck(activeDeck.id, nextCards);
    } else {
      const newCard: FlashcardItem = {
        id: `fc-manual-${Date.now()}`,
        front: cardFrontInput.trim(),
        back: cardBackInput.trim(),
        topic: cardTopicInput.trim() || activeDeck.title,
        difficulty: cardDiffInput,
        box: 1,
        bookmarked: false
      };
      saveCardsToDeck(activeDeck.id, [newCard, ...deckCards]);
      setCurrentIndex(0);
      setIsFlipped(false);
    }

    playCardSuccessSound();
    setIsCardModalOpen(false);
  };

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5 pb-12 text-left">
      {/* 1. CLEAN FLASHCARDS HEADER WITH BRAND-UNIFIED ICON (MATCHES QUIZZES & SIDEBAR) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 rounded-3xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl shadow-xs">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/80 dark:border-indigo-800/80 flex items-center justify-center text-[#5145F5] dark:text-indigo-400 shadow-xs shrink-0">
            <NavIcon id="flashcards" filled className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight truncate">
              Flashcards
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
              Generate interactive active-recall flashcards from uploaded materials or internet resources
            </p>
          </div>
        </div>

        {/* Right Toolbar: Builder Toggle + Manual Add */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsBuilderOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors"
          >
            <Layers className="w-3.5 h-3.5 text-[#5145F5] dark:text-indigo-400" />
            <span>{isBuilderOpen ? 'Hide Generator' : 'Generate New'}</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Card</span>
          </button>
        </div>
      </div>

      {/* 2. SOURCE PICKER & GENERATOR PANEL (Strictly 2 Options: Uploaded Materials OR Internet Resources) */}
      <AnimatePresence initial={false}>
        {isBuilderOpen && !pendingOverview && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="p-4 sm:p-5 rounded-3xl bg-white/85 dark:bg-slate-900/85 border border-slate-200/90 dark:border-slate-800/90 backdrop-blur-xl shadow-sm space-y-4">
              {/* Two-Option Source Toggle */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="inline-flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 w-fit">
                  <button
                    type="button"
                    onClick={() => {
                      setSourceMode('uploaded');
                      setGenError(null);
                    }}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                      sourceMode === 'uploaded'
                        ? 'bg-white dark:bg-slate-900 text-[#5145F5] dark:text-indigo-300 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Folder className="w-4 h-4 text-[#5145F5] dark:text-indigo-400" />
                    <span>Uploaded Materials</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSourceMode('internet');
                      setGenError(null);
                    }}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                      sourceMode === 'internet'
                        ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Globe className="w-4 h-4 text-amber-500" />
                    <span>Internet Resources</span>
                  </button>
                </div>

                {/* Card Count & Difficulty Config */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={genCardCount}
                    onChange={(e) => setGenCardCount(Number(e.target.value))}
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                    aria-label="Card count"
                  >
                    <option value={5}>5 Cards</option>
                    <option value={6}>6 Cards</option>
                    <option value={8}>8 Cards</option>
                    <option value={12}>12 Cards</option>
                    <option value={15}>15 Cards</option>
                  </select>

                  <select
                    value={genDifficulty}
                    onChange={(e) => setGenDifficulty(e.target.value as 'Easy' | 'Medium' | 'Hard')}
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                    aria-label="Difficulty level"
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
              </div>

              {/* SOURCE MODE A: UPLOADED MATERIALS */}
              {sourceMode === 'uploaded' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {!scopedToWorkspace && (
                        <select
                          value={workspaceFilterId}
                          onChange={(e) => setWorkspaceFilterId(e.target.value)}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                          aria-label="Filter by workspace"
                        >
                          <option value="all">All Workspaces</option>
                          {workspaces.map((ws) => (
                            <option key={ws.id} value={ws.id}>
                              {ws.name} ({(ws.files?.length || 0) + (ws.notes?.length || 0)})
                            </option>
                          ))}
                        </select>
                      )}

                      {visibleFiles.length + visibleNotes.length > 0 && (
                        <div className="flex items-center gap-2.5 text-xs">
                          <span className="font-bold text-slate-500 dark:text-slate-400">
                            {selectedFileIds.length + selectedNoteIds.length} selected
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFileIds(visibleFiles.map((f) => f.id));
                              setSelectedNoteIds(visibleNotes.map((n) => n.id));
                            }}
                            className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFileIds([]);
                              setSelectedNoteIds([]);
                            }}
                            className="font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {visibleFiles.length === 0 && visibleNotes.length === 0 ? (
                    <div className="py-8 px-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-950/30 space-y-2.5">
                      <FileText className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                      <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300">
                        No uploaded files or study notes found in this workspace
                      </p>
                      <button
                        type="button"
                        onClick={() => setSourceMode('internet')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer transition-colors"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Use Internet Resources Instead</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                      {visibleFiles.map((file) => {
                        const checked = selectedFileIds.includes(file.id);
                        return (
                          <button
                            key={file.id}
                            type="button"
                            onClick={() =>
                              setSelectedFileIds((prev) =>
                                prev.includes(file.id) ? prev.filter((id) => id !== file.id) : [...prev, file.id]
                              )
                            }
                            className={`text-left p-2.5 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer ${
                              checked
                                ? 'border-[#5145F5] bg-indigo-50/70 dark:bg-indigo-950/35'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {file.name}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {file.workspaceName} · {(file.type || 'file').toUpperCase()}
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
                            onClick={() =>
                              setSelectedNoteIds((prev) =>
                                prev.includes(note.id) ? prev.filter((id) => id !== note.id) : [...prev, note.id]
                              )
                            }
                            className={`text-left p-2.5 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer ${
                              checked
                                ? 'border-[#5145F5] bg-indigo-50/70 dark:bg-indigo-950/35'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-[#5145F5] dark:text-indigo-400 shrink-0 mt-0.5" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {note.title || 'Study Note'}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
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
                /* SOURCE MODE B: INTERNET RESOURCES */
                <div className="space-y-3">
                  <form onSubmit={handleSearchWeb} className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={webQuery}
                        onChange={(e) => setWebQuery(e.target.value)}
                        placeholder="Ask or enter a topic (e.g., What is Newton's Law?, Photosynthesis, Calculus)..."
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#5145F5]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isSearchingWeb || !webQuery.trim()}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {isSearchingWeb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                      <span>{isSearchingWeb ? 'Searching...' : 'Find Web Sources'}</span>
                    </button>
                  </form>

                  {webSearchBrief && (
                    <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50 text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-bold text-amber-800 dark:text-amber-300">Web Research Brief: </span>
                      {webSearchBrief.replace(/\*\*/g, '')}
                    </div>
                  )}

                  {webSources.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-500">
                          {selectedWebSourceIds.length} of {webSources.length} web sources selected
                        </span>
                        <div className="flex gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedWebSourceIds(webSources.map((s) => s.id))}
                            className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedWebSourceIds([])}
                            className="font-semibold text-slate-500 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                        {webSources.map((src) => {
                          const checked = selectedWebSourceIds.includes(src.id);
                          return (
                            <div
                              key={src.id}
                              onClick={() =>
                                setSelectedWebSourceIds((prev) =>
                                  prev.includes(src.id) ? prev.filter((id) => id !== src.id) : [...prev, src.id]
                                )
                              }
                              className={`p-2.5 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                                checked
                                  ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/30'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                              }`}
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                    {src.name}
                                  </span>
                                  {src.url && (
                                    <a
                                      href={src.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="text-slate-400 hover:text-amber-600 shrink-0"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">{src.domain || 'Web Source'}</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* RAG KNOWLEDGE BASE ANALYSIS CARD */}
              {isAnalyzing && (
                <div className="p-4 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 flex items-center gap-3">
                  <Loader2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                      Analyzing documents from Supabase &amp; RAG Knowledge Base...
                    </p>
                    <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
                      Scanning OCR transcripts, formulas, and semantic chunks from your uploaded materials.
                    </p>
                  </div>
                </div>
              )}

              {analysisResult && !isAnalyzing && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                        RAG Document Analysis
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                      Supabase Verified
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {analysisResult.summary}
                  </p>

                  {analysisResult.detectedTopics.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                        Detected Topics (Select to focus flashcards):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {analysisResult.detectedTopics.map((topic) => {
                          const isSelected = selectedFocusTopics.includes(topic);
                          return (
                            <button
                              key={topic}
                              type="button"
                              onClick={() => {
                                setSelectedFocusTopics((prev) =>
                                  isSelected ? prev.filter((t) => t !== topic) : [...prev, topic]
                                );
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-[#5145F5] text-white shadow-xs'
                                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                              }`}
                            >
                              {isSelected ? '✓ ' : '+ '}
                              {topic}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {analysisResult.keyConcepts.length > 0 && (
                    <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
                      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        Key Concepts &amp; Formulas Ready for Recall:
                      </div>
                      <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-disc pl-4">
                        {analysisResult.keyConcepts.slice(0, 4).map((kc, idx) => (
                          <li key={idx} className="leading-snug">{kc}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {genError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-bold">
                      {genError.toLowerCase().includes('server error')
                        ? 'There is a server error'
                        : 'Action could not be completed'}
                    </p>
                    <p className="mt-0.5 text-rose-600/90 dark:text-rose-300/90">{genError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGenError(null);
                      if (analysisResult) {
                        handleGenerateFlashcards();
                      } else {
                        runMaterialAnalysis();
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* ACTION BUTTONS (Analyze First & Generate Flashcards) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {analysisResult
                    ? 'Documents analyzed from Supabase. Click Generate to build your interactive flashcards.'
                    : 'Analyzes your uploaded materials and RAG chunks before generating the deck.'}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isAnalyzing || isGenerating}
                    onClick={() => runMaterialAnalysis()}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
                        <span>Analyzing...</span>
                      </>
                    ) : (
                      <>
                        <Search className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Analyze Materials</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isGenerating || isAnalyzing}
                    onClick={handleGenerateFlashcards}
                    className="relative overflow-hidden group inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-600/25 cursor-pointer disabled:opacity-60 transition-all active:scale-97"
                  >
                    <span className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 bg-gradient-to-r from-transparent via-white/20 to-transparent" />

                    {isGenerating ? (
                      <>
                        <Loader2 className="relative w-4 h-4 animate-spin text-indigo-100" />
                        <span className="relative">Synthesizing Flashcards...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="relative w-4 h-4 text-amber-300 shrink-0" />
                        <span className="relative">
                          {analysisResult ? 'Generate Flashcards' : 'Analyze & Generate Flashcards'}
                        </span>
                        <span className="relative px-1 py-0.5 rounded bg-white/20 text-white text-[9px] font-extrabold tracking-wider uppercase border border-white/20">
                          AI
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. PRE-FLASHCARD READING SUMMARY GATE (Narrative Educational Synthesis -> Reads -> "I have read it" -> Reveal Cards + XP) */}
      {pendingOverview ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-6 sm:p-8 rounded-3xl bg-white/90 dark:bg-slate-900/90 border-2 border-indigo-200 dark:border-indigo-800/70 backdrop-blur-2xl shadow-xl space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/70 dark:border-indigo-800/70">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Step 1 · Pre-Study Conceptual Synthesis
                </span>
                <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                  Topic Synthesis: {pendingOverview.title}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setPendingOverview(null);
                setIsBuilderOpen(true);
              }}
              className="text-xs font-bold text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer self-start sm:self-center"
            >
              Cancel & Go Back
            </button>
          </div>

          <div
            ref={overviewScrollRef}
            onScroll={handleOverviewScroll}
            className="max-h-80 overflow-y-auto pr-2 space-y-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed"
          >
            {/* Core Narrative Educational Overview */}
            <div className="p-4 sm:p-5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/50 space-y-2">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#5145F5] dark:text-indigo-400">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>Foundational Curriculum Knowledge</span>
              </div>
              <div className="text-sm sm:text-base leading-relaxed text-slate-800 dark:text-slate-100 font-normal">
                <MarkdownMathRenderer content={pendingOverview.coverageSummary} />
              </div>
            </div>

            {pendingOverview.limitationNotice && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>{pendingOverview.limitationNotice}</span>
              </div>
            )}

            {/* Thematic Pillars Covered */}
            {pendingOverview.thematicPillars && pendingOverview.thematicPillars.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Key Thematic Pillars Covered ({pendingOverview.cards.length} Cards Total):
                </h3>
                <div className="flex flex-wrap gap-2">
                  {pendingOverview.thematicPillars.map((pillar, idx) => (
                    <span
                      key={idx}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 border border-indigo-100 dark:border-indigo-900/40 text-indigo-700 dark:text-indigo-300 shadow-2xs"
                    >
                      {pillar}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Automatic Reading Progress & Reveal of "I have read it" Button */}
          <div className="pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-slate-500 dark:text-slate-400">
                {hasFinishedReading
                  ? 'Synthesis reviewed — ready to begin study!'
                  : 'Scroll through and read the synthesis above to unlock the flashcards...'}
              </span>
              <span className="text-indigo-600 dark:text-indigo-400 font-mono">{readProgressPct}%</span>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                style={{ width: `${readProgressPct}%` }}
                className="h-full bg-gradient-to-r from-[#5145F5] to-indigo-600 transition-all duration-150 rounded-full"
              />
            </div>

            <AnimatePresence>
              {hasFinishedReading && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className="flex justify-end pt-1"
                >
                  <button
                    type="button"
                    onClick={handleConfirmOverviewRead}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-[#5145F5] to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 text-white font-black text-sm shadow-lg shadow-indigo-600/25 cursor-pointer transition-all active:scale-97"
                  >
                    <Check className="w-4 h-4 stroke-[3]" />
                    <span>I have read it</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      ) : (
        /* 4. ACTIVE FLASHCARDS WORKBENCH */
        <div className="space-y-5">
          {/* Deck Selector (NO Curated Master Decks — strictly Workspace Decks + Saved Internet Decks) */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 rounded-2xl bg-white/75 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-400 shrink-0">
                Active Deck:
              </span>
              {availableDecks.length > 0 ? (
                <select
                  value={activeDeck?.id || ''}
                  onChange={(e) => {
                    setActiveDeckId(e.target.value);
                    setActiveBoxFilter('all');
                    setCurrentIndex(0);
                    setIsFlipped(false);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white cursor-pointer max-w-xs sm:max-w-md truncate"
                  aria-label="Select Flashcard Deck"
                >
                  {availableDecks.some((d) => d.sourceType === 'uploaded') && (
                    <optgroup label="Workspace Decks (Uploaded Materials)">
                      {availableDecks
                        .filter((d) => d.sourceType === 'uploaded')
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            📁 {d.title} ({d.cards.length} cards)
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {availableDecks.some((d) => d.sourceType === 'internet') && (
                    <optgroup label="Internet Resource Decks">
                      {availableDecks
                        .filter((d) => d.sourceType === 'internet')
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            🌐 {d.title} ({d.cards.length} cards)
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              ) : (
                <span className="text-xs font-semibold text-slate-500">
                  No flashcards created yet — generate a deck above or click New Card!
                </span>
              )}

              {activeDeck?.sourceType === 'internet' && (
                <button
                  type="button"
                  onClick={() => handleDeleteInternetDeck(activeDeck.id)}
                  title="Delete this Internet deck"
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Deck Controls */}
            {deckCards.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleShuffleDeck}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-[11px] cursor-pointer"
                >
                  <Shuffle className="w-3 h-3" />
                  <span>Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetDeckProgress}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-[11px] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Boxes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsDeckListExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold text-[11px] border border-indigo-200/70 dark:border-indigo-800/70 cursor-pointer"
                >
                  <span>Manage All ({deckCards.length})</span>
                  {isDeckListExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>
            )}
          </div>

          {/* Undo Delete Notification */}
          <AnimatePresence>
            {undoDeleted && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold shadow-lg"
              >
                <span>Deleted card: "{undoDeleted.card.front.slice(0, 60)}"</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleUndoDelete}
                    className="font-black text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => setUndoDeleted(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {statusMessage && (
            <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-800 dark:text-indigo-200">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                <span>{statusMessage}</span>
              </div>
              <button type="button" onClick={() => setStatusMessage(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* MASTERY PROGRESS BAR + BOX FILTERS */}
          {deckCards.length > 0 && (
            <div className="max-w-2xl mx-auto w-full space-y-3">
              {/* Weighted Mastery Progress Bar */}
              <div className="p-3.5 rounded-2xl bg-white/75 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800/80 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700 dark:text-slate-200">
                    Deck Mastery Progress
                  </span>
                  <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">
                    {masteryStats.masteryPct}% Mastered
                  </span>
                </div>

                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-indigo-500 to-indigo-600 rounded-full"
                    initial={false}
                    animate={{ width: `${masteryStats.masteryPct}%` }}
                    transition={{ type: 'spring', stiffness: 180, damping: 24 }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>
                    Showing Card {filteredCards.length > 0 ? currentIndex + 1 : 0} of {filteredCards.length}
                  </span>
                  <span>
                    Box 3 Mastered: {masteryStats.box3} · Box 2 Familiar: {masteryStats.box2} · Box 1 Learning: {masteryStats.box1}
                  </span>
                </div>
              </div>

              {/* Box Filter Tabs */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {(['all', 1, 2, 3, 'bookmarked'] as const).map((filter) => {
                  const count =
                    filter === 'all'
                      ? deckCards.length
                      : filter === 'bookmarked'
                      ? deckCards.filter((c) => c.bookmarked).length
                      : deckCards.filter((c) => (c.box || 1) === filter).length;
                  const label =
                    filter === 'all'
                      ? 'All'
                      : filter === 'bookmarked'
                      ? 'Starred'
                      : `Box ${filter}`;
                  const isActive = activeBoxFilter === filter;
                  return (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => {
                        setActiveBoxFilter(filter);
                        setCurrentIndex(0);
                        setIsFlipped(false);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        isActive
                          ? 'bg-[#5145F5] text-white shadow-xs'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                      }`}
                    >
                      {label} ({count})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* MAIN 3D FLIPPING FLASHCARD STAGE */}
          {filteredCards.length === 0 ? (
            <div className="max-w-2xl mx-auto py-16 px-6 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-white/50 dark:bg-slate-900/40 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Layers className="w-6 h-6" />
              </div>
              <h3 className="text-base font-black text-slate-800 dark:text-slate-200">
                {deckCards.length === 0
                  ? 'No flashcards in this deck yet'
                  : 'No flashcards match this Box filter'}
              </h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {deckCards.length === 0
                  ? 'Select Uploaded Materials or Internet Resources above to generate flashcards with AI, or create one manually.'
                  : 'Switch to "All" or another box filter to continue reviewing cards.'}
              </p>
              {deckCards.length > 0 && activeBoxFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveBoxFilter('all');
                    setCurrentIndex(0);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  Show All Cards ({deckCards.length})
                </button>
              )}
            </div>
          ) : currentCard ? (
            <div className="max-w-2xl mx-auto w-full space-y-4">
              {/* 3D Glassmorphic Flip Card */}
              <div
                style={{ perspective: 1200 }}
                className="w-full h-80 sm:h-96 select-none cursor-pointer group"
                onClick={handleFlip}
              >
                <motion.div
                  style={{ transformStyle: 'preserve-3d' }}
                  animate={{ rotateY: isFlipped ? 180 : 0 }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                  className="relative w-full h-full rounded-3xl"
                >
                  {/* FRONT FACE */}
                  <div
                    style={{ backfaceVisibility: 'hidden' }}
                    className="absolute inset-0 w-full h-full rounded-3xl p-6 sm:p-8 flex flex-col justify-between bg-white/85 dark:bg-slate-900/85 backdrop-blur-2xl border-2 border-slate-200/90 dark:border-slate-800/90 shadow-xl group-hover:border-indigo-400 dark:group-hover:border-indigo-600 transition-colors"
                  >
                    {/* Header Toolbar */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2.5 py-1 rounded-xl text-[10px] font-extrabold uppercase tracking-wider bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/60 truncate">
                          {currentCard.topic || 'Concept'}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 shrink-0">
                          Box {currentCard.box || 1}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => speakText(currentCard.front)}
                          title="Listen"
                          className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleBookmark(currentCard.id)}
                          title="Star card"
                          className={`p-2 rounded-xl cursor-pointer ${
                            currentCard.bookmarked
                              ? 'text-amber-500'
                              : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Bookmark className={`w-4 h-4 ${currentCard.bookmarked ? 'fill-current' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(currentCard)}
                          title="Edit flashcard"
                          className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCard(currentCard.id)}
                          title="Delete flashcard"
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Prompt */}
                    <div className="flex-1 flex items-center justify-center text-center px-3 overflow-y-auto">
                      <MarkdownMathRenderer
                        content={currentCard.front}
                        className="text-base sm:text-xl font-bold text-slate-900 dark:text-white leading-relaxed [&_p]:my-0.5"
                      />
                    </div>

                    {/* Hint */}
                    <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-400">
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>Click card or press Space to reveal answer</span>
                    </div>
                  </div>

                  {/* BACK FACE */}
                  <div
                    style={{
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)'
                    }}
                    className="absolute inset-0 w-full h-full rounded-3xl p-6 sm:p-8 flex flex-col justify-between bg-indigo-50/90 dark:bg-slate-900/90 backdrop-blur-2xl border-2 border-indigo-300 dark:border-indigo-800/80 shadow-2xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-xl text-[10px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950/80 text-indigo-900 dark:text-indigo-200 border border-indigo-200/70 dark:border-indigo-800/60">
                        Answer
                      </span>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => speakText(currentCard.back)}
                          title="Listen"
                          className="p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-white/60 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCard(currentCard.id)}
                          title="Delete flashcard"
                          className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 flex items-center justify-center text-center px-3 overflow-y-auto max-h-56">
                      <MarkdownMathRenderer
                        content={currentCard.back}
                        className="text-sm sm:text-base font-semibold text-slate-800 dark:text-slate-100 leading-relaxed [&_p]:my-1"
                      />
                    </div>

                    <div className="flex items-center justify-center text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                      <span>Choose a Box below to update mastery</span>
                    </div>
                  </div>
                </motion.div>
              </div>

              {/* LEITNER BOX RATING BUTTONS (Standard Brand & Status Colors) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleRateCard('again')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 shadow-xs cursor-pointer transition-all active:scale-97"
                >
                  <span className="text-xs font-black">1 · Again</span>
                  <span className="text-[10px] text-slate-400 font-semibold">Box 1</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('hard')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-400 shadow-xs cursor-pointer transition-all active:scale-97"
                >
                  <span className="text-xs font-black">2 · Hard</span>
                  <span className="text-[10px] text-amber-600/80 font-bold">Box 1</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('good')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800/60 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 shadow-xs cursor-pointer transition-all active:scale-97"
                >
                  <span className="text-xs font-black">3 · Good</span>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-extrabold">Box 2</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('easy')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800/60 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-blue-700 dark:text-blue-300 shadow-xs cursor-pointer transition-all active:scale-97"
                >
                  <span className="text-xs font-black">4 · Easy</span>
                  <span className="text-[10px] text-blue-600 dark:text-blue-400 font-extrabold">Box 3</span>
                </button>
              </div>

              {/* Prev / Next Bar */}
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 px-2">
                <button
                  type="button"
                  onClick={() => {
                    if (currentIndex > 0) {
                      setIsFlipped(false);
                      setCurrentIndex((i) => i - 1);
                    }
                  }}
                  disabled={currentIndex === 0}
                  className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>

                <span className="text-[11px] hidden sm:inline">
                  Space: Flip · Keys 1-4: Rate Mastery
                </span>

                <button
                  type="button"
                  onClick={() => {
                    if (currentIndex < filteredCards.length - 1) {
                      setIsFlipped(false);
                      setCurrentIndex((i) => i + 1);
                    }
                  }}
                  disabled={currentIndex >= filteredCards.length - 1}
                  className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : null}

          {/* 5. MANAGE ALL CARDS LIST (View, Jump, Edit, Star, Delete unwanted flashcards easily) */}
          <AnimatePresence>
            {isDeckListExpanded && deckCards.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="p-4 sm:p-5 rounded-3xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">
                      All Flashcards in "{activeDeck?.title}" ({deckCards.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeDeck && window.confirm('Delete all flashcards in this deck?')) {
                          saveCardsToDeck(activeDeck.id, []);
                          setCurrentIndex(0);
                          setIsDeckListExpanded(false);
                        }
                      }}
                      className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Clear All Cards
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-96 overflow-y-auto pr-1">
                    {deckCards.map((card, idx) => (
                      <div
                        key={card.id}
                        className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-850 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveBoxFilter('all');
                              setCurrentIndex(idx);
                              setIsFlipped(false);
                            }}
                            className="text-left min-w-0 flex-1 cursor-pointer group"
                          >
                            <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 line-clamp-2">
                              {idx + 1}. <MarkdownMathRenderer content={card.front} inline />
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-1">
                              <MarkdownMathRenderer content={card.back} inline />
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditModal(card)}
                              title="Edit card"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCard(card.id)}
                              title="Delete card"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-200/60 dark:border-slate-800">
                          <span className="font-bold text-indigo-700 dark:text-indigo-400">{card.topic}</span>
                          <span className="px-2 py-0.5 rounded-md font-bold bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            Box {card.box || 1}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 6. CREATE / EDIT FLASHCARD MODAL */}
      <AnimatePresence>
        {isCardModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {editingCardId ? 'Edit Flashcard' : 'Add Custom Flashcard'}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsCardModalOpen(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveCardForm} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Front (Question or Prompt)
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={cardFrontInput}
                    onChange={(e) => setCardFrontInput(e.target.value)}
                    placeholder="e.g., What is Newton's Second Law of Motion?"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-[#5145F5]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Back (Answer or Explanation)
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={cardBackInput}
                    onChange={(e) => setCardBackInput(e.target.value)}
                    placeholder="e.g., Force equals mass times acceleration (F = m * a)."
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-[#5145F5]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Topic Tag
                    </label>
                    <input
                      type="text"
                      value={cardTopicInput}
                      onChange={(e) => setCardTopicInput(e.target.value)}
                      placeholder="e.g., Physics"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Difficulty
                    </label>
                    <select
                      value={cardDiffInput}
                      onChange={(e) => setCardDiffInput(e.target.value as 'Easy' | 'Medium' | 'Hard')}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsCardModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#5145F5] hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer shadow-md shadow-indigo-600/20"
                  >
                    {editingCardId ? 'Update Card' : 'Save Card'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
