import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { 
  X, 
  Video, 
  Music, 
  Globe, 
  FileText, 
  ExternalLink,
  Sparkles, 
  Brain,
  Loader2, 
  RefreshCw,
  Edit3,
  Check
} from 'lucide-react';
import { WorkspaceFile } from './WorkspaceTypes';
import { getNotebookLMDisplayTitle } from '../../utils/notebookTitle';
import { TranscriptProcessor } from '../../services/TranscriptProcessor';
import {
  cleanMarkdownPreservingStructure,
  cleanSourceAnnouncements,
  stripVideoAndScraperJunk
} from '../../services/studyGenerationEngine';
import {
  OCRService,
  getCachedShortSummary,
  isPlaceholderScanSummary,
  setCachedShortSummary
} from '../../services/OCRService';

interface QuickPreviewModalProps {
  file: WorkspaceFile;
  onClose: () => void;
  onExplore?: () => void;
  onUpdateTags?: (fileId: string, tags: string[]) => void;
  onUpdateSummary?: (fileId: string, summary: string) => void;
  onUpdateFileName?: (fileId: string, newName: string) => void;
}

export default function QuickPreviewModal({ file, onClose, onExplore, onUpdateSummary, onUpdateFileName }: QuickPreviewModalProps) {
  const [currentFileName, setCurrentFileName] = useState<string>(file.name);
  const [isEditingName, setIsEditingName] = useState<boolean>(false);
  const [editNameValue, setEditNameValue] = useState<string>(file.name);

  const handleSaveName = async () => {
    const trimmed = editNameValue.trim();
    if (!trimmed || trimmed === currentFileName) {
      setIsEditingName(false);
      return;
    }
    setCurrentFileName(trimmed);
    setIsEditingName(false);
    onUpdateFileName?.(file.id, trimmed);

    try {
      fetch('/api/workspaces/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: file.id, newName: trimmed })
      }).catch(() => {});
    } catch {}

    window.dispatchEvent(
      new CustomEvent('studyweb-file-renamed', {
        detail: { id: file.id, newName: trimmed }
      })
    );

    window.dispatchEvent(
      new CustomEvent('studyweb-toast', {
        detail: {
          message: `Renamed material to "${trimmed}"`,
          type: 'success'
        }
      })
    );
  };
  const isScannedNote =
    file.type === 'image' ||
    (file.tags || []).some((t) => /scan|ocr|lens/i.test(t)) ||
    /scan/i.test(file.name || '');

  const isVideo = file.type === 'video' || Boolean(file.url && (file.url.includes('youtube.com') || file.url.includes('youtu.be') || file.url.includes('vimeo.com') || file.url.endsWith('.mp4')));

  const cleanPreviewText = (raw?: string, extraBlocked: string[] = []): string => {
    if (!raw) return '';
    const blocked = [file.name, getNotebookLMDisplayTitle(file), ...extraBlocked].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    return cleanMarkdownPreservingStructure(
      cleanSourceAnnouncements(stripVideoAndScraperJunk(raw), blocked)
    ).trim();
  };

  const getInitialVideoTranscript = (): string => {
    if (!isVideo) return '';
    const raw = file.transcription || file.contentText || '';
    const cleaned = cleanPreviewText(raw);
    if (cleaned.length < 60 || isPlaceholderScanSummary(cleaned)) return '';
    return cleaned;
  };

  const getInitialSummary = (): string => {
    const cleanedFileSummary = cleanPreviewText(file.summary);
    if (cleanedFileSummary && !isPlaceholderScanSummary(cleanedFileSummary)) {
      if (!cleanedFileSummary.endsWith('...') && !cleanedFileSummary.endsWith('…')) {
        return cleanedFileSummary;
      }
    }
    const cached = cleanPreviewText(getCachedShortSummary(file.id) || '');
    if (cached && !isPlaceholderScanSummary(cached) && !cached.endsWith('...') && !cached.endsWith('…')) {
      return cached;
    }
    return cleanedFileSummary || '';
  };

  const [autoSummary, setAutoSummary] = useState<string>(getInitialSummary);
  const [isSummarizing, setIsSummarizing] = useState<boolean>(false);
  const [videoTranscript, setVideoTranscript] = useState<string>(getInitialVideoTranscript);
  const [isFetchingTranscript, setIsFetchingTranscript] = useState<boolean>(false);

  const runAutoSummary = async (forceRefresh = false, overrideBodyText?: string) => {
    const rawCached = !forceRefresh ? getCachedShortSummary(file.id) : null;
    const cached = cleanPreviewText(rawCached || '');
    if (cached && !isPlaceholderScanSummary(cached) && !cached.endsWith('...') && !cached.endsWith('…')) {
      setAutoSummary(cached);
      return;
    }

    setIsSummarizing(true);
    try {
      let bodyText = overrideBodyText || videoTranscript || cleanPreviewText(file.transcription || file.contentText || '');
      if (!bodyText && file.summary && !isPlaceholderScanSummary(file.summary)) {
        bodyText = cleanPreviewText(file.summary);
      }
      const generated = await OCRService.generateShortSummaryForScannedNote({
        id: forceRefresh ? undefined : file.id,
        name: isVideo ? 'Video Topic' : getNotebookLMDisplayTitle(file),
        fileBase64: file.fileBase64,
        fileMimeType: file.fileMimeType,
        imageUrl: isVideo ? undefined : file.url,
        extractedText: bodyText
      });
      if (generated) {
        const cleanGen = cleanPreviewText(generated.replace(/\s*\.{3,}$/, ''));
        if (cleanGen) {
          setCachedShortSummary(file.id, cleanGen);
          setAutoSummary(cleanGen);
          onUpdateSummary?.(file.id, cleanGen);
        }
      }
    } finally {
      setIsSummarizing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const initialTr = getInitialVideoTranscript();
    setVideoTranscript(initialTr);

    const cleanedSummary = cleanPreviewText(file.summary);
    const hasUsableSummary =
      Boolean(cleanedSummary && !isPlaceholderScanSummary(cleanedSummary) && !cleanedSummary.endsWith('...') && !cleanedSummary.endsWith('…'));

    if (hasUsableSummary) {
      setAutoSummary(cleanedSummary);
    } else {
      const cached = cleanPreviewText(getCachedShortSummary(file.id) || '');
      if (cached && !isPlaceholderScanSummary(cached) && !cached.endsWith('...') && !cached.endsWith('…')) {
        setAutoSummary(cached);
      }
    }

    if (isVideo && file.url && !initialTr && TranscriptProcessor.isVideoUrl(file.url)) {
      setIsFetchingTranscript(true);
      TranscriptProcessor.fetchTranscriptViaApi(file.url)
        .then((tr) => {
          if (cancelled || !tr) return;
          const rawSpoken = TranscriptProcessor.extractCleanSpokenTranscript(tr) || tr.plainText || tr.description || '';
          const cleanedTr = cleanPreviewText(rawSpoken, [tr.title, tr.author].filter(Boolean));
          if (cleanedTr) {
            setVideoTranscript(cleanedTr);
            if (!hasUsableSummary) {
              runAutoSummary(true, cleanedTr);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setIsFetchingTranscript(false);
        });
    } else if (!hasUsableSummary) {
      const cached = cleanPreviewText(getCachedShortSummary(file.id) || '');
      if (!cached || isPlaceholderScanSummary(cached) || cached.endsWith('...') || cached.endsWith('…')) {
        runAutoSummary(false);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [file.id, file.summary, file.url]);

  const getYouTubeEmbedUrl = (url: string) => {
    try {
      const parsed = new URL(url);
      let id = parsed.searchParams.get('v') || '';
      if (!id && parsed.pathname.startsWith('/embed/')) id = parsed.pathname.replace('/embed/', '');
      if (!id && parsed.pathname.startsWith('/shorts/')) id = parsed.pathname.replace('/shorts/', '');
      if (!id && parsed.hostname.includes('youtu.be')) id = parsed.pathname.replace('/', '');
      return id ? `https://www.youtube-nocookie.com/embed/${id}` : url;
    } catch {
      return url;
    }
  };

  const getFileIcon = () => {
    switch (file.type) {
      case 'video':
        return <Video className="w-6 h-6 text-indigo-500" />;
      case 'audio':
        return <Music className="w-6 h-6 text-pink-500" />;
      case 'url':
        return <Globe className="w-6 h-6 text-teal-500" />;
      default:
        return <FileText className="w-6 h-6 text-blue-500" />;
    }
  };

  const getGradientColor = () => {
    switch (file.type) {
      case 'video':
        return 'from-indigo-500/10 to-indigo-500/5 dark:from-indigo-500/20 dark:to-indigo-500/5';
      case 'audio':
        return 'from-pink-500/10 to-pink-500/5 dark:from-pink-500/20 dark:to-pink-500/5';
      case 'url':
        return 'from-teal-500/10 to-teal-500/5 dark:from-teal-500/20 dark:to-teal-500/5';
      default:
        return 'from-blue-500/10 to-blue-500/5 dark:from-blue-500/20 dark:to-blue-500/5';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-3 sm:p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 20 }}
        transition={{ type: 'spring', damping: 25, stiffness: 250 }}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-2xl sm:rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh] text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`p-4 sm:p-6 border-b border-slate-100 dark:border-slate-800/80 bg-gradient-to-br ${getGradientColor()} relative`}>
          <button 
            onClick={onClose}
            className="absolute top-3 right-3 sm:top-4 sm:right-4 p-2 rounded-full hover:bg-slate-200/50 dark:hover:bg-slate-800/50 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-start gap-3 sm:gap-4">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-white dark:bg-slate-950 shadow-md border border-slate-100 dark:border-slate-800/60 flex items-center justify-center shrink-0">
              {getFileIcon()}
            </div>
            <div className="space-y-1 min-w-0 pr-6 flex-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-500 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 px-2.5 py-0.5 rounded-md">
                {file.type}
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {isEditingName ? (
                  <div className="flex items-center gap-2 w-full max-w-md">
                    <input
                      type="text"
                      value={editNameValue}
                      onChange={(e) => setEditNameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveName();
                        } else if (e.key === 'Escape') {
                          setIsEditingName(false);
                        }
                      }}
                      autoFocus
                      className="px-2.5 py-1 rounded-lg border border-indigo-400 bg-white dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={handleSaveName}
                      className="p-1 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer shrink-0"
                      title="Save name"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingName(false)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className="text-base sm:text-lg font-black text-slate-850 dark:text-slate-100 leading-snug break-words">
                      {currentFileName || getNotebookLMDisplayTitle(file)}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setEditNameValue(currentFileName || file.name);
                        setIsEditingName(true);
                      }}
                      className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-200/50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer shrink-0"
                      title="Rename material"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
                <span>{file.size}</span>
                <span>•</span>
                <span>Uploaded {file.uploadDate || 'recently'}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable Content: Shows ONLY what the user uploaded and a short summary */}
        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto max-h-[calc(92vh-170px)] sm:max-h-[calc(90vh-210px)] scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800">
          
          {/* Prominent Short Summary */}
          <div className="space-y-2 bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-800/40 rounded-2xl p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Short Summary</span>
              </div>
              {!isSummarizing && (
                <button
                  type="button"
                  onClick={() => runAutoSummary(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 cursor-pointer transition-colors"
                  title="Refresh short summary"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh</span>
                </button>
              )}
            </div>
            {isSummarizing ? (
              <div className="flex items-center gap-2 text-xs sm:text-sm text-indigo-700 dark:text-indigo-200 font-medium py-1">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Creating a short summary of your uploaded material...</span>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed font-medium break-words whitespace-pre-line">
                {autoSummary || cleanPreviewText(file.summary) || 'Summary ready for review in workspace.'}
              </p>
            )}
          </div>

          {/* User's Uploaded Video Player Preview */}
          {isVideo && file.url && (
            <div className="w-full bg-slate-950 rounded-2xl overflow-hidden shadow-lg border border-slate-800">
              {file.url.includes('youtube.com') || file.url.includes('youtu.be') ? (
                <iframe 
                  src={getYouTubeEmbedUrl(file.url)} 
                  className="w-full aspect-video" 
                  title={file.name}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <video src={file.url} controls className="w-full max-h-[360px] object-contain" />
              )}
            </div>
          )}

          {/* Extracted Video Transcript Panel */}
          {isVideo && (
            <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  <FileText className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Extracted Video Transcript</span>
                </div>
                {isFetchingTranscript && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Extracting captions...
                  </span>
                )}
              </div>
              {videoTranscript ? (
                <div className="max-h-56 overflow-y-auto text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap font-mono bg-white/70 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800/80 rounded-xl p-3">
                  {videoTranscript}
                </div>
              ) : !isFetchingTranscript ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                  Spoken captions were not provided for this video link.
                </p>
              ) : null}
            </div>
          )}

          {/* User's Uploaded Document/Image Preview */}
          {file.url && !isVideo && (file.type === 'pdf' || file.type === 'image') && (
            <div className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              {file.type === 'image' ? (
                <div className="flex items-center justify-center p-4 min-h-[280px]">
                  <img src={file.url} alt={file.name} className="max-w-full max-h-[380px] object-contain rounded-lg shadow-sm" />
                </div>
              ) : (
                <div className="flex flex-col">
                  <div className="flex items-center justify-between px-4 py-2.5 bg-slate-200/70 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-rose-500" />
                      <span>Document Preview</span>
                    </span>
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline inline-flex items-center gap-1"
                    >
                      <span>Open Direct PDF</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <iframe 
                    src={
                      file.url.startsWith('http') && !file.url.includes('wikipedia.org/api/rest_v1/page/pdf/')
                        ? `https://docs.google.com/viewer?url=${encodeURIComponent(file.url)}&embedded=true`
                        : file.url
                    } 
                    className="w-full h-[380px] bg-white" 
                    title={file.name}
                  />
                </div>
              )}
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-950/40 border-t border-slate-100 dark:border-slate-850 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3">
          <button 
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/40 cursor-pointer transition-colors text-center"
          >
            Close Preview
          </button>
          {onExplore && (
            <button
              onClick={() => {
                onClose();
                onExplore();
              }}
              className="w-full sm:w-auto px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-md cursor-pointer hover:shadow-indigo-500/20 transition-all flex items-center justify-center gap-1.5"
            >
              <Brain className="w-3.5 h-3.5" />
              <span>Open Study Resource</span>
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
