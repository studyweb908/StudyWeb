/**
 * AITutorBackgroundService
 * 
 * Global background manager for AI Tutor inquiries.
 * Ensures that when a user asks a question and navigates away (e.g. to Profile,
 * Workspaces, Home, or other views), the query executes uninterrupted in the background,
 * persists the response directly to storage, and notifies the user upon completion.
 */

import { WorkspaceChatCache } from './WorkspaceChatCache';

export interface TutorCitation {
  sourceName: string;
  page?: number;
  sectionTitle?: string;
  url?: string;
  formattedBadge?: string;
  quote: string;
}

export interface TutorToolActivity {
  step: string;
  label: string;
  status: 'active' | 'completed';
  detail?: string;
}

export interface TutorMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  time: string;
  source?: string;
  persona?: string;
  citations?: TutorCitation[];
  toolActivities?: TutorToolActivity[];
  answeringMode?: string;
  attachedFileNames?: string[];
  workspaceNotice?: string;
  activeWorkspaceContext?: string;
  activeContextFiles?: string[];
  followUpQuestions?: string[];
  suggestOutsideResearch?: boolean;
  originalQuery?: string;
  generatedImageUrl?: string;
  generatedImageCaption?: string;
  isFileReadyBadge?: boolean;
  readyFileName?: string;
  readyFileType?: string;
  tutorMode?: 'general' | 'workspace' | 'contextual';
  canonicalThreeMode?: 'general' | 'workspace' | 'contextual';
  contextualSourceType?: 'youtube' | 'scan_notes' | 'document' | null;
  isError?: boolean;
  failedPrompt?: string;
  errorCode?: string | number;
  errorDetails?: string;
}

export interface SendTutorRequestOptions {
  workspaceId: string;
  workspaceName?: string;
  tutorMode?: 'general' | 'workspace' | 'contextual';
  activeContextualSource?: any;
  userId?: string | null;
  prompt: string;
  persona?: string;
  history: { role: string; content: string }[];
  compactAttachedFiles?: any[];
  allWorkspaces?: any[];
  accessToken?: string | null;
  allowOutsideResearch?: boolean;
  enableWebResearch?: boolean;
  userMsg: TutorMessage;
  onStreamDelta?: (partialMsg: TutorMessage) => void;
  onToolActivity?: (activity: TutorToolActivity) => void;
}

interface InFlightRequest {
  workspaceId: string;
  chatHistoryKey: string;
  prompt: string;
  startedAt: number;
  abortController: AbortController;
  promise: Promise<TutorMessage>;
}

export function getChatHistoryKey(userId: string | null | undefined, workspaceId: string): string {
  return `study_chat_history_${userId || 'guest'}_${workspaceId}`;
}

class AITutorBackgroundManager {
  private inFlight = new Map<string, InFlightRequest>();
  private activeToolActivity = new Map<string, TutorToolActivity | null>();
  private resetGeneration = new Map<string, number>();
  private listeners = new Set<() => void>();

