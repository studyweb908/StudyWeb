import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getServerGeminiApiKey, markGeminiApiKeyRejected } from '../../utils/serverEnv.js';

export type TutorWorkloadType =
  | 'classification_or_fast'
  | 'general_tutoring'
  | 'tool_and_research'
  | 'deep_academic_reasoning'
  | 'document_extraction'
  | 'embedding';

export interface ModelRoutingDecision {
  primaryModel: string;
  fallbackModels: string[];
  thinkingLevel: ThinkingLevel;
  supportsGoogleSearch: boolean;
  supportsUrlContext: boolean;
  supportsFunctionCalling: boolean;
  supportsHybridTools: boolean;
  timeoutMs: number;
}

export const CENTRAL_MODEL_CONFIG = {
  fastModel: process.env.GEMINI_FAST_MODEL || 'gemini-3.1-flash-lite',
  fastRouterModel: process.env.GEMINI_FAST_MODEL || 'gemini-3.1-flash-lite',
  primaryTutorModel: process.env.GEMINI_PRIMARY_MODEL || 'gemini-4-hydrogen',
  reasoningModel: process.env.GEMINI_REASONING_MODEL || 'gemini-4-hydrogen',
  embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2'
};

export const TUTOR_MODEL_CONFIG = CENTRAL_MODEL_CONFIG;

// Track per-user usage & cost controls (sliding 1-hour window)
interface UserUsageBucket {
  requestCount: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  toolCallCount: number;
  windowStartMs: number;
}

const userUsageStore = new Map<string, UserUsageBucket>();
const USAGE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_REQUESTS_PER_HOUR_PER_USER = 180;
const MAX_ESTIMATED_TOKENS_PER_HOUR_PER_USER = 750_000;

