import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  FileText,
  Download,
  Copy,
  Check,
  RefreshCw,
  AlertTriangle,
  Sparkles,
  BookOpen,
  Calculator,
  CheckSquare,
  Printer,
  Loader2,
  Compass,
  Layers,
  Lightbulb,
  ListOrdered
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { Workspace } from './WorkspaceTypes';
import { supabase } from '../../lib/supabase';
import { toValidUuid } from '../../utils/uuid';

export interface CheatSheetData {
  title: string;
  subject?: string;
  subtitle?: string;
  problemSolvingSteps?: Array<{ step: string; action: string; tip?: string }>;
  keyFormulas?: Array<{ name: string; formula: string; note?: string }>;
  coreDefinitions?: Array<{ term: string; definition: string }>;
  keyConcepts?: Array<{ title: string; breakdown: string }>;
  keyDiagrams?: Array<{ title: string; breakdown: string; visualFlow?: string[] }>;
  keyDiagramsAndConcepts?: Array<{ title: string; breakdown: string }>;
  examTraps?: Array<{ trap: string; howToAvoid: string }>;
  lastMinuteChecklist?: string[];
}

interface CheatSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: Workspace;
}

export default function CheatSheetModal({ isOpen, onClose, workspace }: CheatSheetModalProps) {
  const [cheatSheet, setCheatSheet] = useState<CheatSheetData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<'analyzing' | 'synthesizing'>('analyzing');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'toolkit' | 'concepts' | 'traps'>('all');
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});

  const toggleCheck = (idx: number) => {
    setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const buildClientFallbackSheet = (): CheatSheetData => {
    const keyFormulas: Array<{ name: string; formula: string; note?: string }> = [];
    const coreDefinitions: Array<{ term: string; definition: string }> = [];
    const keyDiagramsAndConcepts: Array<{ title: string; breakdown: string }> = [];
    const examTraps: Array<{ trap: string; howToAvoid: string }> = [];
    const lastMinuteChecklist: string[] = [];

    const problemSolvingSteps = [
      {
        step: 'Step 1: Identify & Classify',
        action: `List all given values, target unknowns, and boundary conditions for ${workspace.subject || workspace.name}.`,
        tip: 'Write down target variable symbol immediately.'
      },
      {
        step: 'Step 2: Check Standard Units',
        action: 'Convert all given quantities to SI units before substituting into equations.',
        tip: 'Watch for prefixes like kilo, micro, milli, or hours.'
      },
      {
        step: 'Step 3: Choose Equation & Isolate',
        action: 'Select the primary formula, rearrange algebraically to isolate the unknown, then substitute numbers.',
        tip: 'Algebraic isolation first prevents arithmetic slips.'
      },
      {
        step: 'Step 4: Dimension & Reality Check',
        action: 'Verify that the final answer has correct units and a physically plausible magnitude.',
        tip: 'Does the sign and order of magnitude make sense?'
      }
    ];

    (workspace.files || []).forEach((f) => {
      const fname = String(f.name || 'Study Material').replace(/\.[^/.]+$/, '');
      if (Array.isArray(f.formulas)) {
        f.formulas.slice(0, 6).forEach((eq, idx) => {
          const s = String(eq || '').trim();
          if (s) keyFormulas.push({ name: `${fname} Formula ${idx + 1}`, formula: s, note: 'Verify units before calculating.' });
        });
      }
      if (Array.isArray(f.highlights)) {
        f.highlights.slice(0, 4).forEach((h) => {
          const s = String(h || '').trim();
          if (s) keyDiagramsAndConcepts.push({ title: fname, breakdown: s });
        });
      }
      const body = String(f.summary || f.transcription || f.contentText || '').trim();
      if (body) {
        if (keyFormulas.length < 8) {
          const formulaMatches = body.match(/(?:[A-Za-z0-9\s()^_{}\\]+\s*=\s*[^.\n,;]{2,60})|(?:\$[^$]+\$)|(?:\\frac\{[^}]+\}\{[^}]+\})/g);
          if (formulaMatches) {
            for (const fm of formulaMatches.slice(0, 4)) {
              const cleaned = fm.replace(/^\$|\$$/g, '').trim();
              if (cleaned.length >= 3 && cleaned.length <= 80 && /[=+\-*/^]/.test(cleaned) && !keyFormulas.some(kf => kf.formula === cleaned)) {
                keyFormulas.push({
                  name: `${fname} Equation`,
                  formula: cleaned,
                  note: 'Verify variables and SI units.'
                });
              }
            }
          }
        }

        const sentences = body.split(/(?<=[.!?])\s+/).filter((s) => s.length > 25 && s.length < 220);
        for (const s of sentences.slice(0, 6)) {
          const defMatch = s.match(/^([A-Z][A-Za-z0-9\s\-()]{2,40}?)\s+(?:is defined as|is|are|refers to|means|states that)\s+(.+)$/);
          if (defMatch && coreDefinitions.length < 6) {
            coreDefinitions.push({ term: defMatch[1].trim(), definition: defMatch[2].trim() });
          } else if (keyDiagramsAndConcepts.length < 6) {
            keyDiagramsAndConcepts.push({ title: fname, breakdown: s });
          }
        }
      }
      lastMinuteChecklist.push(`Review key concepts and worked examples from ${fname}`);
    });

    (workspace.notes || []).forEach((n) => {
      const clean = String(n.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (clean && keyDiagramsAndConcepts.length < 6) {
        keyDiagramsAndConcepts.push({ title: n.title || 'Note', breakdown: clean.slice(0, 220) });
      }
    });

    (workspace.flashcards || []).slice(0, 6).forEach((c) => {
      if (c.front && c.back && coreDefinitions.length < 6) {
        coreDefinitions.push({ term: c.front, definition: c.back });
      }
    });

    (workspace.quizzes || []).slice(0, 4).forEach((q) => {
      if (q.question && q.explanation && examTraps.length < 4) {
        examTraps.push({ trap: q.question.slice(0, 110), howToAvoid: q.explanation.slice(0, 160) });
      }
    });

    if (keyDiagramsAndConcepts.length === 0 && coreDefinitions.length === 0) {
      keyDiagramsAndConcepts.push({
        title: workspace.name,
        breakdown: `Key conceptual principles, takeaways, and foundational knowledge for ${workspace.subject || workspace.name}.`
      });
    }

    const hasRealFormulas = keyFormulas.length > 0;
    const hasRealDefinitions = coreDefinitions.length > 0;
    const isPureConcepts = !hasRealFormulas && !hasRealDefinitions;

    const keyConcepts: Array<{ title: string; breakdown: string }> = [];
    const keyDiagrams: Array<{ title: string; breakdown: string; visualFlow?: string[] }> = [];

    keyDiagramsAndConcepts.forEach((item) => {
      if (!isPureConcepts && /diagram|flowchart|cycle|process|model|architecture|mechanism|pipeline/i.test(item.title + ' ' + item.breakdown)) {
        const sentences = item.breakdown.split(/(?:[.\n➔]|->)\s*/).map(s => s.trim()).filter(s => s.length > 3 && s.length < 60);
        keyDiagrams.push({
          title: item.title,
          breakdown: item.breakdown,
          visualFlow: sentences.length >= 2 ? sentences.slice(0, 5) : undefined
        });
      } else {
        keyConcepts.push({ title: item.title, breakdown: item.breakdown });
      }
    });

    if (keyConcepts.length === 0 && keyDiagramsAndConcepts.length > 0) {
      keyConcepts.push(...keyDiagramsAndConcepts);
    }

    return {
      title: `${workspace.name} — 1-Page Cheat Sheet`,
      subject: workspace.subject || 'General',
      subtitle: isPureConcepts
        ? 'Core Conceptual Mastery & High-Yield Principles'
        : 'High-Yield Problem-Solving Toolkit, Formulas, Concepts & Exam Traps',
      problemSolvingSteps: isPureConcepts ? [] : problemSolvingSteps,
      keyFormulas: keyFormulas.slice(0, 8),
      coreDefinitions: coreDefinitions.slice(0, 6),
      keyConcepts: keyConcepts.slice(0, 8),
      keyDiagrams: isPureConcepts ? [] : keyDiagrams.slice(0, 4),
      keyDiagramsAndConcepts: keyDiagramsAndConcepts.slice(0, 6),
      examTraps: isPureConcepts ? [] : examTraps,
      lastMinuteChecklist: isPureConcepts ? [] : Array.from(new Set(lastMinuteChecklist)).slice(0, 5)
    };
  };

  const generateSheet = async () => {
    setIsLoading(true);
    setError(null);
    setAnalysisStage('analyzing');
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;

      let filesToUse = workspace.files || [];
      try {
        const needsHydration = filesToUse.some(f => !f.transcription && !f.contentText);
        if (needsHydration && workspace.id) {
          const { data: dbFiles } = await supabase
            .from('workspace_files')
            .select('*')
            .eq('workspace_id', workspace.id);
          if (dbFiles && dbFiles.length > 0) {
            const dbMap = new Map(dbFiles.map((df: any) => [df.id, df]));
            filesToUse = filesToUse.map(f => {
              const fromDb = dbMap.get(f.id);
              if (fromDb) {
                return {
                  ...f,
                  summary: f.summary || fromDb.summary,
                  transcription: f.transcription || fromDb.transcription || fromDb.content_text,
                  contentText: f.contentText || fromDb.content_text || fromDb.transcription,
                  formulas: (f.formulas && f.formulas.length > 0) ? f.formulas : fromDb.formulas,
                  highlights: (f.highlights && f.highlights.length > 0) ? f.highlights : fromDb.highlights
                };
              }
              return f;
            });
          }
        }
      } catch (hydrateErr) {
        console.warn('Hydration notice for cheat sheet:', hydrateErr);
      }

      setAnalysisStage('synthesizing');

      const compactFiles = filesToUse.slice(0, 10).map((f) => {
        let hydratedB64 = typeof f.fileBase64 === 'string' ? f.fileBase64 : undefined;
        let hydratedMime = f.fileMimeType;
        if (!hydratedB64 && typeof f.url === 'string' && f.url.startsWith('data:')) {
          const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
          if (m) {
            hydratedMime = hydratedMime || m[1];
            hydratedB64 = m[2];
          }
        }
        return {
          id: f.id,
          name: f.name,
          type: f.type,
          summary: f.summary,
          transcription: f.transcription || f.contentText,
          highlights: f.highlights,
          formulas: f.formulas,
          url: typeof f.url === 'string' && !f.url.startsWith('data:') ? f.url : undefined,
          fileBase64: hydratedB64 && hydratedB64.length < 4_000_000 ? hydratedB64 : undefined,
          fileMimeType: hydratedMime
        };
      });

      const compactNotes = (workspace.notes || []).slice(0, 8).map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content
      }));

      const res = await fetch('/api/generate-cheat-sheet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          subject: workspace.subject || 'General',
          files: compactFiles,
          notes: compactNotes,
          flashcards: (workspace.flashcards || []).slice(0, 12),
          quizzes: (workspace.quizzes || []).slice(0, 6)
        })
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        console.error('[CheatSheet Server Error]:', payload?.error || `HTTP ${res.status}`);
        setError('Something went wrong. There is a server error. Please try again.');
        return;
      }

      if (payload?.cheatSheet) {
        setCheatSheet(payload.cheatSheet);
        if (supabase && workspace.id) {
          (async () => {
            try {
              const uId = sessionData?.session?.user?.id;
              if (uId) {
                await supabase.from('cheat_sheets').upsert({
                  workspace_id: toValidUuid(workspace.id),
                  user_id: uId,
                  title: payload.cheatSheet.title || `${workspace.name} Cheat Sheet`,
                  subject: payload.cheatSheet.subject || workspace.subject || 'General',
                  data: payload.cheatSheet,
                  updated_at: new Date().toISOString()
                }, { onConflict: 'workspace_id' });
              }
            } catch (csDbErr) {
              console.warn('[CheatSheet] Notice: Supabase cheat_sheets table sync:', csDbErr);
            }
          })();
        }
        return;
      }
      setCheatSheet(buildClientFallbackSheet());
    } catch (err: any) {
      console.error('[CheatSheet Client Error]:', err);
      setError('Something went wrong. There is a server error. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    setCheatSheet(null);
    setCheckedItems({});
    if (isOpen) {
      generateSheet();
    }
  }, [isOpen, workspace.id]);

  const keyFormulas = cheatSheet?.keyFormulas || [];
  const coreDefinitions = cheatSheet?.coreDefinitions || [];

  let conceptsList: Array<{ title: string; breakdown: string }> = Array.isArray(cheatSheet?.keyConcepts) && cheatSheet.keyConcepts.length > 0
    ? [...cheatSheet.keyConcepts]
    : [];

  let diagramsList: Array<{ title: string; breakdown: string; visualFlow?: string[] }> = Array.isArray(cheatSheet?.keyDiagrams) && cheatSheet.keyDiagrams.length > 0
    ? [...cheatSheet.keyDiagrams]
    : [];

  if (conceptsList.length === 0 && Array.isArray(cheatSheet?.keyDiagramsAndConcepts)) {
    cheatSheet.keyDiagramsAndConcepts.forEach((item) => {
      if (/diagram|flowchart|cycle|process|model|architecture|mechanism|pipeline|hierarchy/i.test(item.title + ' ' + item.breakdown)) {
        const steps = item.breakdown.split(/(?:[.\n➔]|->)\s*/).map(s => s.trim()).filter(s => s.length > 3 && s.length < 60);
        diagramsList.push({
          title: item.title,
          breakdown: item.breakdown,
          visualFlow: steps.length >= 2 ? steps.slice(0, 5) : undefined
        });
      } else {
        conceptsList.push({ title: item.title, breakdown: item.breakdown });
      }
    });
    if (conceptsList.length === 0 && diagramsList.length > 0) {
      conceptsList = [...diagramsList];
      diagramsList = [];
    }
  }

  const hasFormulas = keyFormulas.length > 0;
  const hasDefinitions = coreDefinitions.length > 0;
  const isPureConceptsMode = !hasFormulas && !hasDefinitions;

  // In pure concepts mode: ONLY concepts show on full screen; hide other sections
  const effectiveDiagrams = isPureConceptsMode ? [] : diagramsList;
  const effectiveTraps = isPureConceptsMode ? [] : (cheatSheet?.examTraps || []);
  const effectiveChecklist = isPureConceptsMode ? [] : (cheatSheet?.lastMinuteChecklist || []);
  const effectiveSteps = isPureConceptsMode ? [] : (cheatSheet?.problemSolvingSteps || []);

  const formulaCount = hasFormulas ? keyFormulas.length : 0;
  const defCount = hasDefinitions ? coreDefinitions.length : 0;
  const conceptCount = conceptsList.length;
  const diagramCount = effectiveDiagrams.length;

  const handleDownloadPdf = () => {
    if (!cheatSheet) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 32;
    const maxWidth = pageWidth - margin * 2;
    let y = 36;

    const addWrapped = (text: string, fontSize: number, bold = false, color: [number, number, number] = [30, 41, 59], indent = 0) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize(text, maxWidth - indent);
      for (const line of lines) {
        if (y > 805) {
          doc.addPage();
          y = 36;
        }
        doc.text(line, margin + indent, y);
        y += fontSize * 1.28;
      }
    };

    // Header
    addWrapped(cheatSheet.title || `${workspace.name} — 1-Page Cheat Sheet`, 15, true, [79, 70, 229]);
    if (cheatSheet.subtitle) {
      addWrapped(`${cheatSheet.subject ? `[${cheatSheet.subject}] ` : ''}${cheatSheet.subtitle}`, 9, false, [100, 116, 139]);
    }
    y += 4;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
    y += 12;

    if (isPureConceptsMode) {
      if (conceptsList.length) {
        addWrapped('CORE CONCEPTS & KEY PRINCIPLES', 10, true, [37, 99, 235]);
        y += 2;
        conceptsList.forEach((c) => {
          addWrapped(`• ${c.title}: ${c.breakdown}`, 8.5, false, [30, 41, 59], 6);
        });
      }
    } else {
      if (effectiveSteps.length) {
        addWrapped('PROBLEM-SOLVING METHOD & STEPS', 10, true, [67, 56, 202]);
        y += 2;
        effectiveSteps.forEach((s) => {
          addWrapped(`• ${s.step}: ${s.action}${s.tip ? ` (Tip: ${s.tip})` : ''}`, 8.5, false, [30, 41, 59], 6);
        });
        y += 6;
      }

      if (hasFormulas) {
        addWrapped('KEY FORMULAS & EQUATIONS', 10, true, [14, 116, 144]);
        y += 2;
        keyFormulas.forEach((f) => {
          addWrapped(`• ${f.name}: ${f.formula}${f.note ? ` (${f.note})` : ''}`, 8.5, false, [15, 23, 42], 6);
        });
        y += 6;
      }

      if (hasDefinitions) {
        addWrapped('CORE DEFINITIONS & LAWS', 10, true, [13, 148, 136]);
        y += 2;
        coreDefinitions.forEach((d) => {
          addWrapped(`• ${d.term}: ${d.definition}`, 8.5, false, [30, 41, 59], 6);
        });
        y += 6;
      }

      if (conceptsList.length) {
        addWrapped('CORE CONCEPTS & PRINCIPLES', 10, true, [37, 99, 235]);
        y += 2;
        conceptsList.forEach((c) => {
          addWrapped(`• ${c.title}: ${c.breakdown}`, 8.5, false, [30, 41, 59], 6);
        });
        y += 6;
      }

      if (effectiveDiagrams.length) {
        addWrapped('VISUAL DIAGRAM & MENTAL MODEL (FULL-WIDTH)', 10, true, [79, 70, 229]);
        y += 2;
        effectiveDiagrams.forEach((d) => {
          const flow = d.visualFlow?.length ? ` [Flow: ${d.visualFlow.join(' -> ')}]` : '';
          addWrapped(`• ${d.title}${flow}: ${d.breakdown}`, 8.5, false, [30, 41, 59], 6);
        });
        y += 6;
      }

      if (effectiveTraps.length) {
        addWrapped('COMMON EXAM TRAPS & PRO-TIPS', 10, true, [225, 29, 72]);
        y += 2;
        effectiveTraps.forEach((t) => {
          addWrapped(`• Trap: ${t.trap} -> Fix: ${t.howToAvoid}`, 8.5, false, [30, 41, 59], 6);
        });
        y += 6;
      }

      if (effectiveChecklist.length) {
        addWrapped('LAST-MINUTE REVISION CHECKLIST', 10, true, [217, 119, 6]);
        y += 2;
        effectiveChecklist.forEach((item) => {
          addWrapped(`[ ] ${item}`, 8.5, false, [30, 41, 59], 6);
        });
      }
    }

    const safeName = (workspace.name || 'StudyWeb').replace(/[^a-z0-9-_]+/gi, '_');
    doc.save(`${safeName}_1Page_Cheat_Sheet.pdf`);
  };

  const handleCopyShareable = async () => {
    if (!cheatSheet) return;
    const lines: string[] = [
      `*${cheatSheet.title}*`,
      cheatSheet.subtitle ? `_${cheatSheet.subtitle}_` : '',
      ''
    ];

    if (isPureConceptsMode) {
      if (conceptsList.length) {
        lines.push('*Core Concepts & Key Principles:*');
        conceptsList.forEach((c) => lines.push(`• *${c.title}*: ${c.breakdown}`));
        lines.push('');
      }
    } else {
      if (effectiveSteps.length) {
        lines.push('*Problem-Solving Toolkit:*');
        effectiveSteps.forEach((s) => lines.push(`• *${s.step}*: ${s.action}${s.tip ? ` _(Tip: ${s.tip})_` : ''}`));
        lines.push('');
      }
      if (hasFormulas) {
        lines.push('*Key Formulas:*');
        keyFormulas.forEach((f) => lines.push(`• ${f.name}: \`${f.formula}\`${f.note ? ` — ${f.note}` : ''}`));
        lines.push('');
      }
      if (hasDefinitions) {
        lines.push('*Core Definitions:*');
        coreDefinitions.forEach((d) => lines.push(`• *${d.term}*: ${d.definition}`));
        lines.push('');
      }
      if (conceptsList.length) {
        lines.push('*Core Concepts:*');
        conceptsList.forEach((c) => lines.push(`• *${c.title}*: ${c.breakdown}`));
        lines.push('');
      }
      if (effectiveDiagrams.length) {
        lines.push('*Visual Diagram & Mental Models:*');
        effectiveDiagrams.forEach((d) => {
          const flow = d.visualFlow?.length ? ` [Flow: ${d.visualFlow.join(' ➔ ')}]` : '';
          lines.push(`• *${d.title}*${flow}: ${d.breakdown}`);
        });
        lines.push('');
      }
      if (effectiveTraps.length) {
        lines.push('*Exam Traps & Fixes:*');
        effectiveTraps.forEach((t) => lines.push(`• ${t.trap} → ${t.howToAvoid}`));
        lines.push('');
      }
      if (effectiveChecklist.length) {
        lines.push('*Revision Checklist:*');
        effectiveChecklist.forEach((item) => lines.push(`[ ] ${item}`));
        lines.push('');
      }
    }

    lines.push('Generated with StudyWeb');

    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join('\n').trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 print:p-0">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm print:hidden"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2 }}
            className="relative z-10 w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden print:border-none print:shadow-none print:max-h-none print:w-full print:rounded-none"
          >
            {/* Header Toolbar */}
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/90 dark:bg-slate-950/60 shrink-0 print:hidden">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-indigo-600/30">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-indigo-100/80 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300">
                      1-Page Cheat Sheet
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500 hidden sm:inline">•</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                      {workspace.name}
                    </span>
                  </div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate max-w-[170px] xs:max-w-xs sm:max-w-md mt-0.5">
                    {cheatSheet?.title || `${workspace.name} — Last-Minute Revision Sheet`}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {cheatSheet && !isLoading && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyShareable}
                      className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                      title="Copy formatted sheet for WhatsApp or Discord"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                      <span className="hidden sm:inline">{copied ? 'Copied!' : 'Share Sheet'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-500" />
                      <span className="hidden sm:inline">Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm shadow-indigo-600/30 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden xs:inline">PDF Sheet</span>
                      <span className="xs:hidden">PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={generateSheet}
                      className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      title="Re-analyze workspace & regenerate sheet"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">Regenerate</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Quick Metrics Bar & Tab Switcher */}
            {cheatSheet && !isLoading && (
              <div className="px-4 sm:px-6 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
                <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto pb-0.5 scrollbar-none max-w-full">
                  {isPureConceptsMode ? (
                    <div className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 inline-flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>Core Concepts (Full-Screen View)</span>
                    </div>
                  ) : (
                    [
                      { id: 'all', label: '1-Page Master View', icon: Layers },
                      ...(hasFormulas ? [{ id: 'toolkit', label: 'Formulas & Toolkit', icon: Calculator }] : []),
                      { id: 'concepts', label: 'Concepts & Diagrams', icon: BookOpen },
                      ...(effectiveTraps.length > 0 || effectiveChecklist.length > 0
                        ? [{ id: 'traps', label: 'Exam Traps & Checklist', icon: AlertTriangle }]
                        : [])
                    ].map((tab) => {
                      const Icon = tab.icon;
                      const active = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveTab(tab.id as any)}
                          className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{tab.label}</span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {hasFormulas && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-indigo-500" />
                        <span>{formulaCount} Formulas</span>
                      </span>
                      <span>•</span>
                    </>
                  )}
                  {hasDefinitions && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        <span>{defCount} Definitions</span>
                      </span>
                      <span>•</span>
                    </>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span>{conceptCount} Concepts</span>
                  </span>
                  {diagramCount > 0 && (
                    <>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-indigo-400" />
                        <span>{diagramCount} Diagrams</span>
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-50/50 dark:bg-slate-950/40">
              {isLoading ? (
                <div className="py-20 flex flex-col items-center justify-center text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                    <Loader2 className="w-6 h-6 animate-spin" />
                  </div>
                  <p className="text-base font-extrabold text-slate-900 dark:text-white">
                    {analysisStage === 'analyzing'
                      ? 'Analyzing Workspace Documents via RAG...'
                      : 'Synthesizing 1-Page Cheat Sheet...'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                    {analysisStage === 'analyzing'
                      ? `Reading and analyzing extracted OCR transcripts, formulas, and notes from Supabase for "${workspace.name}"...`
                      : `Extracting high-yield problem-solving steps, formulas, definitions, and exam traps for "${workspace.name}"...`}
                  </p>
                </div>
              ) : error ? (
                <div className="p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-rose-800 dark:text-rose-200">Unable to build Cheat Sheet</p>
                      <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">{error}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={generateSheet}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer shrink-0"
                  >
                    Try Again
                  </button>
                </div>
              ) : cheatSheet ? (
                isPureConceptsMode ? (
                  /* ================= PURE CONCEPTS ONLY (FULL SCREEN) ================= */
                  <div className="space-y-4 max-w-4xl mx-auto w-full">
                    {/* Clean Title Card */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                            {cheatSheet.subject || workspace.subject || 'Core Concepts'}
                          </span>
                          <span className="text-xs text-slate-400">•</span>
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            Verified from {workspace.files?.length || 1} file(s) &amp; {workspace.notes?.length || 0} note(s)
                          </span>
                        </div>
                        <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                          {cheatSheet.title}
                        </h2>
                        {cheatSheet.subtitle && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                            {cheatSheet.subtitle}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Full Screen Concepts Cards */}
                    <div className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                          <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                          <span>Core Concepts &amp; Key Principles (Full-Screen View)</span>
                        </h3>
                        <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-0.5 rounded-lg">
                          {conceptsList.length} Concepts
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        {conceptsList.map((c, idx) => (
                          <div
                            key={idx}
                            className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-700/60 text-xs leading-relaxed space-y-1.5"
                          >
                            <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-2 text-sm">
                              <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span>{c.title}</span>
                            </div>
                            <div className="text-slate-700 dark:text-slate-300 whitespace-pre-line font-medium pl-8 leading-relaxed">
                              {c.breakdown}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* ================= COMPREHENSIVE VIEW (WITH DEFINITIONS/FORMULAS/DIAGRAMS) ================= */
                  <div className="space-y-4 max-w-4xl mx-auto w-full">
                    {/* Clean Title Card */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                            {cheatSheet.subject || workspace.subject || 'Academic Summary'}
                          </span>
                          <span className="text-xs text-slate-400">•</span>
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            Verified from {workspace.files?.length || 1} file(s) &amp; {workspace.notes?.length || 0} note(s)
                          </span>
                        </div>
                        <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                          {cheatSheet.title}
                        </h2>
                        {cheatSheet.subtitle && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                            {cheatSheet.subtitle}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* SECTION: Problem-Solving Steps & Toolkit (if present) */}
                    {(activeTab === 'all' || activeTab === 'toolkit') && effectiveSteps.length > 0 && (
                      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/70 dark:border-indigo-900/40 p-4 sm:p-5 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-2">
                            <Compass className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                            <span>Step-by-Step Problem-Solving Method</span>
                          </h4>
                          <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 px-2 py-0.5 rounded">
                            Exam Algorithm
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {effectiveSteps.map((stepItem, idx) => (
                            <div
                              key={idx}
                              className="p-3 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/30 flex items-start gap-2.5"
                            >
                              <div className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                                {idx + 1}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-xs font-bold text-slate-900 dark:text-white">
                                  {stepItem.step}
                                </p>
                                <p className="text-xs text-slate-650 dark:text-slate-300 leading-snug">
                                  {stepItem.action}
                                </p>
                                {stepItem.tip && (
                                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold mt-1">
                                    💡 Tip: {stepItem.tip}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* FORMULAS & DEFINITIONS (Shown when present) */}
                    {(hasFormulas || hasDefinitions) && (activeTab === 'all' || activeTab === 'toolkit' || activeTab === 'concepts') && (
                      <div className={`grid ${hasFormulas && hasDefinitions ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'} gap-4`}>
                        {/* KEY FORMULAS */}
                        {hasFormulas && (activeTab === 'all' || activeTab === 'toolkit') && (
                          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-black uppercase tracking-wider text-cyan-700 dark:text-cyan-400 flex items-center gap-1.5">
                                <Calculator className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                                <span>Key Formulas &amp; Equations</span>
                              </h4>
                              <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                                {keyFormulas.length} formulas
                              </span>
                            </div>
                            <div className="space-y-2">
                              {keyFormulas.map((f, idx) => (
                                <div
                                  key={idx}
                                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                      {f.name}
                                    </span>
                                  </div>
                                  <code className="block px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono font-bold text-xs text-indigo-600 dark:text-indigo-300 break-words">
                                    {f.formula}
                                  </code>
                                  {f.note && (
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-tight">
                                      {f.note}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* CORE DEFINITIONS */}
                        {hasDefinitions && (activeTab === 'all' || activeTab === 'concepts') && (
                          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                                <span>Core Definitions &amp; Laws</span>
                              </h4>
                              <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                                {coreDefinitions.length} terms
                              </span>
                            </div>
                            <div className="space-y-2">
                              {coreDefinitions.map((d, idx) => (
                                <div
                                  key={idx}
                                  className="p-3 rounded-xl bg-emerald-50/30 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/30 text-xs leading-relaxed"
                                >
                                  <strong className="font-bold text-slate-900 dark:text-white">
                                    {d.term}:{' '}
                                  </strong>
                                  <span className="text-slate-650 dark:text-slate-300">{d.definition}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* CONCEPTS SECTION (Shown first) */}
                    {(activeTab === 'all' || activeTab === 'concepts') && conceptsList.length > 0 && (
                      <div className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-sky-700 dark:text-sky-400 flex items-center gap-1.5">
                            <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                            <span>Core Concepts &amp; Principles</span>
                          </h4>
                          <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                            {conceptsList.length} concepts
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {conceptsList.map((c, idx) => (
                            <div
                              key={idx}
                              className="p-3.5 rounded-xl bg-sky-50/30 dark:bg-sky-950/20 border border-sky-100 dark:border-sky-900/30 text-xs leading-relaxed space-y-1"
                            >
                              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                <span className="w-5 h-5 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 font-extrabold text-[10px] flex items-center justify-center shrink-0">
                                  {idx + 1}
                                </span>
                                <span>{c.title}</span>
                              </div>
                              <div className="text-slate-650 dark:text-slate-300 whitespace-pre-line font-medium pl-7">
                                {c.breakdown}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* AND ONCE CONCEPTS END -> DIAGRAM COMES ON FULL SCREEN */}
                    {(activeTab === 'all' || activeTab === 'concepts') && effectiveDiagrams.length > 0 && (
                      <div className="w-full bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/50 p-4 sm:p-6 shadow-xs space-y-4">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-2">
                            <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                            <span>Visual Diagram &amp; Mental Model (Full-Screen View)</span>
                          </h4>
                          <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-0.5 rounded-md">
                            Process &amp; Architecture Map
                          </span>
                        </div>

                        <div className="space-y-4">
                          {effectiveDiagrams.map((d, dIdx) => (
                            <div
                              key={dIdx}
                              className="p-4 sm:p-5 rounded-2xl bg-indigo-50/40 dark:bg-indigo-950/25 border border-indigo-100/90 dark:border-indigo-900/40 space-y-3"
                            >
                              <div className="flex items-center justify-between">
                                <h5 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                                  <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-black flex items-center justify-center">
                                    D{dIdx + 1}
                                  </span>
                                  <span>{d.title}</span>
                                </h5>
                              </div>

                              {/* Visual Flow Nodes Banner */}
                              {d.visualFlow && d.visualFlow.length >= 2 && (
                                <div className="w-full p-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-100 dark:border-indigo-900/50 overflow-x-auto">
                                  <div className="flex items-center gap-2 min-w-max">
                                    {d.visualFlow.map((step, sIdx) => (
                                      <React.Fragment key={sIdx}>
                                        <div className="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/80 dark:border-indigo-800 text-xs font-bold text-indigo-800 dark:text-indigo-200 shadow-2xs">
                                          <span className="text-[10px] font-black text-indigo-400 mr-1.5">#{sIdx + 1}</span>
                                          {step}
                                        </div>
                                        {sIdx < d.visualFlow!.length - 1 && (
                                          <span className="text-indigo-400 dark:text-indigo-500 font-black text-xs">➔</span>
                                        )}
                                      </React.Fragment>
                                    ))}
                                  </div>
                                </div>
                              )}

                              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                                {d.breakdown}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* COMMON EXAM TRAPS & PRO TIPS */}
                    {(activeTab === 'all' || activeTab === 'traps') && effectiveTraps.length > 0 && (
                      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                            <span>Common Exam Traps &amp; How to Avoid</span>
                          </h4>
                          <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                            {effectiveTraps.length} pitfalls
                          </span>
                        </div>
                        <div className="space-y-2">
                          {effectiveTraps.map((t, idx) => (
                            <div
                              key={idx}
                              className="p-3 rounded-xl bg-rose-50/30 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-900/30 text-xs space-y-1"
                            >
                              <p className="font-bold text-rose-800 dark:text-rose-300 flex items-start gap-1.5">
                                <span>⚠️</span>
                                <span>Trap: {t.trap}</span>
                              </p>
                              <p className="text-slate-650 dark:text-slate-300 pl-5 leading-snug">
                                <strong className="text-emerald-700 dark:text-emerald-400">Fix: </strong>
                                {t.howToAvoid}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* LAST-MINUTE REVISION CHECKLIST */}
                    {(activeTab === 'all' || activeTab === 'traps') && effectiveChecklist.length > 0 && (
                      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                            <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            <span>Last-Minute Revision Checklist</span>
                          </h4>
                          <span className="text-[10px] font-bold text-slate-400">
                            Check off as you revise
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {effectiveChecklist.map((item, idx) => {
                            const isDone = Boolean(checkedItems[idx]);
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => toggleCheck(idx)}
                                className={`p-2.5 rounded-xl border text-left text-xs transition-colors flex items-start gap-2.5 cursor-pointer ${
                                  isDone
                                    ? 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/60 text-slate-400 line-through'
                                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-300'
                                }`}
                              >
                                <div
                                  className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                                    isDone
                                      ? 'bg-amber-500 border-amber-500 text-white'
                                      : 'border-slate-300 dark:border-slate-600'
                                  }`}
                                >
                                  {isDone && <Check className="w-3 h-3 stroke-[3]" />}
                                </div>
                                <span className="leading-snug">{item}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )
              ) : null}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
