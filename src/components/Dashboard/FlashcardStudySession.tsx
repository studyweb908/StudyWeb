import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import confetti from 'canvas-confetti';
import {
  Layers,
  Sparkles,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Bookmark,
  Plus,
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  Zap,
  Globe,
  Folder,
  Trophy,
  Shuffle,
  Eye,
  RefreshCw,
  Search,
  BookOpen,
  HelpCircle,
  BarChart2,
  Sliders,
  Check,
  X,
  Flame,
  ArrowRight
} from 'lucide-react';
import { FlashcardItem, Workspace } from './WorkspaceTypes';
import { StudyTrackerService } from '../../services/StudyTrackerService';
import {
  playCardFlipSound,
  playCardSuccessSound,
  playCardAgainSound,
  playMatchSuccessSound,
  playMatchMissSound,
  playSessionCompleteSound
} from '../../utils/soundEffects';

export interface FlashcardStudySessionProps {
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  onSelectWorkspace?: (ws: Workspace) => void;
  onUpdateWorkspace?: (updatedFields: Partial<Workspace>) => void;
}

// Curated Starter Decks for Zero-Friction Study
const CURATED_DECKS: Record<string, { title: string; category: string; description: string; cards: FlashcardItem[] }> = {
  'ap-bio': {
    title: 'AP Biology Essentials',
    category: 'Biology',
    description: 'Core cellular mechanisms, genetics, respiration, and molecular biology.',
    cards: [
      {
        id: 'cur-bio-1',
        front: 'What is the primary role of ATP Synthase in cellular respiration?',
        back: 'ATP Synthase utilizes the proton gradient across the inner mitochondrial membrane (chemiosmosis) to phosphorylate ADP into ATP during oxidative phosphorylation.',
        topic: 'Cellular Respiration',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-bio-2',
        front: 'What is the function of the Calvin Cycle in photosynthesis?',
        back: 'The Calvin Cycle fixes atmospheric CO2 into G3P (glyceraldehyde-3-phosphate) in the stroma using NADPH and ATP produced during the light-dependent reactions.',
        topic: 'Photosynthesis',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-bio-3',
        front: 'How does CRISPR-Cas9 achieve targeted genome editing?',
        back: 'A guide RNA (gRNA) directs the Cas9 endonuclease to a matching 20-nucleotide genomic sequence adjacent to a PAM site, creating a precise double-stranded break for gene alteration.',
        topic: 'Genetics & Biotechnology',
        difficulty: 'Hard',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-bio-4',
        front: 'Explain the difference between Mitosis and Meiosis.',
        back: 'Mitosis produces two genetically identical diploid daughter cells for growth/repair; Meiosis produces four genetically diverse haploid gametes through two successive nuclear divisions and crossing over.',
        topic: 'Cell Division',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-bio-5',
        front: 'What is the Fluid Mosaic Model of cell membranes?',
        back: 'It describes the plasma membrane as a dynamic phospholipid bilayer with laterally moving embedded proteins, cholesterol molecules for fluidity regulation, and carbohydrates for cell recognition.',
        topic: 'Cell Structure',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-bio-6',
        front: 'What is the Central Dogma of Molecular Biology?',
        back: 'Genetic information flows directionally from DNA to RNA via transcription, and from RNA to functional protein polypeptide chains via translation.',
        topic: 'Molecular Biology',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      }
    ]
  },
  'calc-deriv': {
    title: 'Calculus & Derivatives',
    category: 'Mathematics',
    description: 'Fundamental limits, rules of differentiation, and integration fundamentals.',
    cards: [
      {
        id: 'cur-calc-1',
        front: 'State the formal definition of the derivative f\'(x).',
        back: "f'(x) = lim(h -> 0) [f(x + h) - f(x)] / h, representing the instantaneous rate of change of f(x) with respect to x.",
        topic: 'Derivatives',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-calc-2',
        front: 'What is the Product Rule for differentiation?',
        back: "d/dx [u(x) * v(x)] = u'(x) * v(x) + u(x) * v'(x). Derivative of the first times second, plus first times derivative of the second.",
        topic: 'Differentiation Rules',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-calc-3',
        front: "State the Fundamental Theorem of Calculus (Part 1).",
        back: "If f is continuous on [a, b] and F(x) = ∫[a to x] f(t) dt, then F'(x) = f(x) for all x in (a, b).",
        topic: 'Integration',
        difficulty: 'Hard',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-calc-4',
        front: "When can L'Hôpital's Rule be applied?",
        back: "Only when evaluating limits that result in indeterminate forms 0/0 or ±∞/±∞, and where the derivatives of numerator and denominator exist near the point.",
        topic: 'Limits',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-calc-5',
        front: 'What does the Mean Value Theorem state?',
        back: "If f is continuous on [a, b] and differentiable on (a, b), there exists at least one c in (a, b) such that f'(c) = [f(b) - f(a)] / (b - a).",
        topic: 'Theorems',
        difficulty: 'Hard',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-calc-6',
        front: 'What is the derivative of ln(x)?',
        back: 'd/dx [ln(x)] = 1/x for x > 0.',
        topic: 'Logarithmic Derivatives',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      }
    ]
  },
  'ap-physics': {
    title: 'AP Physics Mechanics',
    category: 'Physics',
    description: 'Newtonian mechanics, work-energy theorem, momentum, and rotational motion.',
    cards: [
      {
        id: 'cur-phys-1',
        front: "State Newton's Second Law of Motion in mathematical form.",
        back: "F_net = m * a (or F_net = dp/dt), stating that net external force equals mass times acceleration, proportional to rate of change of linear momentum.",
        topic: 'Newtonian Laws',
        difficulty: 'Easy',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-phys-2',
        front: 'State the Work-Energy Theorem.',
        back: 'The net work done on an object by all forces equals its change in kinetic energy: W_net = ΔKE = 0.5 * m * v_f^2 - 0.5 * m * v_i^2.',
        topic: 'Work & Energy',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-phys-3',
        front: 'Under what condition is total linear momentum conserved?',
        back: 'Total linear momentum is strictly conserved in an isolated system where the net external force acting on the system is zero (ΣF_ext = 0).',
        topic: 'Conservation Laws',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-phys-4',
        front: 'What is the period T of a simple harmonic oscillator with mass m and spring constant k?',
        back: 'T = 2π * √(m / k). Period depends only on the mass and stiffness, independent of the amplitude.',
        topic: 'Oscillations',
        difficulty: 'Hard',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-phys-5',
        front: 'What is rotational torque (τ) about an axis?',
        back: 'τ = r * F * sin(θ) = r × F, where r is the lever arm distance, F is applied force, and θ is the angle between the position vector and force vector.',
        topic: 'Rotational Motion',
        difficulty: 'Medium',
        box: 1,
        bookmarked: false
      },
      {
        id: 'cur-phys-6',
        front: 'Explain Bernoulli’s Principle for fluid flow.',
        back: 'In steady, incompressible, frictionless flow, an increase in fluid speed occurs simultaneously with a decrease in static pressure: P + 0.5*ρ*v^2 + ρ*g*h = constant.',
        topic: 'Fluid Dynamics',
        difficulty: 'Hard',
        box: 1,
        bookmarked: false
      }
    ]
  }
};