export function createServerGeminiClient(overrideKey?: string): GoogleGenAI | null {
  const apiKey = overrideKey || getServerGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

export function selectModelForWorkload(
  workload: TutorWorkloadType,
  options?: {
    preferredModel?: string;
    deepResearch?: boolean;
    hasMediaAttachment?: boolean;
  }
): ModelRoutingDecision {
  const { fastModel, primaryTutorModel, reasoningModel } = CENTRAL_MODEL_CONFIG;

  if (workload === 'classification_or_fast') {
    return {
      primaryModel: fastModel,
      fallbackModels: [primaryTutorModel],
      thinkingLevel: ThinkingLevel.MINIMAL,
      supportsGoogleSearch: true,
      supportsUrlContext: true,
      supportsFunctionCalling: true,
      supportsHybridTools: true,
      timeoutMs: 12_000
    };
  }

  if (workload === 'deep_academic_reasoning' || options?.deepResearch) {
    return {
      primaryModel: reasoningModel,
      fallbackModels: [primaryTutorModel, fastModel],
      thinkingLevel: ThinkingLevel.HIGH,
      supportsGoogleSearch: true,
      supportsUrlContext: true,
      supportsFunctionCalling: true,
      supportsHybridTools: true,
      timeoutMs: options?.hasMediaAttachment ? 26_000 : 22_000
    };
  }

  if (workload === 'tool_and_research') {
    return {
      primaryModel: primaryTutorModel,
      fallbackModels: [fastModel],
      thinkingLevel: ThinkingLevel.MEDIUM,
      supportsGoogleSearch: true,
      supportsUrlContext: true,
      supportsFunctionCalling: true,
      supportsHybridTools: true,
      timeoutMs: 20_000
    };
  }

  if (workload === 'document_extraction') {
    return {
      primaryModel: primaryTutorModel,
      fallbackModels: [fastModel],
      thinkingLevel: ThinkingLevel.LOW,
      supportsGoogleSearch: false,
      supportsUrlContext: false,
      supportsFunctionCalling: false,
      supportsHybridTools: false,
      timeoutMs: 25_000
    };
  }

  // Default: general_tutoring
  return {
    primaryModel: primaryTutorModel,
    fallbackModels: [fastModel],
    thinkingLevel: ThinkingLevel.LOW,
    supportsGoogleSearch: true,
    supportsUrlContext: true,
    supportsFunctionCalling: true,
    supportsHybridTools: true,
    timeoutMs: options?.hasMediaAttachment ? 24_000 : 16_000
  };
}

/**
 * Builds valid generation config for the target Gemini 3 / Gemini 4 model,
 * stripping unsupported parameters (like temperature on gemini-4-* or MINIMAL thinking on gemini-4-*).
 */
export function buildSafeModelConfig(
  modelName: string,
  baseConfig: {
    systemInstruction?: string;
    thinkingLevel?: ThinkingLevel;
    tools?: any[];
    includeServerSideToolInvocations?: boolean;
    responseMimeType?: string;
    responseSchema?: any;
  }
): Record<string, any> {
  const isGemini4 = modelName.startsWith('gemini-4-');
  const isFlashLite = modelName === 'gemini-3.1-flash-lite';

  let resolvedThinking: ThinkingLevel = baseConfig.thinkingLevel || ThinkingLevel.LOW;
  if (isGemini4 && resolvedThinking === ThinkingLevel.MINIMAL) {
    resolvedThinking = ThinkingLevel.LOW;
  }
  if (!isGemini4 && !modelName.startsWith('gemini-4') && resolvedThinking === ThinkingLevel.XHIGH) {
    resolvedThinking = ThinkingLevel.HIGH;
  }

  const config: Record<string, any> = {};
  if (baseConfig.systemInstruction) {
    config.systemInstruction = baseConfig.systemInstruction;
  }

  if (isGemini4 || isFlashLite || modelName.startsWith('gemini-3')) {
    config.thinkingConfig = {
      thinkingLevel: resolvedThinking
    };
  }

  if (Array.isArray(baseConfig.tools) && baseConfig.tools.length > 0) {
    config.tools = baseConfig.tools;
    const hasBuiltInTool = baseConfig.tools.some((t) => Boolean(t?.googleSearch || t?.urlContext));
    const hasFunctionDecls = baseConfig.tools.some(
      (t) => Array.isArray(t?.functionDeclarations) && t.functionDeclarations.length > 0
    );
    if ((hasBuiltInTool && hasFunctionDecls) || baseConfig.includeServerSideToolInvocations) {
      config.toolConfig = {
        includeServerSideToolInvocations: true
      };
    }
  }

  if (baseConfig.responseMimeType) {
    config.responseMimeType = baseConfig.responseMimeType;
  }
  if (baseConfig.responseSchema) {
    config.responseSchema = baseConfig.responseSchema;
  }

  return config;
}

export function checkAndRecordUserUsage(
  userId: string | null | undefined,
  estimatedInputChars: number,
  estimatedOutputChars = 0,
  toolCalls = 0
): { allowed: boolean; reason?: string; usage: UserUsageBucket } {
  const key = String(userId || 'anonymous').trim() || 'anonymous';
  const now = Date.now();
  let bucket = userUsageStore.get(key);

  if (!bucket || now - bucket.windowStartMs >= USAGE_WINDOW_MS) {
    bucket = {
      requestCount: 0,
      estimatedInputTokens: 0,
      estimatedOutputTokens: 0,
      toolCallCount: 0,
      windowStartMs: now
    };
  }

  const inTokens = Math.ceil(Math.max(0, estimatedInputChars) / 4);
  const outTokens = Math.ceil(Math.max(0, estimatedOutputChars) / 4);

  if (bucket.requestCount >= MAX_REQUESTS_PER_HOUR_PER_USER) {
    return {
      allowed: false,
      reason: 'Hourly AI Tutor request limit reached. Please wait a few minutes before sending new questions.',
      usage: bucket
    };
  }

  if (bucket.estimatedInputTokens + bucket.estimatedOutputTokens + inTokens > MAX_ESTIMATED_TOKENS_PER_HOUR_PER_USER) {
    return {
      allowed: false,
      reason: 'Hourly token quota reached for your study session. Please wait a few minutes and try again.',
      usage: bucket
    };
  }

  bucket.requestCount += 1;
  bucket.estimatedInputTokens += inTokens;
  bucket.estimatedOutputTokens += outTokens;
  bucket.toolCallCount += toolCalls;
  userUsageStore.set(key, bucket);

  return { allowed: true, usage: bucket };
}

export function handleGeminiKeyRejectionIfNeeded(err: any): void {
  const status = err?.status || err?.statusCode || err?.error?.code;
  const msg = String(err?.message || err?.error?.message || '').toLowerCase();
  if (
    status === 401 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('api_key_expired')
  ) {
    markGeminiApiKeyRejected(getServerGeminiApiKey());
  }
}