  constructor() {
    // Clean up stale in-flight timestamps older than 2 minutes on initialization
    if (typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('studyweb_inflight_tutor');
        if (stored) {
          const parsed = JSON.parse(stored);
          const now = Date.now();
          Object.keys(parsed).forEach(k => {
            if (now - parsed[k].startedAt > 120000) {
              delete parsed[k];
            }
          });
          sessionStorage.setItem('studyweb_inflight_tutor', JSON.stringify(parsed));
        }
      } catch {}
    }
  }

  public getActiveToolActivity(workspaceId: string): TutorToolActivity | null {
    return this.activeToolActivity.get(workspaceId) || null;
  }

  public isWorkspaceThinking(workspaceId: string): boolean {
    if (this.inFlight.has(workspaceId)) return true;
    if (typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('studyweb_inflight_tutor');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed[workspaceId] && Date.now() - parsed[workspaceId].startedAt < 90000) {
            return true;
          }
        }
      } catch {}
    }
    return false;
  }

  public getPendingPrompt(workspaceId: string): string | null {
    const active = this.inFlight.get(workspaceId);
    if (active) return active.prompt;
    if (typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('studyweb_inflight_tutor');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed[workspaceId] && Date.now() - parsed[workspaceId].startedAt < 90000) {
            return parsed[workspaceId].prompt || null;
          }
        }
      } catch {}
    }
    return null;
  }

  private persistInFlightState(workspaceId: string, prompt: string | null) {
    if (typeof window === 'undefined') return;
    try {
      const stored = sessionStorage.getItem('studyweb_inflight_tutor');
      const parsed = stored ? JSON.parse(stored) : {};
      if (prompt) {
        parsed[workspaceId] = { prompt, startedAt: Date.now() };
      } else {
        delete parsed[workspaceId];
      }
      sessionStorage.setItem('studyweb_inflight_tutor', JSON.stringify(parsed));
    } catch {}
  }

  private notifyListeners() {
    this.listeners.forEach(fn => {
      try { fn(); } catch {}
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('studyweb-tutor-status-change'));
    }
  }

  public addListener(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Completely deletes older chat history (in-memory, localStorage, sessionStorage),
   * cancels any in-flight request from the older chat, and initializes the new chat.
   */
  public resetWorkspaceChat(
    workspaceId: string,
    userId?: string | null,
    initialMessages?: TutorMessage[]
  ): void {
    const nextGen = (this.resetGeneration.get(workspaceId) || 0) + 1;
    this.resetGeneration.set(workspaceId, nextGen);

    const existingInFlight = this.inFlight.get(workspaceId);
    if (existingInFlight) {
      try {
        existingInFlight.abortController.abort();
      } catch {}
    }
    this.inFlight.delete(workspaceId);
    this.activeToolActivity.delete(workspaceId);
    this.persistInFlightState(workspaceId, null);

    WorkspaceChatCache.clearMessages(workspaceId, userId, initialMessages as any);
    this.notifyListeners();

    // Notify backend server to clear session memory
    if (typeof fetch !== 'undefined') {
      try {
        fetch('/api/ai-tutor-clear', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspaceId, userId })
        }).catch(() => {});
      } catch {}
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('studyweb-tutor-chat-reset', {
        detail: {
          workspaceId,
          userId,
          messages: initialMessages || []
        }
      }));
    }
  }

  /**
   * Dispatches an AI tutor request in the background with real-time SSE streaming.
   * Immediately saves the user message to localStorage, tracks in-flight state,
   * streams progressive tokens to listeners, and persists the final AI message to storage.
   */
  public async sendTutorMessage(options: SendTutorRequestOptions): Promise<TutorMessage> {
    const {
      workspaceId,
      userId,
      prompt,
      history,
      compactAttachedFiles = [],
      allWorkspaces = [],
      accessToken,
      allowOutsideResearch = false,
      enableWebResearch = true,
      userMsg,
      workspaceName,
      tutorMode,
      activeContextualSource,
      onStreamDelta,
      onToolActivity
    } = options;
    const resolvedTutorMode: 'general' | 'workspace' | 'contextual' =
      tutorMode ||
      (activeContextualSource
        ? 'contextual'
        : workspaceId && workspaceId !== 'general-study' && workspaceId !== 'local-workspace'
        ? 'workspace'
        : 'general');
    const chatKey = getChatHistoryKey(userId, workspaceId);
    const requestGen = this.resetGeneration.get(workspaceId) || 0;
    const abortController = new AbortController();
    const streamingMsgId = `msg-ai-${Date.now()}`;

    // Abort any stale in-flight request for the same workspace before starting the new one
    const prevInFlight = this.inFlight.get(workspaceId);
    if (prevInFlight) {
      try {
        prevInFlight.abortController.abort();
      } catch {}
    }

    // 1. Immediately persist user message to dual-tier cache (in-memory + storage)
    try {
      WorkspaceChatCache.appendMessage(workspaceId, userId, userMsg as any);
    } catch (e) {
      console.warn('[AITutorBackgroundService] Error writing user message to cache:', e);
    }

    // 2. Mark this workspace as in-flight
    this.activeToolActivity.set(workspaceId, {
      step: 'understanding_question',
      label: 'Understanding your question',
      status: 'active'
    });
    this.persistInFlightState(workspaceId, prompt);
    this.notifyListeners();

    // 3. Execution promise
    const executionPromise = (async (): Promise<TutorMessage> => {
      let data: any = null;
      let lastErrorText = '';
      let lastServerErrorMessage = '';
      let lastErrorCode: string | number = '';
      let shouldSkipGetFallback = false;
      const recordedActivities: TutorToolActivity[] = [];

      // Sanitize oversized browser cookies if service available
      try {
        const { FileUploadService } = await import('./FileUploadService');
        FileUploadService.sanitizeBrowserCookies();
      } catch {}

      // Read stored accessToken synchronously from localStorage without making cross-origin browser auth refresh calls
      let freshAccessToken: string | undefined = accessToken || undefined;
      try {
        if (!freshAccessToken && typeof window !== 'undefined') {
          const rawAuth = localStorage.getItem('studyweb-auth');
          if (rawAuth) {
            const parsedAuth = JSON.parse(rawAuth);
            const candidateToken =
              parsedAuth?.access_token ||
              parsedAuth?.currentSession?.access_token ||
              parsedAuth?.session?.access_token;
            if (typeof candidateToken === 'string' && candidateToken.trim()) {
              freshAccessToken = candidateToken.trim();
            }
          }
        }
        // Final client-side check: never send an already-expired JWT
        if (freshAccessToken) {
          const parts = freshAccessToken.split('.');
          if (parts.length === 3) {
            const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
            if (payload && typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 10_000) {
              freshAccessToken = undefined;
            }
          }
        }
      } catch {}

      const proxyEndpoints = ['/api/ai-tutor', '/api/ai-tutor-proxy'];

      // Multi-attempt POST to server-side AI Tutor proxy routes (with real SSE streaming)
      for (let attempt = 0; attempt < proxyEndpoints.length && !data; attempt++) {
        if (abortController.signal.aborted) break;
        if (attempt > 0) {
          await new Promise(resolve => setTimeout(resolve, 400));
        }
        try {
          const endpoint = proxyEndpoints[attempt];
          const reqHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream, application/json'
          };
          if (userId) reqHeaders['x-studyweb-user-id'] = String(userId);
          if (freshAccessToken) reqHeaders['Authorization'] = `Bearer ${freshAccessToken}`;

          const postRes = await fetch(endpoint, {
            method: 'POST',
            credentials: 'same-origin',
            headers: reqHeaders,
            signal: abortController.signal,
            body: JSON.stringify({
              prompt: userMsg.text,
              history,
              modelMode: 'auto',
              workspaceId,
              workspaceName,
              tutorMode: resolvedTutorMode,
              activeContextualSource,
              userId,
              supabaseToken: freshAccessToken,
              attachedFiles: compactAttachedFiles,
              allWorkspaces,
              allowOutsideResearch,
              enableWebResearch,
              citationMode: true,
              stream: true,
              clientSubmittedAt: Date.now()
            })
          });

          const contentType = postRes.headers.get('content-type') || '';
          if (contentType.includes('text/event-stream') && postRes.body) {
            const responseBodyStream: ReadableStream<Uint8Array> = postRes.body;
            const reader = responseBodyStream.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let accumulatedText = '';
            let metaMode: 'general' | 'workspace' | 'contextual' | undefined = resolvedTutorMode;

            const processSseFrameLine = (rawLine: string) => {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) return;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) return;
              try {
                const evt = JSON.parse(jsonStr);
                if (evt.type === 'meta') {
                  if (evt.canonicalThreeMode) metaMode = evt.canonicalThreeMode;
                } else if (evt.type === 'tool_activity') {
                  const act: TutorToolActivity = {
                    step: String(evt.step || 'understanding_question'),
                    label: String(evt.label || 'Understanding your question'),
                    status: evt.status === 'completed' ? 'completed' : 'active',
                    detail: evt.detail ? String(evt.detail) : undefined
                  };
                  recordedActivities.push(act);
                  this.activeToolActivity.set(workspaceId, act);
                  onToolActivity?.(act);
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                      new CustomEvent('studyweb-tutor-tool-activity', {
                        detail: {
                          workspaceId,
                          activity: act
                        }
                      })
                    );
                  }
                } else if (evt.type === 'delta') {
                  accumulatedText = typeof evt.text === 'string' ? evt.text : (accumulatedText + (evt.delta || ''));
                  if ((this.resetGeneration.get(workspaceId) || 0) === requestGen) {
                    const partialMsg: TutorMessage = {
                      id: streamingMsgId,
                      sender: 'ai',
                      text: accumulatedText,
                      source: 'StudyWeb AI Tutor',
                      canonicalThreeMode: metaMode,
                      activeWorkspaceContext: workspaceName && workspaceId !== 'general-study' ? workspaceName : undefined,
                      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    };
                    onStreamDelta?.(partialMsg);
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(
                        new CustomEvent('studyweb-tutor-stream-delta', {
                          detail: {
                            workspaceId,
                            message: partialMsg
                          }
                        })
                      );
                    }
                  }
                } else if (evt.type === 'done') {
                  data = evt;
                } else if (evt.type === 'error') {
                  lastErrorCode = evt.errorCode || `HTTP_${evt.status || 503}`;
                  lastServerErrorMessage = evt.error ? String(evt.error) : '';
                  lastErrorText = evt.error ? `[${lastErrorCode}] ${evt.error}` : `[${lastErrorCode}] Stream error`;
                  shouldSkipGetFallback = true;
                }
              } catch {}
            };

            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                buffer += decoder.decode();
                if (buffer.trim()) {
                  buffer.split('\n').forEach(processSseFrameLine);
                }
                break;
              }
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const rawLine of lines) {
                processSseFrameLine(rawLine);
              }
            }

            if (!data && accumulatedText.trim()) {
              data = {
                reply: accumulatedText.trim(),
                text: accumulatedText.trim(),
                canonicalThreeMode: metaMode
              };
            }
            if (data || shouldSkipGetFallback) break;
          } else if (contentType.includes('application/json')) {
            const parsed = await postRes.json().catch(() => null);
            if (postRes.ok && parsed && (parsed.reply || parsed.text)) {
              data = parsed;
              break;
            } else if (parsed?.error || !postRes.ok) {
              const errCode = parsed?.errorCode || `HTTP_${postRes.status}`;
              lastErrorCode = errCode;
              lastServerErrorMessage = parsed?.error ? String(parsed.error) : '';
              lastErrorText = parsed?.error
                ? `[${errCode}] ${parsed.error}`
                : `[${errCode}] Request failed with status ${postRes.status}`;
              if (postRes.status === 401 || postRes.status === 403 || postRes.status === 503) {
                shouldSkipGetFallback = true;
              }
              if (postRes.status === 401 || parsed?.errorCode === 'AI_AUTH_ERROR') {
                break;
              }
            }
          } else if (contentType.includes('text/html')) {
            // Proxy cookie-check HTML page returned instead of JSON API response
            lastErrorCode = 'PROXY_COOKIE_CHECK';
            lastErrorText = 'Proxy returned HTML cookie check page';
          } else if (!postRes.ok) {
            const errCode = `HTTP_${postRes.status}`;
            lastErrorCode = errCode;
            lastErrorText = `[${errCode}] Server returned status ${postRes.status}`;
          }
        } catch (err: any) {
          if (err?.name === 'AbortError' || abortController.signal.aborted) {
            lastErrorCode = 'REQUEST_CANCELLED';
            lastErrorText = 'Request cancelled';
            shouldSkipGetFallback = true;
            break;
          }
          const errCode = err?.code || 'NETWORK_ERR';
          lastErrorCode = errCode;
          lastErrorText = `[${errCode}] ${err?.message || 'Network connection error'}`;
        }
      }

      // Secondary GET attempt via server-side proxy ONLY for network/route errors
      if (!data && !shouldSkipGetFallback && !abortController.signal.aborted) {
        try {
          const params = new URLSearchParams({
            prompt: userMsg.text.slice(0, 1200),
            workspaceId: workspaceId || 'general-study',
            tutorMode: resolvedTutorMode
          });
          if (userId) params.set('userId', userId);

          const firstVideo = compactAttachedFiles.find(f => f.type === 'video' || (f.url && f.url.startsWith('http')));
          if (firstVideo && firstVideo.url) {
            params.set('fileUrl', firstVideo.url);
            params.set('fileName', firstVideo.url);
          }

          const getRes = await fetch(`/api/ai-tutor-proxy?${params.toString()}`, {
            method: 'GET',
            credentials: 'same-origin',
            signal: abortController.signal,
            headers: {
              'Accept': 'application/json',
              ...(userId ? { 'x-studyweb-user-id': String(userId) } : {})
            }
          });

          const contentType = getRes.headers.get('content-type') || '';
          if (getRes.ok && contentType.includes('application/json')) {
            const parsed = await getRes.json().catch(() => null);
            if (parsed && (parsed.reply || parsed.text)) {
              data = parsed;
            }
          } else if (contentType.includes('application/json')) {
            const errJson = await getRes.json().catch(() => null);
            if (errJson?.error) {
              lastServerErrorMessage = String(errJson.error);
              lastErrorCode = errJson.errorCode || `HTTP_${getRes.status}`;
            }
          }
        } catch {
          // ignore secondary GET error
        }
      }

      // Guarantee 3 contextual follow-up questions for every single AI response
      const rawFollowUps: string[] = Array.isArray(data?.followUpQuestions)
        ? data.followUpQuestions.filter((q: any) => typeof q === 'string' && q.trim().length > 0)
        : [];
      const qText = String(userMsg.text || '').trim();
      const isGreeting = /^(hi+|hello+|hey+|yo|sup|how\s+are\s+you|who\s+are\s+you|what\s+can\s+you\s+do|thanks|thank\s+you|ok|okay|bye)\b[!?.]*$/i.test(qText);
      const isInterview = /\b(interview|interviewer|viva|oral|behavioral|star\s+method|tell\s+me\s+about\s+yourself|hire|candidate)\b/i.test(qText);
      const cleanSubject = qText.replace(/^(what\s+is|explain|tell\s+me\s+about|how\s+does|how\s+do\s+i\s+answer)\s+/i, '').replace(/[?!.]+$/, '').slice(0, 48).trim() || 'this topic';

      if (rawFollowUps.length < 3) {
        const defaultFollowUps = isGreeting
          ? [
              `Analyze everything uploaded in my workspace`,
              `Explain a complex concept step by step`,
              `Create a quick practice quiz on any topic`
            ]
          : isInterview
          ? [
              `Ask me a harder follow-up interview question on "${cleanSubject}"`,
              `How do I deliver this answer in under 60 seconds during an interview?`,
              `What common mistakes do candidates make when answering this question?`
            ]
          : [
              `Give me a practical real-world example of "${cleanSubject}"`,
              `Summarize the core takeaways of "${cleanSubject}"`,
              `Quiz me with 3 practice questions on "${cleanSubject}"`
            ];
        for (const df of defaultFollowUps) {
          if (rawFollowUps.length >= 3) break;
          if (!rawFollowUps.includes(df)) rawFollowUps.push(df);
        }
      }

      const fallbackReply = isGreeting
        ? `Hi there! How can I help you today? Feel free to ask me any question, or upload files, notes, or links for me to analyze.`
        : lastServerErrorMessage || `Unable to get an AI response right now. Please try again.`;

      const isFailureResponse = Boolean((!data || (!data.reply && !data.text)) && !isGreeting);

      // Build AI or honest error message (never treat an API failure as a normal academic response)
      const aiMsg: TutorMessage = data && (data.reply || data.text)
        ? {
            id: streamingMsgId,
            sender: 'ai',
            text: data.reply || data.text,
            citations: data.citations,
            toolActivities: Array.isArray(data.toolActivities) ? data.toolActivities : recordedActivities,
            answeringMode: data.answeringMode,
            source: 'StudyWeb AI Tutor',
            canonicalThreeMode: data.canonicalThreeMode || resolvedTutorMode,
            contextualSourceType: data.contextualSourceType || null,
            workspaceNotice: undefined,
            activeWorkspaceContext: data.activeWorkspaceContext,
            activeContextFiles: Array.isArray(data.activeContextFiles) ? data.activeContextFiles : [],
            followUpQuestions: rawFollowUps.slice(0, 3),
            suggestOutsideResearch: false,
            originalQuery: userMsg.text,
            generatedImageUrl: data.generatedImageUrl,
            generatedImageCaption: data.generatedImageCaption,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        : {
            id: streamingMsgId,
            sender: 'ai',
            text: fallbackReply,
            source: 'StudyWeb AI Tutor',
            canonicalThreeMode: resolvedTutorMode,
            activeWorkspaceContext: undefined,
            followUpQuestions: isFailureResponse ? [] : rawFollowUps.slice(0, 3),
            originalQuery: userMsg.text,
            isError: isFailureResponse,
            failedPrompt: isFailureResponse ? userMsg.text : undefined,
            errorCode: isFailureResponse ? (lastErrorCode || 503) : undefined,
            errorDetails: isFailureResponse ? lastErrorText : undefined,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          };

      // If the user started a New Chat or superseded this request while it was running, discard this older response!
      if ((this.resetGeneration.get(workspaceId) || 0) !== requestGen || abortController.signal.aborted) {
        return aiMsg;
      }

      // 4. Persist AI message to dual-tier cache ONLY if it is a successful response (never save failed AI responses as normal messages)
      if (!aiMsg.isError) {
        try {
          WorkspaceChatCache.appendMessage(workspaceId, userId, aiMsg as any);
        } catch (storageErr) {
          console.error('[AITutorBackgroundService] Failed to persist AI response:', storageErr);
        }
      }

      // 5. Clear in-flight state
      this.inFlight.delete(workspaceId);
      this.activeToolActivity.delete(workspaceId);
      this.persistInFlightState(workspaceId, null);
      this.notifyListeners();

      // 6. Broadcast completion event & play Apple-style glass pop sound
      if (typeof window !== 'undefined') {
        try {
          const { playGlassPopSound } = await import('../utils/soundEffects');
          playGlassPopSound();
        } catch {}

        window.dispatchEvent(new CustomEvent('studyweb-tutor-message-completed', {
          detail: {
            workspaceId,
            message: aiMsg,
            workspaceName
          }
        }));

        // If the user is currently on another tab (e.g. Profile, Home, Workspaces),
        // notify them politely that their AI answer is ready
        const activeNavTab = sessionStorage.getItem('studyweb_active_task');
        if (activeNavTab && activeNavTab !== 'ai-tutor') {
          const wsLabel = workspaceName ? ` in ${workspaceName}` : '';
          const toastMsg = `💡 AI Tutor: Answer ready${wsLabel}!`;
          (window as any).showToast?.(toastMsg, 'info');
        }
      }

      return aiMsg;
    })();

    // Store in-flight request
    this.inFlight.set(workspaceId, {
      workspaceId,
      chatHistoryKey: chatKey,
      prompt,
      startedAt: Date.now(),
      abortController,
      promise: executionPromise
    });

    return executionPromise;
  }
}

export const AITutorBackgroundService = new AITutorBackgroundManager();