type StudyMode = 'leitner' | 'match' | 'speed';

interface MatchTile {
  id: string;
  cardId: string;
  type: 'front' | 'back';
  text: string;
  isMatched: boolean;
  isFlipped: boolean;
}

export default function FlashcardStudySession({
  workspaces = [],
  activeWorkspace = null,
  onSelectWorkspace,
  onUpdateWorkspace
}: FlashcardStudySessionProps) {
  // 1. Deck Selection State
  const [selectedDeckKey, setSelectedDeckKey] = useState<string>(() => {
    if (activeWorkspace) return `ws-${activeWorkspace.id}`;
    return 'ap-bio';
  });

  // 2. Active Mode State
  const [studyMode, setStudyMode] = useState<StudyMode>('leitner');

  // 3. Local Card Storage / Sync
  const [deckCards, setDeckCards] = useState<FlashcardItem[]>([]);
  const [activeBoxFilter, setActiveBoxFilter] = useState<'all' | 1 | 2 | 3>('all');

  // 4. Leitner Study Session State
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [reviewedCards, setReviewedCards] = useState<Set<string>>(new Set());
  const [sessionXp, setSessionXp] = useState(0);
  const [againCount, setAgainCount] = useState(0);
  const [goodCount, setGoodCount] = useState(0);
  const [easyCount, setEasyCount] = useState(0);
  const [isSessionCompleted, setIsSessionCompleted] = useState(false);
  const [sessionStartTime] = useState<number>(Date.now());

  // 5. Match Game State ("Instant turning index game")
  const [matchTiles, setMatchTiles] = useState<MatchTile[]>([]);
  const [selectedTileA, setSelectedTileA] = useState<MatchTile | null>(null);
  const [selectedTileB, setSelectedTileB] = useState<MatchTile | null>(null);
  const [matchTurns, setMatchTurns] = useState(0);
  const [matchCombos, setMatchCombos] = useState(0);
  const [matchStartTime, setMatchStartTime] = useState<number | null>(null);
  const [matchElapsedSeconds, setMatchElapsedSeconds] = useState(0);
  const [isMatchWon, setIsMatchWon] = useState(false);
  const matchTimerRef = useRef<any>(null);

  // 6. Speed Review Mode State
  const [speedTimer, setSpeedTimer] = useState(10);
  const speedIntervalRef = useRef<any>(null);

  // 7. Modals
  const [isAiGenerateModalOpen, setIsAiGenerateModalOpen] = useState(false);
  const [isCreateCardModalOpen, setIsCreateCardModalOpen] = useState(false);

  // 8. AI Generation Form State
  const [aiSourceType, setAiSourceType] = useState<'internet' | 'workspace'>('internet');
  const [aiTopicInput, setAiTopicInput] = useState('');
  const [aiCardCount, setAiCardCount] = useState(6);
  const [aiDifficulty, setAiDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [aiSelectedWorkspaceId, setAiSelectedWorkspaceId] = useState<string>(activeWorkspace?.id || workspaces[0]?.id || '');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // 9. Manual Card Form State
  const [newCardFront, setNewCardFront] = useState('');
  const [newCardBack, setNewCardBack] = useState('');
  const [newCardTopic, setNewCardTopic] = useState('');
  const [newCardDifficulty, setNewCardDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');

  // Load Cards based on Deck Selection
  useEffect(() => {
    if (selectedDeckKey.startsWith('ws-')) {
      const wsId = selectedDeckKey.replace('ws-', '');
      const ws = workspaces.find((w) => w.id === wsId) || (activeWorkspace?.id === wsId ? activeWorkspace : null);
      if (ws && Array.isArray(ws.flashcards) && ws.flashcards.length > 0) {
        setDeckCards(ws.flashcards);
      } else {
        // Fallback for workspace without flashcards
        setDeckCards([]);
      }
    } else if (CURATED_DECKS[selectedDeckKey]) {
      setDeckCards(CURATED_DECKS[selectedDeckKey].cards);
    } else {
      setDeckCards(CURATED_DECKS['ap-bio'].cards);
    }

    // Reset session metrics
    setCurrentIndex(0);
    setIsFlipped(false);
    setReviewedCards(new Set());
    setIsSessionCompleted(false);
  }, [selectedDeckKey, workspaces, activeWorkspace]);

  // Filter Cards by Box
  const filteredCards = useMemo(() => {
    if (activeBoxFilter === 'all') return deckCards;
    return deckCards.filter((c) => c.box === activeBoxFilter);
  }, [deckCards, activeBoxFilter]);

  const currentCard = filteredCards[currentIndex] || null;

  // Deck Title & Metadata
  const currentDeckMeta = useMemo(() => {
    if (selectedDeckKey.startsWith('ws-')) {
      const wsId = selectedDeckKey.replace('ws-', '');
      const ws = workspaces.find((w) => w.id === wsId) || activeWorkspace;
      return {
        title: ws?.name || 'Workspace Deck',
        category: ws?.subject || 'Workspace Materials',
        description: `Spaced repetition flashcards synced directly from ${ws?.name || 'your workspace'}.`,
        isWorkspace: true,
        workspaceId: wsId
      };
    }
    const cur = CURATED_DECKS[selectedDeckKey] || CURATED_DECKS['ap-bio'];
    return {
      title: cur.title,
      category: cur.category,
      description: cur.description,
      isWorkspace: false,
      workspaceId: null
    };
  }, [selectedDeckKey, workspaces, activeWorkspace]);

  // Audio Speech Synthesis
  const speakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {}
  };

  // Card Flip Action
  const handleFlip = useCallback(() => {
    playCardFlipSound();
    setIsFlipped((prev) => !prev);
  }, []);

  // Leitner Box Ratings Action
  const handleRateCard = useCallback((rating: 'again' | 'hard' | 'good' | 'easy') => {
    if (!currentCard) return;

    let targetBox: 1 | 2 | 3 = currentCard.box;
    let earnedXp = 5;

    if (rating === 'again') {
      playCardAgainSound();
      targetBox = 1;
      setAgainCount((c) => c + 1);
    } else if (rating === 'hard') {
      playCardAgainSound();
      targetBox = 1;
      earnedXp = 10;
    } else if (rating === 'good') {
      playCardSuccessSound();
      targetBox = 2;
      earnedXp = 15;
      setGoodCount((c) => c + 1);
    } else if (rating === 'easy') {
      playCardSuccessSound();
      targetBox = 3;
      earnedXp = 25;
      setEasyCount((c) => c + 1);
    }

    setSessionXp((prev) => prev + earnedXp);
    setReviewedCards((prev) => new Set(prev).add(currentCard.id));

    // Update card box in deck state
    const updatedCards = deckCards.map((c) => (c.id === currentCard.id ? { ...c, box: targetBox } : c));
    setDeckCards(updatedCards);

    // If workspace deck, sync back to workspace
    if (currentDeckMeta.isWorkspace && currentDeckMeta.workspaceId && onUpdateWorkspace) {
      onUpdateWorkspace({ flashcards: updatedCards });
    }

    // Advance to next card or finish
    setIsFlipped(false);
    if (currentIndex < filteredCards.length - 1) {
      setCurrentIndex((idx) => idx + 1);
    } else {
      // Session finished!
      setIsSessionCompleted(true);
      playSessionCompleteSound();
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 }
      });
      StudyTrackerService.recordStudyAction('flashcard', currentDeckMeta.title);
    }
  }, [currentCard, currentIndex, filteredCards.length, deckCards, currentDeckMeta, onUpdateWorkspace]);

  // Keyboard Navigation
  useEffect(() => {
    if (studyMode !== 'leitner' || isSessionCompleted) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in input/textarea
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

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
  }, [studyMode, isSessionCompleted, handleFlip, handleRateCard, currentIndex, filteredCards.length]);

  // Bookmark Toggle
  const handleToggleBookmark = (cardId: string) => {
    const updated = deckCards.map((c) => (c.id === cardId ? { ...c, bookmarked: !c.bookmarked } : c));
    setDeckCards(updated);
    if (currentDeckMeta.isWorkspace && onUpdateWorkspace) {
      onUpdateWorkspace({ flashcards: updated });
    }
  };

  // ==========================================
  // MATCH STUDY GAME ("Instant turning index game")
  // ==========================================
  const startMatchGame = useCallback(() => {
    setStudyMode('match');
    setIsMatchWon(false);
    setSelectedTileA(null);
    setSelectedTileB(null);
    setMatchTurns(0);
    setMatchCombos(0);
    setMatchElapsedSeconds(0);
    setMatchStartTime(Date.now());

    // Select up to 6 cards to create a balanced 12-tile grid
    const gameCards = [...deckCards].slice(0, 6);
    if (gameCards.length === 0) return;

    const tiles: MatchTile[] = [];
    gameCards.forEach((c) => {
      tiles.push({
        id: `tile-front-${c.id}`,
        cardId: c.id,
        type: 'front',
        text: c.front,
        isMatched: false,
        isFlipped: false
      });
      tiles.push({
        id: `tile-back-${c.id}`,
        cardId: c.id,
        type: 'back',
        text: c.back,
        isMatched: false,
        isFlipped: false
      });
    });

    // Shuffle tiles
    const shuffled = tiles.sort(() => Math.random() - 0.5);
    setMatchTiles(shuffled);

    if (matchTimerRef.current) clearInterval(matchTimerRef.current);
    matchTimerRef.current = setInterval(() => {
      setMatchElapsedSeconds((sec) => sec + 1);
    }, 1000);
  }, [deckCards]);

  // Match Game Tile Click
  const handleTileClick = (tile: MatchTile) => {
    if (tile.isMatched || tile.isFlipped) return;
    if (selectedTileA && selectedTileB) return; // Busy evaluating pair

    playCardFlipSound();

    // Flip selected tile
    setMatchTiles((prev) => prev.map((t) => (t.id === tile.id ? { ...t, isFlipped: true } : t)));

    if (!selectedTileA) {
      setSelectedTileA(tile);
    } else {
      setSelectedTileB(tile);
      setMatchTurns((t) => t + 1);

      // Check if Match!
      if (selectedTileA.cardId === tile.cardId && selectedTileA.type !== tile.type) {
        // Matched!
        playMatchSuccessSound();
        setMatchCombos((c) => c + 1);
        setSessionXp((xp) => xp + 30);

        setTimeout(() => {
          setMatchTiles((prev) =>
            prev.map((t) => (t.cardId === tile.cardId ? { ...t, isMatched: true, isFlipped: true } : t))
          );
          setSelectedTileA(null);
          setSelectedTileB(null);

          // Check if all matched
          setMatchTiles((currentTiles) => {
            const allDone = currentTiles.every((t) => t.isMatched || t.cardId === tile.cardId);
            if (allDone) {
              setIsMatchWon(true);
              if (matchTimerRef.current) clearInterval(matchTimerRef.current);
              playSessionCompleteSound();
              confetti({
                particleCount: 100,
                spread: 80,
                origin: { y: 0.5 }
              });
              StudyTrackerService.recordStudyAction('flashcard', `${currentDeckMeta.title} Match Game`);
            }
            return currentTiles;
          });
        }, 400);
      } else {
        // Mismatch
        playMatchMissSound();
        setMatchCombos(0);

        setTimeout(() => {
          setMatchTiles((prev) =>
            prev.map((t) => (t.id === selectedTileA.id || t.id === tile.id ? { ...t, isFlipped: false } : t))
          );
          setSelectedTileA(null);
          setSelectedTileB(null);
        }, 850);
      }
    }
  };

  useEffect(() => {
    return () => {
      if (matchTimerRef.current) clearInterval(matchTimerRef.current);
      if (speedIntervalRef.current) clearInterval(speedIntervalRef.current);
    };
  }, []);

  // ==========================================
  // AI GENERATION HANDLER (Internet + Workspace)
  // ==========================================
  const handleGenerateAiDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsGeneratingAi(true);
    setAiError(null);

    try {
      let requestPayload: any = {
        count: aiCardCount,
        difficulty: aiDifficulty,
        sourceType: aiSourceType
      };

      if (aiSourceType === 'internet') {
        if (!aiTopicInput.trim()) {
          setAiError('Please enter a topic or subject to generate flashcards.');
          setIsGeneratingAi(false);
          return;
        }
        requestPayload.topic = aiTopicInput.trim();
      } else {
        // Workspace mode
        const targetWs = workspaces.find((w) => w.id === aiSelectedWorkspaceId) || activeWorkspace;
        if (!targetWs) {
          setAiError('Please select a workspace with study notes or materials.');
          setIsGeneratingAi(false);
          return;
        }
        requestPayload.workspaceId = targetWs.id;
        requestPayload.notes = targetWs.notes || [];
        requestPayload.files = targetWs.files || [];
        requestPayload.topic = targetWs.name;
      }

      const res = await fetch('/api/generate-flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestPayload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate flashcards with AI.');
      }

      if (data.flashcards && Array.isArray(data.flashcards) && data.flashcards.length > 0) {
        const newCards: FlashcardItem[] = data.flashcards;

        // If in workspace mode, save cards to that workspace
        if (aiSourceType === 'workspace') {
          const targetWs = workspaces.find((w) => w.id === aiSelectedWorkspaceId) || activeWorkspace;
          if (targetWs && onUpdateWorkspace) {
            const combined = [...(targetWs.flashcards || []), ...newCards];
            onUpdateWorkspace({ flashcards: combined });
          }
          setSelectedDeckKey(`ws-${aiSelectedWorkspaceId}`);
        } else {
          // Custom generated Internet Deck
          setDeckCards(newCards);
        }

        setIsAiGenerateModalOpen(false);
        setAiTopicInput('');
        setCurrentIndex(0);
        setIsFlipped(false);
        playSessionCompleteSound();
        confetti({ particleCount: 50, spread: 60 });
      } else {
        throw new Error('AI did not return any flashcard items. Please try again.');
      }
    } catch (err: any) {
      setAiError(err.message || 'Unable to generate flashcards. Please try again.');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Manual Card Creation
  const handleCreateManualCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCardFront.trim() || !newCardBack.trim()) return;

    const newCard: FlashcardItem = {
      id: `fc-manual-${Date.now()}`,
      front: newCardFront.trim(),
      back: newCardBack.trim(),
      topic: newCardTopic.trim() || currentDeckMeta.category || 'General',
      difficulty: newCardDifficulty,
      box: 1,
      bookmarked: false
    };

    const updated = [newCard, ...deckCards];
    setDeckCards(updated);

    if (currentDeckMeta.isWorkspace && currentDeckMeta.workspaceId && onUpdateWorkspace) {
      onUpdateWorkspace({ flashcards: updated });
    }

    setNewCardFront('');
    setNewCardBack('');
    setNewCardTopic('');
    setIsCreateCardModalOpen(false);
    playCardSuccessSound();
  };

  return (
    <div className="w-full min-h-[calc(100vh-5rem)] flex flex-col space-y-6 pb-12">
      {/* 1. Header & Glassmorphism Deck Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-5 rounded-3xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-xs">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                  Flashcard Study Sessions
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                  NotebookLM Engine
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {currentDeckMeta.description}
              </p>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Deck Switcher Dropdown */}
          <div className="relative">
            <select
              value={selectedDeckKey}
              onChange={(e) => setSelectedDeckKey(e.target.value)}
              className="px-3.5 py-2 text-xs font-bold rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
            >
              <optgroup label="Curated Master Decks">
                <option value="ap-bio">🧬 AP Biology Essentials</option>
                <option value="calc-deriv">📐 Calculus & Derivatives</option>
                <option value="ap-physics">⚡ AP Physics Mechanics</option>
              </optgroup>
              {workspaces.length > 0 && (
                <optgroup label="Your Workspaces">
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={`ws-${ws.id}`}>
                      📁 {ws.name} ({ws.flashcards?.length || 0} cards)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* AI Generator Button */}
          <button
            onClick={() => setIsAiGenerateModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 hover:opacity-95 text-white font-bold text-xs shadow-sm cursor-pointer transition-transform active:scale-97"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Generate with AI</span>
          </button>

          {/* New Card Button */}
          <button
            onClick={() => setIsCreateCardModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 cursor-pointer transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Card</span>
          </button>
        </div>
      </div>

      {/* 2. Interactive Mode Selector & Box Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Mode Switcher Tabs */}
        <div className="flex items-center p-1 rounded-2xl bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 w-fit backdrop-blur-md">
          <button
            onClick={() => {
              setStudyMode('leitner');
              setIsSessionCompleted(false);
            }}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              studyMode === 'leitner'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>3D Flip Recall</span>
          </button>

          <button
            onClick={startMatchGame}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              studyMode === 'match'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>Match Turning Game</span>
            <span className="px-1.5 py-0.2 rounded-md bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-[9px]">
              Game
            </span>
          </button>
        </div>

        {/* Leitner Box Filters (Only in Leitner Mode) */}
        {studyMode === 'leitner' && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {(['all', 1, 2, 3] as const).map((box) => {
              const count = box === 'all' ? deckCards.length : deckCards.filter((c) => c.box === box).length;
              const label = box === 'all' ? 'All Cards' : `Box ${box}`;
              const isActive = activeBoxFilter === box;
              return (
                <button
                  key={box}
                  onClick={() => {
                    setActiveBoxFilter(box);
                    setCurrentIndex(0);
                    setIsFlipped(false);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white/60 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/60 dark:border-slate-800'
                  }`}
                >
                  {label} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ========================================== */}
      {/* 3A. LEITNER 3D FLIP MODE                   */}
      {/* ========================================== */}
      {studyMode === 'leitner' && (
        <div className="flex-1 flex flex-col items-center justify-center max-w-2xl mx-auto w-full space-y-6">
          {/* Progress Bar & Header Stats */}
          <div className="w-full flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 px-2">
            <span>
              Card {filteredCards.length > 0 ? currentIndex + 1 : 0} of {filteredCards.length}
            </span>
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1 text-amber-500">
                <Flame className="w-3.5 h-3.5 fill-current" />
                <span>+{sessionXp} XP</span>
              </span>
              <span>
                {filteredCards.length > 0 ? Math.round((reviewedCards.size / filteredCards.length) * 100) : 0}% Mastered
              </span>
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <motion.div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full"
              initial={{ width: 0 }}
              animate={{
                width: filteredCards.length > 0 ? `${(reviewedCards.size / filteredCards.length) * 100}%` : '0%'
              }}
              transition={{ ease: 'easeOut', duration: 0.3 }}
            />
          </div>

          {/* Empty Deck State */}
          {filteredCards.length === 0 ? (
            <div className="w-full py-20 px-6 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-md space-y-4">
              <div className="w-14 h-14 rounded-3xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <Layers className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-800 dark:text-slate-200">
                  No flashcards found in this view
                </h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1">
                  Generate instant study cards using AI from any topic or add your own cards.
                </p>
              </div>
              <div className="flex justify-center gap-3 pt-2">
                <button
                  onClick={() => setIsAiGenerateModalOpen(true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs shadow-sm cursor-pointer hover:bg-emerald-700"
                >
                  Generate with AI
                </button>
              </div>
            </div>
          ) : isSessionCompleted ? (
            /* Celebration Screen */
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="w-full p-8 rounded-3xl bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 backdrop-blur-2xl shadow-xl text-center space-y-6"
            >
              <div className="w-16 h-16 rounded-3xl bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto shadow-inner">
                <Trophy className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                  Session Completed! 🎉
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Great job reviewing {reviewedCards.size} cards from {currentDeckMeta.title}.
                </p>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-3 gap-3 py-2">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-400">Earned XP</span>
                  <p className="text-xl font-black text-amber-500 mt-0.5">+{sessionXp}</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-400">Mastered (Good/Easy)</span>
                  <p className="text-xl font-black text-emerald-500 mt-0.5">{goodCount + easyCount}</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-400">Review Again</span>
                  <p className="text-xl font-black text-rose-500 mt-0.5">{againCount}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  onClick={() => {
                    setCurrentIndex(0);
                    setIsFlipped(false);
                    setReviewedCards(new Set());
                    setIsSessionCompleted(false);
                  }}
                  className="px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm cursor-pointer transition-all"
                >
                  Study Again
                </button>
                <button
                  onClick={startMatchGame}
                  className="px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm cursor-pointer transition-all"
                >
                  Play Match Game
                </button>
              </div>
            </motion.div>
          ) : (
            /* 3D Glassmorphic Flip Card */
            <div className="w-full space-y-5">
              <div
                style={{ perspective: 1200 }}
                className="w-full h-80 sm:h-96 select-none cursor-pointer group"
                onClick={handleFlip}
              >
                <motion.div
                  style={{ transformStyle: 'preserve-3d' }}
                  animate={{ rotateY: isFlipped ? 180 : 0 }}
                  transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                  className="relative w-full h-full rounded-3xl"
                >
                  {/* FRONT FACE */}
                  <div
                    style={{ backfaceVisibility: 'hidden' }}
                    className="absolute inset-0 w-full h-full rounded-3xl p-6 sm:p-8 flex flex-col justify-between bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl border-2 border-slate-200/90 dark:border-slate-800/90 shadow-xl group-hover:border-emerald-400 dark:group-hover:border-emerald-600 transition-colors"
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-xl text-[10px] font-extrabold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60">
                          {currentCard.topic}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold text-slate-500 bg-slate-100 dark:bg-slate-800">
                          Box {currentCard.box}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => speakText(currentCard.front)}
                          title="Listen to prompt"
                          className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleBookmark(currentCard.id)}
                          title="Bookmark card"
                          className={`p-2 rounded-xl transition-colors cursor-pointer ${
                            currentCard.bookmarked
                              ? 'text-amber-500 fill-amber-500'
                              : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Bookmark className={`w-4 h-4 ${currentCard.bookmarked ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {/* Question Content */}
                    <div className="flex-1 flex items-center justify-center text-center px-4">
                      <p className="text-base sm:text-xl font-bold text-slate-900 dark:text-white leading-relaxed">
                        {currentCard.front}
                      </p>
                    </div>

                    {/* Card Footer Hint */}
                    <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-400">
                      <RotateCw className="w-3.5 h-3.5 animate-spin-slow" />
                      <span>Tap card or press Space to reveal answer</span>
                    </div>
                  </div>

                  {/* BACK FACE */}
                  <div
                    style={{
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)'
                    }}
                    className="absolute inset-0 w-full h-full rounded-3xl p-6 sm:p-8 flex flex-col justify-between bg-emerald-50/90 dark:bg-slate-900/90 backdrop-blur-2xl border-2 border-emerald-300 dark:border-emerald-700/80 shadow-2xl"
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded-xl text-[10px] font-extrabold uppercase tracking-wider bg-emerald-200/80 dark:bg-emerald-900/80 text-emerald-900 dark:text-emerald-100">
                        Answer & Key Concept
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          speakText(currentCard.back);
                        }}
                        title="Listen to answer"
                        className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-white/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Answer Content */}
                    <div className="flex-1 flex items-center justify-center text-center px-4 overflow-y-auto max-h-56">
                      <p className="text-sm sm:text-base font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                        {currentCard.back}
                      </p>
                    </div>

                    {/* Back Footer */}
                    <div className="flex items-center justify-center text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <span>Rate your recall below to advance</span>
                    </div>
                  </div>
                </motion.div>
              </div>

              {/* Leitner Spaced Repetition Rating Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleRateCard('again')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 shadow-xs cursor-pointer transition-all active:scale-97 group"
                >
                  <span className="text-xs font-black">1 · Again</span>
                  <span className="text-[10px] text-slate-400 group-hover:text-rose-500 font-semibold">Box 1 (Daily)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('hard')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-600 dark:text-amber-400 shadow-xs cursor-pointer transition-all active:scale-97 group"
                >
                  <span className="text-xs font-black">2 · Hard</span>
                  <span className="text-[10px] text-slate-400 group-hover:text-amber-500 font-semibold">Keep Box 1</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('good')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900/60 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-blue-600 dark:text-blue-400 shadow-xs cursor-pointer transition-all active:scale-97 group"
                >
                  <span className="text-xs font-black">3 · Good</span>
                  <span className="text-[10px] text-slate-400 group-hover:text-blue-500 font-semibold">Box 2 (+15 XP)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateCard('easy')}
                  className="flex flex-col items-center justify-center p-3 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 shadow-xs cursor-pointer transition-all active:scale-97 group"
                >
                  <span className="text-xs font-black">4 · Easy</span>
                  <span className="text-[10px] text-slate-400 group-hover:text-emerald-500 font-semibold">Box 3 (+25 XP)</span>
                </button>
              </div>

              {/* Prev / Next Navigation Arrows */}
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400 px-2 pt-2">
                <button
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

                <span className="text-[11px] text-slate-400">
                  Keyboard: <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px]">Space</kbd> Flip · <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px]">1-4</kbd> Rate
                </span>

                <button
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
          )}
        </div>
      )}

      {/* ========================================== */}
      {/* 3B. MATCH TURNING GAME MODE                */}
      {/* ========================================== */}
      {studyMode === 'match' && (
        <div className="flex-1 flex flex-col items-center max-w-4xl mx-auto w-full space-y-6">
          {/* Match Scoreboard */}
          <div className="w-full flex items-center justify-between p-4 rounded-2xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <Clock className="w-4 h-4 text-indigo-500" />
                <span>
                  {Math.floor(matchElapsedSeconds / 60)}:{(matchElapsedSeconds % 60).toString().padStart(2, '0')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <Zap className="w-4 h-4 text-amber-500" />
                <span>Turns: {matchTurns}</span>
              </div>
              {matchCombos > 1 && (
                <div className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-400 text-xs font-extrabold animate-pulse">
                  {matchCombos}x Combo! 🔥
                </div>
              )}
            </div>

            <button
              onClick={startMatchGame}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs cursor-pointer transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reshuffle</span>
            </button>
          </div>

          {/* Victory Modal */}
          {isMatchWon ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="w-full p-8 rounded-3xl bg-white/80 dark:bg-slate-900/80 border border-indigo-200 dark:border-indigo-900/80 backdrop-blur-2xl shadow-xl text-center space-y-5"
            >
              <div className="w-16 h-16 rounded-3xl bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto shadow-inner">
                <Trophy className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                  Match Master! 🏆
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  You matched all pairs in {matchElapsedSeconds}s across {matchTurns} turns!
                </p>
              </div>

              <div className="flex justify-center gap-3 pt-2">
                <button
                  onClick={startMatchGame}
                  className="px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm cursor-pointer transition-all"
                >
                  Play Again
                </button>
                <button
                  onClick={() => setStudyMode('leitner')}
                  className="px-5 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 cursor-pointer transition-all"
                >
                  Back to Flashcards
                </button>
              </div>
            </motion.div>
          ) : (
            /* Match Tiles Responsive Grid */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 w-full">
              {matchTiles.map((tile) => {
                const isSelected = selectedTileA?.id === tile.id || selectedTileB?.id === tile.id;
                return (
                  <motion.div
                    key={tile.id}
                    layout
                    onClick={() => handleTileClick(tile)}
                    whileHover={{ scale: tile.isMatched ? 1 : 1.02 }}
                    whileTap={{ scale: tile.isMatched ? 1 : 0.98 }}
                    className={`h-28 sm:h-36 p-3.5 rounded-2xl flex items-center justify-center text-center select-none cursor-pointer border transition-all duration-200 ${
                      tile.isMatched
                        ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300/60 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400 opacity-60 cursor-default'
                        : isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-950/80 border-indigo-500 text-indigo-700 dark:text-indigo-300 ring-2 ring-indigo-400 shadow-md'
                        : 'bg-white/80 dark:bg-slate-850/80 border-slate-200/90 dark:border-slate-800/90 text-slate-800 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 shadow-sm'
                    }`}
                  >
                    <p className="text-xs sm:text-sm font-bold line-clamp-4 leading-snug">
                      {tile.text}
                    </p>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================== */}
      {/* 4. AI GENERATE MODAL (Internet + Workspace) */}
      {/* ========================================== */}
      <AnimatePresence>
        {isAiGenerateModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      AI Flashcard Deck Generator
                    </h3>
                    <p className="text-[11px] text-slate-400">Generate concept-based active recall cards in seconds</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsAiGenerateModalOpen(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Source Switcher: Internet vs Workspace */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setAiSourceType('internet')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    aiSourceType === 'internet'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Internet Topic / Curriculum</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAiSourceType('workspace')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    aiSourceType === 'workspace'
                      ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Folder className="w-3.5 h-3.5" />
                  <span>My Workspace Notes</span>
                </button>
              </div>

              <form onSubmit={handleGenerateAiDeck} className="space-y-4">
                {aiSourceType === 'internet' ? (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Academic Topic or Subject
                    </label>
                    <input
                      type="text"
                      required
                      value={aiTopicInput}
                      onChange={(e) => setAiTopicInput(e.target.value)}
                      placeholder="e.g. Cellular Respiration, Calculus Integrals, WW2 Timeline..."
                      className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />

                    {/* Quick Topic Chips */}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {[
                        'Photosynthesis',
                        'Newton’s Laws',
                        'Organic Chemistry Mechanisms',
                        'Calculus Derivatives',
                        'World History Cold War'
                      ].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setAiTopicInput(chip)}
                          className="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 hover:text-indigo-600 cursor-pointer transition-colors"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Select Target Workspace
                    </label>
                    <select
                      value={aiSelectedWorkspaceId}
                      onChange={(e) => setAiSelectedWorkspaceId(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {workspaces.map((ws) => (
                        <option key={ws.id} value={ws.id}>
                          {ws.name} ({ws.notes?.length || 0} notes, {ws.files?.length || 0} files)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Card Count & Difficulty */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Number of Cards
                    </label>
                    <select
                      value={aiCardCount}
                      onChange={(e) => setAiCardCount(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value={5}>5 Flashcards</option>
                      <option value={8}>8 Flashcards</option>
                      <option value={12}>12 Flashcards</option>
                      <option value={16}>16 Flashcards</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Difficulty Level
                    </label>
                    <select
                      value={aiDifficulty}
                      onChange={(e) => setAiDifficulty(e.target.value as any)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="Easy">Easy (Definitions & Terms)</option>
                      <option value="Medium">Medium (Conceptual Recall)</option>
                      <option value="Hard">Hard (Formulas & Applications)</option>
                    </select>
                  </div>
                </div>

                {aiError && (
                  <p className="text-xs font-semibold text-rose-500 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60">
                    {aiError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsAiGenerateModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={isGeneratingAi}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-bold text-xs shadow-sm hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    {isGeneratingAi ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Generating Cards...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Generate Deck</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================== */}
      {/* 5. MANUAL CREATE CARD MODAL                */}
      {/* ========================================== */}
      <AnimatePresence>
        {isCreateCardModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <Plus className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      Create Custom Flashcard
                    </h3>
                    <p className="text-[11px] text-slate-400">Add a high-yield question and answer to this deck</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsCreateCardModalOpen(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateManualCard} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Front (Question or Prompt)
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={newCardFront}
                    onChange={(e) => setNewCardFront(e.target.value)}
                    placeholder="e.g. What is the First Law of Thermodynamics?"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Back (Explanation or Answer)
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={newCardBack}
                    onChange={(e) => setNewCardBack(e.target.value)}
                    placeholder="e.g. Energy cannot be created or destroyed, only transformed: ΔU = Q - W."
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Subtopic / Category
                    </label>
                    <input
                      type="text"
                      value={newCardTopic}
                      onChange={(e) => setNewCardTopic(e.target.value)}
                      placeholder="e.g. Thermodynamics"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Difficulty
                    </label>
                    <select
                      value={newCardDifficulty}
                      onChange={(e) => setNewCardDifficulty(e.target.value as any)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    >
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsCreateCardModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm cursor-pointer"
                  >
                    Save Card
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
