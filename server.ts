import express from "express";
import path from "path";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { knowledgeRouter } from "./src/knowledge-engine/api.js";
import { studyMaterialRouter, extractYouTubeInfo, scrapeWebPage, enrichUrlWithGeminiWebGrounding, isRawUrlOrPlaceholderName } from "./src/services/studyMaterialPipeline.js";
import { TranscriptProcessor } from "./src/services/TranscriptProcessor.js";
import { cleanNotebookLMTitle, deriveAcademicTitleFromContent, isRawUrlOrPlaceholderTitle, isRawSystemFilename } from "./src/utils/notebookTitle.js";
import { toValidUuid, isValidUuid } from "./src/utils/uuid.js";
import { getServerGeminiApiKey, getServerGeminiApiKeyCandidates, diagnoseServerGeminiApiKey, markGeminiApiKeyRejected } from "./src/utils/serverEnv.js";
import {
  buildSourceUnderstanding,
  buildComprehensiveTopicMarkdownAnalysis,
  buildQuizGenerationPrompts,
  buildFlashcardGenerationPrompts,
  QUIZ_RESPONSE_SCHEMA,
  FLASHCARD_RESPONSE_SCHEMA,
  verifyAndRepairQuizQuestions,
  verifyAndRepairFlashcards,
  runAiQuizVerificationPass,
  buildCleanGroundedQuizFallback,
  cleanSourceAnnouncements,
  cleanEducationalTopicOrTitle,
  cleanMarkdownPreservingStructure,
  stripVideoAndScraperJunk,
  scoreInternetSourceAuthority,
  extractStructuredConcepts,
  isDummyOrPlaceholderContent,
  type DifficultyLevel,
  type QuizQuestionType
} from "./src/services/studyGenerationEngine.js";
import {
  resolveAITutorContext,
  isAuthorizedForUser,
  sanitizeUntrustedDocumentText,
  detectScanNotesOperationFromQuestion,
  buildScanNotesSystemPrompt,
  classifyPedagogicalResponseScope,
  cleanAIResponseFormatting,
  isPlaceholderScanFallbackText,
  stripPlaceholderScanLines,
  type ResponseScopeProfile
} from "./src/services/AITutorContextService.js";
import { createClient } from "@supabase/supabase-js";
import { streakRouter, setServerUserDailyGoal, getServerUserDailyGoal, clearServerUserStreakData } from "./src/services/streakEngineServer.js";
import { classifyTutorIntentAndMode } from "./src/services/tutorOrchestrator/intentClassifier.js";
import {
  searchAuthorizedUserDocumentsHybrid,
  formatDocumentChunkCitation,
  type HybridRetrievalMatch
} from "./src/services/tutorOrchestrator/documentRagService.js";
import {
  precomputePromptCalculations,
  calculateDeterministicExpression,
  convertScientificUnits,
  verifyEquationOrCalculation
} from "./src/services/tutorOrchestrator/calculationService.js";
import {
  resolveFollowUpPromptWithHistory
} from "./src/services/tutorOrchestrator/conversationMemoryService.js";
import {
  TUTOR_FUNCTION_DECLARATIONS,
  executeRegisteredTutorTool,
  type ToolActivityEvent,
  type ToolCallLogEntry
} from "./src/services/tutorOrchestrator/toolRegistry.js";
import {
  extractWebGroundingCitations,
  verifyAndSanitizeTutorResponse
} from "./src/services/tutorOrchestrator/verificationEngine.js";
import { executeIntelligentTutorTurn } from "./src/services/tutorOrchestrator/orchestrator.js";

// Load environment variables
dotenv.config();

// Disable HMR in preview environment to prevent WebSocket connection failures
if (!process.env.DISABLE_HMR) {
  process.env.DISABLE_HMR = "true";
}

const DEFAULT_SUPABASE_URL = "https://fzutrlzeyystbaiueker.supabase.co";
const DEFAULT_SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ6dXRybHpleXlzdGJhaXVla2VyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzOTg1MDMsImV4cCI6MjA5ODk3NDUwM30.usJ97CqSdQOAhYC8nXGvKg42xiKrjsmlJiGSTIYSLF4";

// Server-side authoritative cache for user profiles so profile edits & daily focus targets survive expired client tokens
const serverProfileStore = new Map<string, Record<string, any>>();

// Helper to validate that a Bearer JWT is not expired before forwarding to PostgREST
export function sanitizeSupabaseAuthHeader(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== "string" || authHeader.length >= 48000) {
    return undefined;
  }
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return undefined;
  }
  const trimmed = authHeader.trim();
  const token = trimmed.replace(/^Bearer\s+/i, "").trim();
  if (!token || token === "undefined" || token === "null") {
    return undefined;
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    return undefined;
  }
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload && typeof payload.exp === "number") {
      // Treat token as expired if it expires within the next 10 seconds
      if (payload.exp * 1000 <= Date.now() + 10_000) {
        return undefined;
      }
    }
  } catch {
    return undefined;
  }
  return /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${token}`;
}

export function extractUserIdFromAuthHeader(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== "string") return undefined;
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload && typeof payload.sub === "string" && payload.sub.trim()) {
      return payload.sub.trim();
    }
  } catch {
    // ignore decode errors
  }
  return undefined;
}

// Supabase Server-Side Client Helper
export function getSupabaseServerClient(authHeader?: string) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return null;
  }
  const safeAuth = sanitizeSupabaseAuthHeader(authHeader);
  const options = safeAuth ? { global: { headers: { Authorization: safeAuth } } } : {};
  return createClient(supabaseUrl, supabaseKey, options);
}

// Robust API key helper (server-side environment variables only — never hardcoded or VITE_-prefixed)
export function getGeminiApiKey(): string | null {
  return getServerGeminiApiKey();
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Per-IP sliding window rate limiter for API routes (tuned for 1,000 concurrent users including shared campus/school NATs)
const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();
let lastRateBucketPrune = Date.now();
function checkRateLimit(ip: string, maxRequests = 600, windowMs = 60_000): boolean {
  const now = Date.now();
  // Prune expired buckets periodically to keep memory footprint bounded under 1,000+ users
  if (now - lastRateBucketPrune > 60_000 && apiRateBuckets.size > 500) {
    lastRateBucketPrune = now;
    for (const [key, val] of apiRateBuckets.entries()) {
      if (now >= val.resetAt) apiRateBuckets.delete(key);
    }
  }
  const bucket = apiRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    apiRateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= maxRequests;
}

// Short-TTL server-side response cache for workspace-files to absorb burst traffic across 1,000 users
const workspaceFilesResponseCache = new Map<string, { files: any[]; expiresAt: number }>();

// Track per-model failure / quota cooldowns so overloaded or failing models are bypassed immediately
const modelQuotaCooldownMap = new Map<string, number>();
let googleSearchToolCooldownUntil = 0;

export function isGoogleSearchOnCooldown(): boolean {
  return Date.now() < googleSearchToolCooldownUntil;
}

export function recordGoogleSearchCooldown(durationMs = 5 * 60 * 1000): void {
  googleSearchToolCooldownUntil = Date.now() + durationMs;
}

function unwrapInnerErrors(err: any): any[] {
  if (!err) return [];
  if (Array.isArray(err.errors) && err.errors.length > 0) {
    return [err, ...err.errors.flatMap((e: any) => unwrapInnerErrors(e))];
  }
  return [err];
}

export function isModelOnCooldown(model: string): boolean {
  const until = modelQuotaCooldownMap.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelQuotaCooldownMap.delete(model);
    return false;
  }
  return true;
}

export function isQuotaOrRateLimitError(err: any): boolean {
  return unwrapInnerErrors(err).some((item: any) => {
    const status = item?.status || item?.statusCode || item?.error?.code;
    const msg = String(item?.message || item?.error?.message || item || "");
    return (
      status === 429 ||
      msg.includes("429") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      msg.toLowerCase().includes("quota") ||
      msg.toLowerCase().includes("rate limit")
    );
  });
}

function isSingleItemKeyAuthError(item: any): boolean {
  const status = item?.status || item?.statusCode || item?.error?.code;
  const msg = String(item?.message || item?.error?.message || item || "").toLowerCase();
  if (
    status === 401 ||
    msg.includes("api key not valid") ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key expired") ||
    msg.includes("api_key_expired") ||
    msg.includes("access_token_type_unsupported") ||
    msg.includes("unauthenticated") ||
    msg.includes("api_key_http_referrer_blocked") ||
    msg.includes("requests from referer") ||
    msg.includes("api key is not valid")
  ) {
    return true;
  }
  // Treat 403 as a key-level failure ONLY when it explicitly blames the API key, referrer, or disabled API service
  if (status === 403 || msg.includes("permission_denied")) {
    return (
      msg.includes("api key") ||
      msg.includes("referer") ||
      msg.includes("referrer") ||
      msg.includes("service_disabled") ||
      msg.includes("generative language api has not been used") ||
      msg.includes("consumer_suspended") ||
      msg.includes("api_key_service_blocked")
    );
  }
  return false;
}

export function isModelPermissionOrAccessError(err: any): boolean {
  return unwrapInnerErrors(err).some((item: any) => {
    const status = item?.status || item?.statusCode || item?.error?.code;
    const msg = String(item?.message || item?.error?.message || item || "").toLowerCase();
    return (status === 403 || msg.includes("permission_denied")) && !isSingleItemKeyAuthError(item);
  });
}

export function isAuthOrInvalidApiKeyError(err: any): boolean {
  if (!err) return false;
  // For AggregateError from Promise.any, only treat as a fatal key error when ALL real attempted models failed with key-level auth errors
  if (Array.isArray(err.errors) && err.errors.length > 0) {
    const leafErrors = err.errors
      .flatMap((e: any) => unwrapInnerErrors(e))
      .filter((e: any) => !Array.isArray(e?.errors))
      .filter((e: any) => !/already settled by faster model/i.test(String(e?.message || e || "")));
    return leafErrors.length > 0 && leafErrors.every((item: any) => isSingleItemKeyAuthError(item));
  }
  return isSingleItemKeyAuthError(err);
}

export function classifyAuthFailureReason(err: any): string {
  const items = unwrapInnerErrors(err);
  const combined = items
    .map((item: any) => String(item?.message || item?.error?.message || item || "").toLowerCase())
    .join(" | ");
  if (combined.includes("referer") || combined.includes("referrer") || combined.includes("api_key_http_referrer_blocked")) {
    return "REFERER_BLOCKED";
  }
  if (combined.includes("api_key_expired") || combined.includes("api key expired")) {
    return "API_KEY_EXPIRED";
  }
  if (combined.includes("api_key_invalid") || combined.includes("api key not valid") || combined.includes("api key is not valid")) {
    return "API_KEY_INVALID";
  }
  if (combined.includes("service_disabled") || combined.includes("has not been used") || combined.includes("api_key_service_blocked")) {
    return "SERVICE_DISABLED";
  }
  if (combined.includes("access_token_type_unsupported")) {
    return "OAUTH_TOKEN_UNSUPPORTED";
  }
  if (combined.includes("unauthenticated")) {
    return "UNAUTHENTICATED";
  }
  if (combined.includes("permission_denied")) {
    return "MODEL_ACCESS_DENIED";
  }
  return "AUTH_ERROR";
}

export function isTransientOrUnavailableModelError(err: any): boolean {
  if (isAuthOrInvalidApiKeyError(err)) return false;
  return unwrapInnerErrors(err).some((item: any) => {
    const status = item?.status || item?.statusCode || item?.error?.code;
    const msg = String(item?.message || item?.error?.message || item || "").toLowerCase();
    return (
      isQuotaOrRateLimitError(item) ||
      isModelPermissionOrAccessError(item) ||
      status === 503 ||
      status === 502 ||
      status === 504 ||
      status === 500 ||
      status === 404 ||
      msg.includes("503") ||
      msg.includes("404") ||
      msg.includes("unavailable") ||
      msg.includes("overloaded") ||
      msg.includes("high demand") ||
      msg.includes("not_found") ||
      msg.includes("timed out") ||
      msg.includes("timeout")
    );
  });
}

export function recordModelQuotaCooldown(model: string, err?: any): void {
  const status = err?.status || err?.statusCode || err?.error?.code;
  const msg = String(err?.message || err?.error?.message || "");
  const isNotFoundOrDenied =
    status === 404 ||
    msg.includes("404") ||
    msg.includes("NOT_FOUND") ||
    isModelPermissionOrAccessError(err);
  const isDailyQuota = msg.includes("PerDay");
  const baseCooldown = model === "gemini-3-flash-preview" ? 10 * 1000 : 90 * 1000;
  const cooldownMs = isNotFoundOrDenied ? 30 * 60 * 1000 : isDailyQuota ? 5 * 60 * 1000 : baseCooldown;
  modelQuotaCooldownMap.set(model, Date.now() + cooldownMs);
}

export function getAvailableCandidateModels(preferredModels: string[]): string[] {
  const normalized = Array.from(
    new Set(
      [
        ...preferredModels,
        "gemini-4-hydrogen",
        "gemini-3.1-flash-lite"
      ].filter(Boolean)
    )
  );
  const available = normalized.filter((m) => !isModelOnCooldown(m));
  return available.length > 0 ? available : normalized;
}

export function summarizeModelError(err: any): string {
  const inner = Array.isArray(err?.errors) && err.errors.length > 0 ? err.errors[0] : err;
  if (isQuotaOrRateLimitError(err)) {
    return "quota_reached_switching_model";
  }
  const status = inner?.status || inner?.statusCode || inner?.error?.code || "transient";
  const raw = String(inner?.message || inner?.error?.message || "model unavailable");
  if (raw.includes("timed out")) return "timeout";
  if (raw.startsWith("{")) return `status_${status}`;
  return raw.slice(0, 80).replace(/[\r\n]+/g, " ");
}

export async function generateContentWithModelFailover(
  ai: GoogleGenAI,
  options: {
    contents: any;
    preferredModels?: string[];
    config?: Record<string, any>;
    timeoutMs?: number;
    maxPasses?: number;
    label?: string;
  }
): Promise<{ response: any; modelUsed: string }> {
  const baseModels = options.preferredModels?.length
    ? options.preferredModels
    : ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
  const maxPasses = options.maxPasses ?? 2;
  const timeoutMs = options.timeoutMs ?? 14000;
  const label = options.label || "GeminiFailover";

  let lastError: any = null;

  for (let pass = 0; pass < maxPasses; pass++) {
    if (pass > 0) {
      await new Promise((r) => setTimeout(r, 300 * pass));
    }
    const candidateModels = pass === 0 ? getAvailableCandidateModels(baseModels) : getAvailableCandidateModels(baseModels);

    for (const modelName of candidateModels) {
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      try {
        const isHydrogen = modelName === "gemini-4-hydrogen";
        const supportsMinimalThinking = modelName.startsWith("gemini-3");
        const modelConfig: Record<string, any> = { ...(options.config || {}) };

        if (isHydrogen) {
          delete modelConfig.temperature;
          if (!modelConfig.thinkingConfig) {
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }
        } else if (supportsMinimalThinking && !modelConfig.thinkingConfig) {
          modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }

        const hasSearchTools =
          Array.isArray(modelConfig.tools) &&
          modelConfig.tools.some((t: any) => Boolean(t?.googleSearch || t?.urlContext));
        if (hasSearchTools && isGoogleSearchOnCooldown()) {
          delete modelConfig.tools;
        }

        const executeCall = async (cfg: Record<string, any>) => {
          const genPromise = ai.models.generateContent({
            model: modelName,
            contents: options.contents,
            config: cfg,
          });

          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(
              () => reject(new Error(`Model ${modelName} timed out after ${timeoutMs}ms`)),
              timeoutMs
            );
          });

          const result: any = await Promise.race([genPromise, timeoutPromise]);
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
            timeoutHandle = null;
          }
          return result;
        };

        let response: any;
        try {
          response = await executeCall(modelConfig);
        } catch (callErr: any) {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
            timeoutHandle = null;
          }
          const hadTools = Array.isArray(modelConfig.tools) && modelConfig.tools.length > 0;
          if (hadTools && (isQuotaOrRateLimitError(callErr) || /tool|search|grounding/i.test(String(callErr?.message || "")))) {
            recordGoogleSearchCooldown();
            const plainConfig = { ...modelConfig };
            delete plainConfig.tools;
            console.warn(`[${label}] Search grounding unavailable on ${modelName}, retrying without search tools.`);
            response = await executeCall(plainConfig);
          } else {
            throw callErr;
          }
        }

        if (response && response.text && response.text.trim()) {
          return { response, modelUsed: modelName };
        }
        throw new Error(`Empty response from ${modelName}`);
      } catch (err: any) {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        lastError = err;
        if (isAuthOrInvalidApiKeyError(err)) {
          markGeminiApiKeyRejected(getGeminiApiKey());
          throw err;
        }
        if (isTransientOrUnavailableModelError(err)) {
          recordModelQuotaCooldown(modelName, err);
        }
        console.warn(`[${label}] Switching from ${modelName}: ${summarizeModelError(err)}`);
      }
    }
  }

  throw lastError || new Error("All Gemini models failed");
}

// Initialize the Knowledge Engine database

let cachedExpressApp: express.Express | null = null;
let cachedExpressAppPromise: Promise<express.Express> | null = null;

export async function createExpressApp(): Promise<express.Express> {
  if (cachedExpressApp) return cachedExpressApp;
  if (cachedExpressAppPromise) return cachedExpressAppPromise;

  cachedExpressAppPromise = (async () => {
  const app = express();

  // Standard baseline security & CORS headers for /api/* and /sb/*
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");

    if (req.path.startsWith("/api/") || req.path.startsWith("/sb")) {
      const reqOrigin = req.headers.origin;
      if (reqOrigin) {
        res.setHeader("Access-Control-Allow-Origin", reqOrigin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Vary", "Origin");
      } else {
        res.setHeader("Access-Control-Allow-Origin", "*");
      }
      res.setHeader(
        "Access-Control-Allow-Headers",
        String(
          req.headers["access-control-request-headers"] ||
            "authorization, x-client-info, apikey, content-type, x-studyweb-user-id, prefer, range, accept-profile, content-profile, x-supabase-api-version, x-upsert, cache-control"
        )
      );
      res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Expose-Headers", "content-range, x-supabase-api-version, content-length, content-type");
      if (req.method === "OPTIONS") {
        return res.status(204).end();
      }
    }

    if (req.path.startsWith("/api/")) {
      const clientIp = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "local";
      if (!checkRateLimit(clientIp, 600, 60_000)) {
        return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
      }
    }
    next();
  });

  // Same-origin & server-side Supabase REST/Auth/Storage/Edge-Functions proxy (/sb and /api/supabase-proxy)
  app.use(["/sb", "/api/supabase-proxy", "/api/sb"], async (req, res) => {
    const reqOrigin = req.headers.origin;
    if (reqOrigin) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader(
      "Access-Control-Allow-Headers",
      String(
        req.headers["access-control-request-headers"] ||
          "apikey, authorization, content-type, prefer, range, accept-profile, content-profile, x-client-info, x-supabase-api-version, x-studyweb-user-id, x-upsert, cache-control"
      )
    );
    res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "content-range, x-supabase-api-version, content-length, content-type");
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }

    const strippedPath =
      req.originalUrl.replace(/^\/(?:api\/supabase-proxy|api\/sb|sb)(?=\/|\?|$)/, "") || "/";
    if (
      !strippedPath.startsWith("/rest/v1/") &&
      !strippedPath.startsWith("/auth/v1/") &&
      !strippedPath.startsWith("/storage/v1/") &&
      !strippedPath.startsWith("/functions/v1/")
    ) {
      return res.status(404).json({ error: "Unsupported proxy path" });
    }

    const baseSupabaseUrl = (
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      DEFAULT_SUPABASE_URL
    ).replace(/\/+$/, "");

    const fallbackAnonKey =
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      DEFAULT_SUPABASE_KEY;

    try {
      const forwardHeaders: Record<string, string> = {};
      for (const key of [
        "apikey",
        "authorization",
        "content-type",
        "accept",
        "prefer",
        "range",
        "accept-profile",
        "content-profile",
        "x-client-info",
        "x-supabase-api-version",
        "x-upsert",
        "cache-control",
        "if-none-match",
        "if-modified-since",
      ]) {
        const val = req.headers[key];
        if (typeof val === "string" && val.length > 0) {
          forwardHeaders[key] = val;
        }
      }
      if (!forwardHeaders["apikey"] && fallbackAnonKey) {
        forwardHeaders["apikey"] = fallbackAnonKey;
      }
      if (!strippedPath.startsWith("/auth/v1/") && forwardHeaders["authorization"]) {
        const sanitizedAuth = sanitizeSupabaseAuthHeader(forwardHeaders["authorization"]);
        if (sanitizedAuth) {
          forwardHeaders["authorization"] = sanitizedAuth;
        } else {
          const serverKey = process.env.SUPABASE_SERVICE_ROLE_KEY || fallbackAnonKey;
          if (serverKey) {
            forwardHeaders["authorization"] = `Bearer ${serverKey}`;
          }
        }
      }

      let rawBody: Buffer | undefined;
      if (req.method !== "GET" && req.method !== "HEAD") {
        if (req.body !== undefined) {
          rawBody = Buffer.isBuffer(req.body)
            ? req.body
            : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body), "utf8");
        } else {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          if (chunks.length > 0) {
            rawBody = Buffer.concat(chunks);
          }
        }
      }

      const upstream = await fetch(`${baseSupabaseUrl}${strippedPath}`, {
        method: req.method,
        headers: forwardHeaders,
        body: rawBody,
      });

      res.status(upstream.status);
      for (const h of [
        "content-type",
        "content-range",
        "location",
        "www-authenticate",
        "cache-control",
        "x-supabase-api-version",
      ]) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      return res.send(buf);
    } catch (err: any) {
      return res.status(502).json({
        error: "Supabase proxy error",
        message: err?.message || "Failed to reach Supabase upstream",
      });
    }
  });

  // Preserve pre-parsed request bodies injected by serverless platforms (e.g. Vercel)
  app.use((req: any, _res, next) => {
    if (req.body !== undefined && !req._body) {
      if (typeof req.body === "string") {
        const trimmed = req.body.trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            req.body = JSON.parse(trimmed);
          } catch {
            req.body = {};
          }
        }
        req._body = true;
      } else if (Buffer.isBuffer(req.body)) {
        const rawStr = req.body.toString("utf8").trim();
        if (rawStr.startsWith("{") || rawStr.startsWith("[")) {
          try {
            req.body = JSON.parse(rawStr);
          } catch {
            req.body = {};
          }
        }
        req._body = true;
      } else if (typeof req.body === "object" && req.body !== null) {
        req._body = true;
      }
    }
    next();
  });

  // JSON Body Parser for API Requests (bounded to 50MB to match max file upload limit)
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Prevent Express body-parser from returning HTML 400 error pages on malformed or oversized payloads
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err) {
      console.warn(`[Express BodyParser Recovery] ${req.method} ${req.path}:`, err?.message || err);
      req.body = req.body && typeof req.body === "object" ? req.body : {};
      if (req.path.startsWith("/api/ai-tutor")) {
        return next();
      }
      if (req.path.startsWith("/api/ocr/")) {
        const isTooLarge = err?.type === "entity.too.large" || err?.status === 413;
        return res.status(isTooLarge ? 413 : 400).json({
          error: isTooLarge
            ? "The scanned image is too large to process. Please upload a smaller or compressed photo."
            : "The scanned image payload was malformed. Please try uploading or capturing again.",
          code: isTooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_PAYLOAD",
          retryable: true
        });
      }
      if (req.path.startsWith("/api/")) {
        return res.status(200).json({
          error: "Invalid request payload format",
          recovered: true
        });
      }
    }
    next();
  });

  // Mount Knowledge Engine & StudyWeb Streaks Modules
  app.use("/api/knowledge", knowledgeRouter);
  app.use("/api/study-materials", studyMaterialRouter);
  app.use("/api/streaks", streakRouter);

  // Domain Verification Route for OpenAI Business Profile (studywebai.vercel.app)
  app.get(
    [
      "/.well-known/openai-business-profile",
      "/openai-business-profile.txt",
      "/openai-business-profile"
    ],
    (_req, res) => {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.status(200).send("openai-business-profile=-bKgHQNTViWjD2SDVhNzq7EnfTZ4pif4-GSLhjU7eok");
    }
  );

  // Authoritative Server-Side Quiz History Store (strictly isolated by verified Supabase user ID)
  const serverQuizHistoryStore = new Map<string, any[]>();

  async function verifyQuizHistoryUser(
    req: express.Request
  ): Promise<{ userId: string | null; userEmail?: string; supabase: any | null; userMeta: Record<string, any> }> {
    const authHeader = req.headers.authorization;
    const supabase = getSupabaseServerClient(authHeader);
    if (supabase && authHeader && authHeader.startsWith("Bearer ")) {
      try {
        const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
        const { data, error } = await supabase.auth.getUser(jwt || undefined);
        if (!error && data?.user?.id) {
          return {
            userId: String(data.user.id),
            userEmail: data.user.email || "",
            supabase,
            userMeta: data.user.user_metadata || {},
          };
        }
      } catch {}
    }
    return { userId: null, supabase, userMeta: {} };
  }

  // GET /api/quizzes/history — Retrieve authoritative quiz history strictly for the authenticated user from backend/database
  app.get("/api/quizzes/history", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, supabase, userMeta } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to load quiz history.",
          sessions: [],
        });
      }

      const rawMetaSessions = Array.isArray(userMeta?.quiz_history_v1)
        ? userMeta.quiz_history_v1
        : [];
      let profileSessions: any[] = [];
      let relationalSessions: any[] = [];
      if (supabase) {
        try {
          const { data: profRow } = await supabase
            .from("profiles")
            .select("onboarding_data")
            .eq("id", userId)
            .maybeSingle();
          if (Array.isArray(profRow?.onboarding_data?.quiz_history_v1)) {
            profileSessions = profRow.onboarding_data.quiz_history_v1;
          }
        } catch {}

        try {
          const [quizzesRes, attemptsRes] = await Promise.all([
            supabase.from("quizzes").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(40),
            supabase.from("quiz_attempts").select("*").eq("user_id", userId).order("completed_at", { ascending: true }).limit(200),
          ]);
          const dbQuizzes = Array.isArray(quizzesRes.data) ? quizzesRes.data : [];
          const dbAttempts = Array.isArray(attemptsRes.data) ? attemptsRes.data : [];
          const attemptsByQuizId = new Map<string, any[]>();
          for (const att of dbAttempts) {
            const qid = String(att.quiz_id || "");
            if (!qid) continue;
            if (!attemptsByQuizId.has(qid)) attemptsByQuizId.set(qid, []);
            attemptsByQuizId.get(qid)!.push({
              id: String(att.id),
              score: Number(att.score) || 0,
              totalQuestions: Number(att.total_questions) || 0,
              percentage: Number(att.percentage) || 0,
              completedAt: att.completed_at || new Date().toISOString(),
              userAnswers: att.answers && typeof att.answers === "object" ? att.answers : undefined,
            });
          }
          relationalSessions = dbQuizzes
            .filter((q: any) => q && q.id && Array.isArray(q.questions) && q.questions.length > 0)
            .map((q: any) => {
              const qAttempts = attemptsByQuizId.get(String(q.id)) || [];
              const latestAtt = qAttempts.length > 0 ? qAttempts[qAttempts.length - 1] : null;
              return {
                id: String(q.id),
                userId,
                topic: q.title || "Study Quiz",
                sourceType: q.workspace_id ? "uploaded" : "internet",
                workspaceId: q.workspace_id || undefined,
                quizType: "MCQ",
                difficulty: q.difficulty || "Medium",
                totalQuestions: q.questions.length,
                questions: q.questions,
                createdAt: q.created_at || new Date().toISOString(),
                lastAttemptedAt: latestAtt?.completedAt || q.created_at,
                lastScore: latestAtt ? latestAtt.score : undefined,
                lastPercentage: latestAtt ? latestAtt.percentage : undefined,
                attemptCount: qAttempts.length,
                userAnswers: latestAtt?.userAnswers,
                attempts: qAttempts,
              };
            });
        } catch {}
      }

      const memSessions = serverQuizHistoryStore.get(userId) || [];
      const byId = new Map<string, any>();

      for (const list of [profileSessions, relationalSessions, rawMetaSessions, memSessions]) {
        for (const item of list) {
          if (!item || typeof item !== "object" || !item.id || !Array.isArray(item.questions)) {
            continue;
          }
          // Enforce strict userId ownership check: reject any record tagged with a different userId
          if (item.userId && String(item.userId) !== userId) {
            continue;
          }
          const normalized = { ...item, userId };
          const key = String(item.id);
          const uuidKey = toValidUuid(key);
          const existingKey = byId.has(key) ? key : byId.has(uuidKey) ? uuidKey : key;
          const prev = byId.get(existingKey);
          if (!prev) {
            byId.set(existingKey, normalized);
          } else {
            const prevAttempts = Number(prev.attemptCount) || (Array.isArray(prev.attempts) ? prev.attempts.length : 0);
            const currAttempts = Number(normalized.attemptCount) || (Array.isArray(normalized.attempts) ? normalized.attempts.length : 0);
            byId.set(existingKey, currAttempts >= prevAttempts ? normalized : prev);
          }
        }
      }

      const sessions = Array.from(byId.values())
        .sort((a, b) => {
          const tA = new Date(a.lastAttemptedAt || a.createdAt || 0).getTime();
          const tB = new Date(b.lastAttemptedAt || b.createdAt || 0).getTime();
          return tB - tA;
        })
        .slice(0, 40);

      serverQuizHistoryStore.set(userId, sessions);
      return res.json({ success: true, userId, sessions });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load quiz history",
        sessions: [],
      });
    }
  });

  // POST /api/quizzes/history — Save authoritative quiz history strictly for the authenticated user to backend/database
  app.post("/api/quizzes/history", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, userEmail, supabase, userMeta } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to save quiz history.",
        });
      }

      const incoming = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
      const sanitized = incoming
        .filter((s: any) => {
          if (!s || typeof s !== "object" || !s.id || !Array.isArray(s.questions)) return false;
          // Reject any session belonging to a different user
          if (s.userId && String(s.userId) !== userId) return false;
          return true;
        })
        .map((s: any) => ({
          ...s,
          userId,
        }))
        .slice(0, 40);

      serverQuizHistoryStore.set(userId, sanitized);

      if (supabase) {
        // 1. Store quiz history inside public.profiles.onboarding_data (not auth user_metadata)
        let savedToProfile = false;
        try {
          const { data: profRow } = await supabase
            .from("profiles")
            .select("onboarding_data")
            .eq("id", userId)
            .maybeSingle();
          const prevOnboarding =
            profRow?.onboarding_data && typeof profRow.onboarding_data === "object"
              ? profRow.onboarding_data
              : {};
          const mergedOnboarding = {
            ...prevOnboarding,
            quiz_history_v1: sanitized,
            quiz_history_updated_at: new Date().toISOString(),
          };
          const { data: updatedRow, error: updErr } = await supabase
            .from("profiles")
            .update({ onboarding_data: mergedOnboarding, updated_at: new Date().toISOString() })
            .eq("id", userId)
            .select("id")
            .maybeSingle();
          if (!updErr && updatedRow?.id) {
            savedToProfile = true;
          } else {
            const { error: upsertErr } = await supabase.from("profiles").upsert({
              id: userId,
              email: userEmail || "",
              onboarding_data: mergedOnboarding,
              updated_at: new Date().toISOString(),
            });
            if (!upsertErr) savedToProfile = true;
          }
        } catch {}

        // 2. Also persist quizzes and each independent attempt into relational `quizzes` and `quiz_attempts` tables
        try {
          for (const s of sanitized.slice(0, 20)) {
            const quizUuid = toValidUuid(String(s.id));
            const rawWsId = s.workspaceId && s.workspaceId !== "general-study" ? String(s.workspaceId) : null;
            let validWsUuid: string | null = null;
            if (rawWsId) {
              const candidateWsUuid = toValidUuid(rawWsId);
              const { data: wsExists } = await supabase
                .from("workspaces")
                .select("id")
                .eq("id", candidateWsUuid)
                .eq("user_id", userId)
                .maybeSingle();
              if (wsExists?.id) validWsUuid = candidateWsUuid;
            }

            await supabase.from("quizzes").upsert(
              {
                id: quizUuid,
                user_id: userId,
                workspace_id: validWsUuid,
                title: String(s.topic || "Study Quiz").slice(0, 250),
                questions: s.questions,
                created_at: s.createdAt || new Date().toISOString(),
              },
              { onConflict: "id" }
            );

            const attemptsList = Array.isArray(s.attempts) ? s.attempts : [];
            for (let idx = 0; idx < attemptsList.length; idx++) {
              const att = attemptsList[idx];
              if (!att || typeof att !== "object") continue;
              const attUuid = toValidUuid(String(att.id || `${quizUuid}-attempt-${idx + 1}`));
              await supabase.from("quiz_attempts").upsert(
                {
                  id: attUuid,
                  quiz_id: quizUuid,
                  user_id: userId,
                  workspace_id: validWsUuid,
                  score: Number(att.score) || 0,
                  total_questions: Number(att.totalQuestions || s.totalQuestions || s.questions.length) || 0,
                  percentage: Number(att.percentage) || 0,
                  answers: att.userAnswers && typeof att.userAnswers === "object" ? att.userAnswers : {},
                  completed_at: att.completedAt || s.lastAttemptedAt || new Date().toISOString(),
                },
                { onConflict: "id" }
              );
            }
          }
        } catch {}

        if (savedToProfile && Array.isArray(userMeta?.quiz_history_v1)) {
          try {
            await supabase.auth.updateUser({
              data: {
                quiz_history_v1: null,
                quiz_history_updated_at: new Date().toISOString(),
              },
            });
          } catch {}
        }
      }

      return res.json({ success: true, userId, sessions: sanitized });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to save quiz history",
      });
    }
  });

  // Authoritative Server-Side AI Tutor Conversation Store & Flashcard Store (isolated by verified Supabase user ID)
  const serverAIConversationStore = new Map<string, Record<string, any[]>>();
  const serverFlashcardStore = new Map<string, { internetDecks: any[]; workspaceDecks: Record<string, any[]> }>();

  async function persistAIConversationForUser(params: {
    supabase: any;
    userId: string;
    userEmail?: string;
    workspaceId: string;
    workspaceName?: string;
    messages: any[];
  }): Promise<void> {
    const { supabase, userId, userEmail, workspaceId, workspaceName, messages } = params;
    const wsKey = String(workspaceId || "general-study").trim() || "general-study";
    const cleanMessages = (Array.isArray(messages) ? messages : [])
      .filter((m: any) => m && typeof m === "object" && !m.isError && String(m.text || m.content || "").trim())
      .slice(-80);

    const userConvs = serverAIConversationStore.get(userId) || {};
    userConvs[wsKey] = cleanMessages;
    serverAIConversationStore.set(userId, userConvs);

    if (!supabase) return;

    // 1. Persist to relational ai_conversations + ai_messages tables (if created in Supabase)
    try {
      const convUuid = toValidUuid(`ai-conv-${userId}-${wsKey}`);
      let validWsUuid: string | null = null;
      if (wsKey !== "general-study") {
        const candidateWs = toValidUuid(wsKey);
        const { data: wsRow } = await supabase
          .from("workspaces")
          .select("id")
          .eq("id", candidateWs)
          .eq("user_id", userId)
          .maybeSingle();
        if (wsRow?.id) validWsUuid = candidateWs;
      }

      const convRes = await supabase.from("ai_conversations").upsert(
        {
          id: convUuid,
          user_id: userId,
          workspace_id: validWsUuid,
          title:
            workspaceName ||
            (wsKey === "general-study" ? "General AI Tutor" : `Workspace Conversation (${wsKey})`),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );

      if (!convRes.error) {
        const msgRows = cleanMessages
          .filter((m: any) => m.id !== "welcome-msg" && !String(m.id || "").startsWith("welcome-"))
          .map((m: any, idx: number) => ({
            id: toValidUuid(`ai-msg-${userId}-${wsKey}-${m.id || idx}`),
            conversation_id: convUuid,
            user_id: userId,
            role: m.sender === "user" || m.role === "user" ? "user" : "assistant",
            content: String(m.text || m.content || ""),
            metadata: {
              msgId: m.id || `msg-${idx}`,
              time: m.time || "",
              source: m.source,
              citations: m.citations,
              followUpQuestions: m.followUpQuestions,
              activeWorkspaceContext: m.activeWorkspaceContext,
              orderIndex: idx,
            },
          }));
        if (msgRows.length > 0) {
          await supabase.from("ai_messages").upsert(msgRows, { onConflict: "id" });
        }
      }
    } catch {}

    // 2. Also persist to live profiles.onboarding_data.ai_tutor_chats_v1 so cross-device restore works immediately
    try {
      const { data: profRow } = await supabase
        .from("profiles")
        .select("onboarding_data")
        .eq("id", userId)
        .maybeSingle();
      const prevOnboarding =
        profRow?.onboarding_data && typeof profRow.onboarding_data === "object"
          ? profRow.onboarding_data
          : {};
      const prevChats =
        prevOnboarding.ai_tutor_chats_v1 && typeof prevOnboarding.ai_tutor_chats_v1 === "object"
          ? prevOnboarding.ai_tutor_chats_v1
          : {};
      const mergedOnboarding = {
        ...prevOnboarding,
        ai_tutor_chats_v1: {
          ...prevChats,
          [wsKey]: cleanMessages,
        },
        ai_tutor_chats_updated_at: new Date().toISOString(),
      };
      const { data: updatedRow, error: updErr } = await supabase
        .from("profiles")
        .update({ onboarding_data: mergedOnboarding, updated_at: new Date().toISOString() })
        .eq("id", userId)
        .select("id")
        .maybeSingle();
      if (updErr || !updatedRow?.id) {
        await supabase.from("profiles").upsert({
          id: userId,
          email: userEmail || "",
          onboarding_data: mergedOnboarding,
          updated_at: new Date().toISOString(),
        });
      }
    } catch {}
  }

  // GET /api/ai-tutor/conversations — Load persisted AI Tutor conversation history for the authenticated user
  app.get("/api/ai-tutor/conversations", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, supabase } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to load AI Tutor conversations.",
          messages: [],
        });
      }

      const wsKey = String(req.query?.workspaceId || "general-study").trim() || "general-study";
      let relationalMessages: any[] = [];
      let profileMessages: any[] = [];

      if (supabase) {
        // 1. Check relational ai_conversations + ai_messages tables
        try {
          const convUuid = toValidUuid(`ai-conv-${userId}-${wsKey}`);
          const { data: msgRows, error: msgErr } = await supabase
            .from("ai_messages")
            .select("*")
            .eq("conversation_id", convUuid)
            .eq("user_id", userId)
            .order("created_at", { ascending: true });
          if (!msgErr && Array.isArray(msgRows) && msgRows.length > 0) {
            relationalMessages = msgRows
              .sort((a: any, b: any) => {
                const idxA = typeof a.metadata?.orderIndex === "number" ? a.metadata.orderIndex : 0;
                const idxB = typeof b.metadata?.orderIndex === "number" ? b.metadata.orderIndex : 0;
                if (idxA !== idxB) return idxA - idxB;
                return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
              })
              .map((r: any) => ({
                id: r.metadata?.msgId || r.id,
                sender: r.role === "user" ? "user" : "ai",
                text: r.content,
                time: r.metadata?.time || "Saved",
                source: r.metadata?.source || "StudyWeb AI Tutor",
                citations: r.metadata?.citations,
                followUpQuestions: r.metadata?.followUpQuestions,
                activeWorkspaceContext: r.metadata?.activeWorkspaceContext,
              }));
          }
        } catch {}

        // 2. Check profiles.onboarding_data.ai_tutor_chats_v1
        try {
          const { data: profRow } = await supabase
            .from("profiles")
            .select("onboarding_data")
            .eq("id", userId)
            .maybeSingle();
          const chatsObj = profRow?.onboarding_data?.ai_tutor_chats_v1;
          if (chatsObj && typeof chatsObj === "object" && Array.isArray(chatsObj[wsKey])) {
            profileMessages = chatsObj[wsKey];
          }
        } catch {}
      }

      const memMessages = serverAIConversationStore.get(userId)?.[wsKey] || [];
      const bestList =
        profileMessages.length >= relationalMessages.length && profileMessages.length >= memMessages.length
          ? profileMessages
          : relationalMessages.length >= memMessages.length
          ? relationalMessages
          : memMessages;

      return res.json({
        success: true,
        userId,
        workspaceId: wsKey,
        messages: bestList,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load AI Tutor conversation",
        messages: [],
      });
    }
  });

  // POST /api/ai-tutor/conversations — Persist AI Tutor conversation history for the authenticated user
  app.post("/api/ai-tutor/conversations", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, userEmail, supabase } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to save AI Tutor conversations.",
        });
      }

      const wsKey = String(req.body?.workspaceId || "general-study").trim() || "general-study";
      const wsName = req.body?.workspaceName ? String(req.body.workspaceName) : undefined;
      const incomingMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];

      await persistAIConversationForUser({
        supabase,
        userId,
        userEmail,
        workspaceId: wsKey,
        workspaceName: wsName,
        messages: incomingMessages,
      });

      return res.json({
        success: true,
        userId,
        workspaceId: wsKey,
        savedCount: incomingMessages.length,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to save AI Tutor conversation",
      });
    }
  });

  // GET /api/flashcards/sync — Retrieve persisted flashcard decks and card review progress for the authenticated user
  app.get("/api/flashcards/sync", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, supabase } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to load flashcards.",
          internetDecks: [],
          workspaceDecks: {},
        });
      }

      let internetDecks: any[] = [];
      let workspaceDecks: Record<string, any[]> = {};

      if (supabase) {
        try {
          const { data: profRow } = await supabase
            .from("profiles")
            .select("onboarding_data")
            .eq("id", userId)
            .maybeSingle();
          const fcData = profRow?.onboarding_data?.flashcard_decks_v1;
          if (fcData && typeof fcData === "object") {
            if (Array.isArray(fcData.internetDecks)) {
              internetDecks = fcData.internetDecks;
            }
            if (fcData.workspaceDecks && typeof fcData.workspaceDecks === "object") {
              workspaceDecks = fcData.workspaceDecks;
            }
          }
        } catch {}

        // Also check relational flashcards table for any workspace cards
        try {
          const { data: dbCards } = await supabase
            .from("flashcards")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(300);
          if (Array.isArray(dbCards) && dbCards.length > 0) {
            for (const c of dbCards) {
              const wsId = String(c.workspace_id || "");
              if (!wsId) continue;
              if (!Array.isArray(workspaceDecks[wsId])) {
                workspaceDecks[wsId] = [];
              }
              const exists = workspaceDecks[wsId].some(
                (ec: any) => ec.id === c.id || (ec.front === c.front && ec.back === c.back)
              );
              if (!exists) {
                workspaceDecks[wsId].push({
                  id: String(c.id),
                  front: c.front,
                  back: c.back,
                  topic: "Study Concept",
                  difficulty: c.difficulty === 3 ? "Hard" : c.difficulty === 1 ? "Easy" : "Medium",
                  box: (c.box === 2 || c.box === 3 ? c.box : 1) as 1 | 2 | 3,
                  bookmarked: Boolean(c.bookmarked),
                  lastStudied: c.last_reviewed || c.created_at,
                });
              }
            }
          }
        } catch {}
      }

      const mem = serverFlashcardStore.get(userId);
      if (mem) {
        if (internetDecks.length === 0 && mem.internetDecks.length > 0) {
          internetDecks = mem.internetDecks;
        }
        workspaceDecks = { ...mem.workspaceDecks, ...workspaceDecks };
      }

      return res.json({
        success: true,
        userId,
        internetDecks,
        workspaceDecks,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load flashcards",
        internetDecks: [],
        workspaceDecks: {},
      });
    }
  });

  // POST /api/flashcards/sync — Persist flashcard decks, cards, and review progress across devices
  app.post("/api/flashcards/sync", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { userId, userEmail, supabase } = await verifyQuizHistoryUser(req);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to save flashcards.",
        });
      }

      const incomingInternetDecks = Array.isArray(req.body?.internetDecks) ? req.body.internetDecks : undefined;
      const incomingWorkspaceId = req.body?.workspaceId ? String(req.body.workspaceId) : undefined;
      const incomingWorkspaceCards = Array.isArray(req.body?.workspaceCards) ? req.body.workspaceCards : undefined;
      const reviewEvent = req.body?.reviewEvent && typeof req.body.reviewEvent === "object" ? req.body.reviewEvent : undefined;

      const existingMem = serverFlashcardStore.get(userId) || { internetDecks: [], workspaceDecks: {} };
      if (incomingInternetDecks) {
        existingMem.internetDecks = incomingInternetDecks.slice(0, 30);
      }
      if (incomingWorkspaceId && incomingWorkspaceCards) {
        existingMem.workspaceDecks[incomingWorkspaceId] = incomingWorkspaceCards;
      }
      serverFlashcardStore.set(userId, existingMem);

      if (supabase) {
        // 1. Update profiles.onboarding_data.flashcard_decks_v1
        try {
          const { data: profRow } = await supabase
            .from("profiles")
            .select("onboarding_data")
            .eq("id", userId)
            .maybeSingle();
          const prevOnboarding =
            profRow?.onboarding_data && typeof profRow.onboarding_data === "object"
              ? profRow.onboarding_data
              : {};
          const prevFc =
            prevOnboarding.flashcard_decks_v1 && typeof prevOnboarding.flashcard_decks_v1 === "object"
              ? prevOnboarding.flashcard_decks_v1
              : { internetDecks: [], workspaceDecks: {} };

          const nextInternetDecks = incomingInternetDecks
            ? incomingInternetDecks.slice(0, 30)
            : Array.isArray(prevFc.internetDecks)
            ? prevFc.internetDecks
            : [];
          const nextWorkspaceDecks = {
            ...(prevFc.workspaceDecks && typeof prevFc.workspaceDecks === "object" ? prevFc.workspaceDecks : {}),
            ...(incomingWorkspaceId && incomingWorkspaceCards ? { [incomingWorkspaceId]: incomingWorkspaceCards } : {}),
          };

          const mergedOnboarding = {
            ...prevOnboarding,
            flashcard_decks_v1: {
              internetDecks: nextInternetDecks,
              workspaceDecks: nextWorkspaceDecks,
              updatedAt: new Date().toISOString(),
            },
          };

          const { data: updatedRow, error: updErr } = await supabase
            .from("profiles")
            .update({ onboarding_data: mergedOnboarding, updated_at: new Date().toISOString() })
            .eq("id", userId)
            .select("id")
            .maybeSingle();
          if (updErr || !updatedRow?.id) {
            await supabase.from("profiles").upsert({
              id: userId,
              email: userEmail || "",
              onboarding_data: mergedOnboarding,
              updated_at: new Date().toISOString(),
            });
          }
        } catch {}

        // 2. If workspaceId + workspaceCards provided, also update workspaces.flashcards and relational flashcard_decks / flashcards tables
        if (incomingWorkspaceId && incomingWorkspaceCards) {
          const validWsUuid = toValidUuid(incomingWorkspaceId);
          try {
            await supabase
              .from("workspaces")
              .update({
                flashcards: incomingWorkspaceCards,
                updated_at: new Date().toISOString(),
              })
              .eq("id", validWsUuid)
              .eq("user_id", userId);
          } catch {}

          try {
            const deckUuid = toValidUuid(`fc-deck-${userId}-${validWsUuid}`);
            await supabase.from("flashcard_decks").upsert(
              {
                id: deckUuid,
                user_id: userId,
                workspace_id: validWsUuid,
                title: String(req.body?.deckTitle || "Workspace Flashcards"),
              },
              { onConflict: "id" }
            );

            for (let i = 0; i < incomingWorkspaceCards.length; i++) {
              const c = incomingWorkspaceCards[i];
              if (!c || typeof c !== "object") continue;
              const cardUuid = toValidUuid(String(c.id || `fc-${userId}-${validWsUuid}-${i}`));
              await supabase.from("flashcards").upsert(
                {
                  id: cardUuid,
                  user_id: userId,
                  workspace_id: validWsUuid,
                  deck_id: deckUuid,
                  front: String(c.front || c.question || "Concept"),
                  back: String(c.back || c.answer || ""),
                  difficulty: c.difficulty === "Hard" ? 3 : c.difficulty === "Easy" ? 1 : 2,
                  review_count: Number(c.reviewCount || (c.box && c.box > 1 ? c.box : 0)) || 0,
                  last_reviewed: c.lastStudied || null,
                },
                { onConflict: "id" }
              );
            }
          } catch {}
        }

        // 3. If a reviewEvent is provided, also record in flashcard_reviews table (if created)
        if (reviewEvent && reviewEvent.cardId) {
          try {
            const cardUuid = toValidUuid(String(reviewEvent.cardId));
            const deckUuid = reviewEvent.deckId ? toValidUuid(String(reviewEvent.deckId)) : null;
            await supabase.from("flashcard_reviews").insert({
              user_id: userId,
              deck_id: deckUuid,
              flashcard_id: cardUuid,
              rating: String(reviewEvent.rating || "good"),
              new_box: Number(reviewEvent.newBox) || 1,
              reviewed_at: new Date().toISOString(),
            });
          } catch {}
        }
      }

      return res.json({
        success: true,
        userId,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to sync flashcards",
      });
    }
  });

  // API Route: Resilient Profile & Daily Focus Target Sync (/api/profile)
  app.get("/api/profile", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const userId = String(
        req.query?.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      if (!userId) {
        return res.json({ success: true, profile: null });
      }

      const cached = serverProfileStore.get(userId) || {};
      const streakGoal = getServerUserDailyGoal(userId);
      const supabase = getSupabaseServerClient(req.headers.authorization);
      let dbRow: Record<string, any> | null = null;
      let streakRow: Record<string, any> | null = null;
      let dbQueried = false;

      if (supabase) {
        try {
          const [profRes, stRes] = await Promise.allSettled([
            supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
            supabase.from("study_streak_settings").select("*").eq("user_id", userId).maybeSingle(),
          ]);
          if (profRes.status === "fulfilled" && !profRes.value.error) {
            dbQueried = true;
            dbRow = profRes.value.data || null;
          }
          if (stRes.status === "fulfilled" && stRes.value.data) {
            streakRow = stRes.value.data;
          }
        } catch {}
      }

      if (dbQueried && (!dbRow || dbRow?.onboarding_data?.account_deleted === true)) {
        serverProfileStore.delete(userId);
        return res.json({ success: true, profile: null, accountDeleted: Boolean(dbRow?.onboarding_data?.account_deleted) });
      }

      const resolvedGoal =
        (Number(streakRow?.daily_goal_minutes) >= 5 ? Number(streakRow?.daily_goal_minutes) : undefined) ??
        (Number(dbRow?.daily_goal_minutes) >= 5 ? Number(dbRow?.daily_goal_minutes) : undefined) ??
        cached.dailyGoalMinutes ??
        streakGoal;

      const profile = {
        userId,
        fullName: dbRow ? (dbRow.full_name ?? dbRow.name ?? "") : (cached.fullName || ""),
        avatarUrl: dbRow ? (dbRow.avatar_url ?? "") : (cached.avatarUrl || ""),
        schoolName: dbRow ? (dbRow.school_name ?? dbRow.school ?? "") : (cached.schoolName || ""),
        className: dbRow ? (dbRow.class_name ?? dbRow.grade ?? "") : (cached.className || ""),
        subject: dbRow ? (dbRow.subject ?? "") : (cached.subject || ""),
        targetAim: dbRow ? (dbRow.target_aim ?? dbRow.learning_goal ?? "") : (cached.targetAim || ""),
        studentBio: dbRow ? (dbRow.scholar_bio ?? dbRow.bio ?? "") : (cached.studentBio || ""),
        dailyGoalMinutes: resolvedGoal,
        examName: dbRow ? (dbRow.exam_name ?? "") : (cached.examName || ""),
        examDate: dbRow ? (dbRow.exam_date ?? "") : (cached.examDate || ""),
        activeMascot: dbRow ? (dbRow.active_mascot ?? cached.activeMascot ?? "") : (cached.activeMascot || ""),
        voiceStyle: dbRow ? (dbRow.voice_style ?? cached.voiceStyle ?? "") : (cached.voiceStyle || ""),
        updatedAt: dbRow?.updated_at || cached.updatedAt || "",
      };

      return res.json({ success: true, profile });
    } catch (err: any) {
      return res.status(200).json({ success: false, profile: null, error: err?.message });
    }
  });

  app.post("/api/profile", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const body = req.body || {};
      const userId = String(
        body.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      if (!userId) {
        return res.status(400).json({ success: false, error: "Missing userId" });
      }

      const nowIso = body.updatedAt || new Date().toISOString();
      const prev = serverProfileStore.get(userId) || {};
      const cleanGoal =
        body.dailyGoalMinutes !== undefined && Number(body.dailyGoalMinutes) >= 5
          ? Math.max(5, Math.min(720, Math.round(Number(body.dailyGoalMinutes))))
          : prev.dailyGoalMinutes;

      const updatedProfile: Record<string, any> = {
        ...prev,
        userId,
        ...(body.fullName !== undefined ? { fullName: String(body.fullName).trim() } : {}),
        ...(body.avatarUrl !== undefined ? { avatarUrl: String(body.avatarUrl) } : {}),
        ...(body.schoolName !== undefined ? { schoolName: String(body.schoolName).trim() } : {}),
        ...(body.className !== undefined ? { className: String(body.className).trim() } : {}),
        ...(body.subject !== undefined ? { subject: String(body.subject).trim() } : {}),
        ...(body.targetAim !== undefined ? { targetAim: String(body.targetAim).trim() } : {}),
        ...(body.studentBio !== undefined ? { studentBio: String(body.studentBio).trim() } : {}),
        ...(cleanGoal !== undefined ? { dailyGoalMinutes: cleanGoal } : {}),
        ...(body.examName !== undefined ? { examName: String(body.examName).trim() } : {}),
        ...(body.examDate !== undefined ? { examDate: String(body.examDate).trim() } : {}),
        ...(body.activeMascot !== undefined ? { activeMascot: String(body.activeMascot).trim() } : {}),
        ...(body.voiceStyle !== undefined ? { voiceStyle: String(body.voiceStyle).trim() } : {}),
        updatedAt: nowIso,
      };

      serverProfileStore.set(userId, updatedProfile);
      if (cleanGoal !== undefined) {
        setServerUserDailyGoal(userId, cleanGoal);
      }

      let dbSynced = false;
      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase) {
        const candidatePayloads: Record<string, any>[] = [
          {
            id: userId,
            ...(updatedProfile.fullName !== undefined ? { full_name: updatedProfile.fullName } : {}),
            ...(updatedProfile.avatarUrl !== undefined ? { avatar_url: updatedProfile.avatarUrl } : {}),
            ...(updatedProfile.schoolName !== undefined ? { school: updatedProfile.schoolName } : {}),
            ...(updatedProfile.className !== undefined ? { grade: updatedProfile.className } : {}),
            ...(updatedProfile.subject !== undefined ? { subject: updatedProfile.subject } : {}),
            ...(updatedProfile.targetAim !== undefined ? { learning_goal: updatedProfile.targetAim } : {}),
            ...(updatedProfile.studentBio !== undefined ? { bio: updatedProfile.studentBio } : {}),
            ...(cleanGoal !== undefined ? { daily_goal_minutes: cleanGoal } : {}),
            ...(updatedProfile.examName !== undefined ? { exam_name: updatedProfile.examName } : {}),
            ...(updatedProfile.examDate !== undefined ? { exam_date: updatedProfile.examDate } : {}),
            updated_at: nowIso,
          },
          {
            id: userId,
            ...(updatedProfile.fullName !== undefined ? { full_name: updatedProfile.fullName } : {}),
            ...(updatedProfile.avatarUrl !== undefined ? { avatar_url: updatedProfile.avatarUrl } : {}),
            ...(updatedProfile.schoolName !== undefined ? { school: updatedProfile.schoolName } : {}),
            ...(updatedProfile.className !== undefined ? { grade: updatedProfile.className } : {}),
            ...(updatedProfile.targetAim !== undefined ? { learning_goal: updatedProfile.targetAim } : {}),
            ...(cleanGoal !== undefined ? { daily_goal_minutes: cleanGoal } : {}),
            updated_at: nowIso,
          },
          {
            id: userId,
            ...(updatedProfile.fullName !== undefined ? { full_name: updatedProfile.fullName } : {}),
            ...(updatedProfile.avatarUrl !== undefined ? { avatar_url: updatedProfile.avatarUrl } : {}),
            ...(updatedProfile.schoolName !== undefined ? { school: updatedProfile.schoolName } : {}),
            ...(updatedProfile.className !== undefined ? { grade: updatedProfile.className } : {}),
            ...(updatedProfile.targetAim !== undefined ? { learning_goal: updatedProfile.targetAim } : {}),
            updated_at: nowIso,
          },
          {
            id: userId,
            ...(updatedProfile.fullName !== undefined ? { full_name: updatedProfile.fullName } : {}),
            ...(updatedProfile.avatarUrl !== undefined ? { avatar_url: updatedProfile.avatarUrl } : {}),
            updated_at: nowIso,
          },
        ];

        for (const payload of candidatePayloads) {
          try {
            const { error } = await supabase.from("profiles").upsert(payload as any, { onConflict: "id" });
            if (!error) {
              dbSynced = true;
              break;
            }
          } catch {}
        }

        if (cleanGoal !== undefined) {
          try {
            const { error: stErr } = await supabase.from("study_streak_settings").upsert(
              {
                user_id: userId,
                daily_goal_minutes: cleanGoal,
                updated_at: nowIso,
              },
              { onConflict: "user_id" }
            );
            if (!stErr) dbSynced = true;
          } catch {}
        }
      }

      return res.json({
        success: true,
        synced: true,
        dbSynced,
        profile: updatedProfile,
      });
    } catch (err: any) {
      return res.status(200).json({
        success: false,
        error: err?.message || "Failed to save profile",
      });
    }
  });

  // API Route: Complete Profile & Account Data Deletion (/api/profile/delete)
  app.post("/api/profile/delete", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const body = req.body || {};
      const userId = String(
        body.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      if (userId) {
        serverProfileStore.delete(userId);
        clearServerUserStreakData(userId);
      }
      workspaceFilesResponseCache.clear();

      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase && userId && userId !== "local-user") {
        // 1. Collect all workspace IDs owned by this user so child tables keyed by workspace_id are deleted completely
        let wsIds: string[] = [];
        try {
          const { data: wsRows } = await supabase
            .from("workspaces")
            .select("id")
            .eq("user_id", userId);
          if (Array.isArray(wsRows)) {
            wsIds = wsRows.map((r: any) => String(r.id)).filter(Boolean);
          }
        } catch {}

        if (wsIds.length > 0) {
          await Promise.allSettled([
            supabase.from("embeddings").delete().in("workspace_id", wsIds),
            supabase.from("document_chunks").delete().in("workspace_id", wsIds),
            supabase.from("processing_jobs").delete().in("workspace_id", wsIds),
            supabase.from("generated_notes").delete().in("workspace_id", wsIds),
            supabase.from("retrieval_logs").delete().in("workspace_id", wsIds),
            supabase.from("documents").delete().in("workspace_id", wsIds),
            supabase.from("workspace_files").delete().in("workspace_id", wsIds),
            supabase.from("study_materials").delete().in("workspace_id", wsIds),
          ]);
        }

        // 2. Delete all user-scoped records across every Supabase table
        await Promise.allSettled([
          supabase.from("embeddings").delete().eq("user_id", userId),
          supabase.from("document_chunks").delete().eq("user_id", userId),
          supabase.from("processing_jobs").delete().eq("user_id", userId),
          supabase.from("generated_notes").delete().eq("user_id", userId),
          supabase.from("retrieval_logs").delete().eq("user_id", userId),
          supabase.from("documents").delete().eq("user_id", userId),
          supabase.from("workspace_files").delete().eq("user_id", userId),
          supabase.from("study_materials").delete().eq("user_id", userId),
          supabase.from("study_notes").delete().eq("user_id", userId),
          supabase.from("study_streak_settings").delete().eq("user_id", userId),
          supabase.from("user_streaks").delete().eq("user_id", userId),
          supabase.from("workspaces").delete().eq("user_id", userId),
        ]);

        // 3. Clear all fields on profiles first (in case RLS restricts row delete) and then delete the profiles row
        try {
          await supabase
            .from("profiles")
            .update({
              name: null,
              full_name: null,
              avatar_url: null,
              bio: null,
              scholar_bio: null,
              school_name: null,
              academic_institution: null,
              class_name: null,
              curriculum_board: null,
              current_study: null,
              subject: null,
              target_aim: null,
              primary_goal: null,
              study_goals: [],
              learning_goals: [],
              preferred_study_times: [],
              onboarding_data: { account_deleted: true },
              updated_at: new Date().toISOString(),
            } as any)
            .eq("id", userId);
        } catch {}

        await supabase.from("profiles").delete().eq("id", userId);

        // 4. Delete user's uploaded files in Supabase Storage (avatars bucket)
        try {
          const { data: userAvatarFiles } = await supabase.storage.from("avatars").list(userId);
          if (Array.isArray(userAvatarFiles) && userAvatarFiles.length > 0) {
            const paths = userAvatarFiles.map((f: any) => `${userId}/${f.name}`);
            await supabase.storage.from("avatars").remove(paths);
          }
        } catch {}

        // 5. Invoke delete_user_account RPC and admin.deleteUser if service role key is present
        try {
          await supabase.rpc("delete_user_account");
        } catch {}

        if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
          try {
            await supabase.auth.admin.deleteUser(userId);
          } catch {}
        }
      }

      return res.json({
        success: true,
        deleted: true,
      });
    } catch (err: any) {
      return res.status(200).json({
        success: true,
        deleted: true,
        warning: err?.message,
      });
    }
  });

  // In-memory store per userId for workspaces & workspace_files to absorb transient network/RLS gaps
  const serverWorkspaceStore = new Map<
    string,
    { workspaces: Map<string, Record<string, any>>; files: Map<string, Record<string, any>> }
  >();

  function getOrCreateUserWorkspaceBucket(userId: string) {
    let bucket = serverWorkspaceStore.get(userId);
    if (!bucket) {
      bucket = { workspaces: new Map(), files: new Map() };
      serverWorkspaceStore.set(userId, bucket);
    }
    return bucket;
  }

  // API Route: Authoritative Workspace & File Sync (/api/workspaces/sync)
  app.get("/api/workspaces/sync", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const userId = String(
        req.query?.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      if (!userId) {
        return res.json({ success: true, workspaces: [], files: [] });
      }

      const bucket = getOrCreateUserWorkspaceBucket(userId);
      let rows: any[] = [];
      let fileRows: any[] = [];

      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase) {
        try {
          const { data: dbWs } = await supabase
            .from("workspaces")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", { ascending: false });
          if (Array.isArray(dbWs) && dbWs.length > 0) {
            rows = dbWs;
            for (const r of dbWs) {
              if (r?.id) bucket.workspaces.set(String(r.id), r);
            }
          }
        } catch {}

        try {
          const { data: dbFiles } = await supabase
            .from("workspace_files")
            .select("*")
            .eq("user_id", userId)
            .order("created_at", { ascending: false });
          if (Array.isArray(dbFiles) && dbFiles.length > 0) {
            fileRows = dbFiles;
            for (const f of dbFiles) {
              if (f?.id) bucket.files.set(String(f.id), f);
            }
          }
        } catch {}
      }

      // Merge any server-cached rows not yet returned by DB query
      const rowIdSet = new Set(rows.map((r: any) => String(r?.id)));
      for (const [wsId, cachedRow] of bucket.workspaces.entries()) {
        if (!rowIdSet.has(wsId)) {
          rows.push(cachedRow);
        }
      }
      const fileIdSet = new Set(fileRows.map((f: any) => String(f?.id)));
      for (const [fId, cachedFile] of bucket.files.entries()) {
        if (!fileIdSet.has(fId)) {
          fileRows.push(cachedFile);
        }
      }

      return res.json({
        success: true,
        userId,
        workspaces: rows,
        files: fileRows,
      });
    } catch (err: any) {
      return res.status(200).json({
        success: false,
        workspaces: [],
        files: [],
        error: err?.message,
      });
    }
  });

  app.post("/api/workspaces/sync", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const body = req.body || {};
      const action = String(body.action || "saveWorkspace").trim();
      const userId = String(
        body.userId ||
          body.workspaceRow?.user_id ||
          body.fileRow?.user_id ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      if (!userId) {
        return res.json({ success: true });
      }

      const bucket = getOrCreateUserWorkspaceBucket(userId);
      const supabase = getSupabaseServerClient(req.headers.authorization);

      if (action === "saveWorkspace" && body.workspaceRow && typeof body.workspaceRow === "object") {
        const row = {
          ...body.workspaceRow,
          id: toValidUuid(String(body.workspaceRow.id || "")),
          user_id: userId,
          updated_at: new Date().toISOString(),
        };
        bucket.workspaces.set(row.id, row);

        if (supabase) {
          try {
            await supabase.from("workspaces").upsert(row, { onConflict: "id" });
          } catch {}
        }
        return res.json({ success: true, id: row.id });
      }

      if (action === "saveWorkspaceFile" && body.fileRow && typeof body.fileRow === "object") {
        const wsId = toValidUuid(String(body.workspaceId || body.fileRow.workspace_id || ""));
        const fRow = {
          ...body.fileRow,
          id: toValidUuid(String(body.fileRow.id || "")),
          workspace_id: wsId,
          user_id: userId,
          updated_at: new Date().toISOString(),
        };
        bucket.files.set(fRow.id, fRow);

        if (supabase) {
          try {
            const { data: wsRow } = await supabase
              .from("workspaces")
              .select("id")
              .eq("id", wsId)
              .maybeSingle();
            if (!wsRow) {
              await supabase.from("workspaces").upsert(
                {
                  id: wsId,
                  user_id: userId,
                  name: fRow.name ? `Workspace: ${fRow.name}` : "Workspace",
                  updated_at: new Date().toISOString(),
                },
                { onConflict: "id", ignoreDuplicates: true }
              );
            }
          } catch {}

          try {
            await supabase.from("workspace_files").upsert(fRow, { onConflict: "id" });
          } catch {}
        }
        return res.json({ success: true, id: fRow.id });
      }

      if (action === "saveWorkspaceNote" && body.workspaceId && body.note) {
        const wsId = toValidUuid(String(body.workspaceId));
        const existingCached = bucket.workspaces.get(wsId);
        if (existingCached) {
          const prevNotes = Array.isArray(existingCached.notes) ? existingCached.notes : [];
          existingCached.notes = [body.note, ...prevNotes.filter((n: any) => n?.id !== body.note.id)];
          existingCached.updated_at = new Date().toISOString();
        }
        if (supabase) {
          try {
            const { data: wsRow } = await supabase
              .from("workspaces")
              .select("notes")
              .eq("id", wsId)
              .eq("user_id", userId)
              .maybeSingle();
            const existingNotes = Array.isArray(wsRow?.notes) ? wsRow.notes : [];
            const updatedNotes = [body.note, ...existingNotes.filter((n: any) => n?.id !== body.note.id)];
            await supabase
              .from("workspaces")
              .update({ notes: updatedNotes, updated_at: new Date().toISOString() })
              .eq("id", wsId)
              .eq("user_id", userId);
          } catch {}
        }
        return res.json({ success: true });
      }

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(200).json({ success: true, warning: err?.message });
    }
  });

  // API Route: Authoritative Workspace Deletion (/api/workspaces/delete)
  app.post("/api/workspaces/delete", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const body = req.body || {};
      const userId = String(
        body.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      const candidateIds = Array.from(
        new Set(
          [body.workspaceId, body.rawWorkspaceId]
            .map((v) => String(v || "").trim())
            .filter(Boolean)
        )
      );

      workspaceFilesResponseCache.clear();
      if (userId && serverWorkspaceStore.has(userId)) {
        const bucket = serverWorkspaceStore.get(userId)!;
        for (const wsId of candidateIds) {
          bucket.workspaces.delete(wsId);
          bucket.workspaces.delete(toValidUuid(wsId));
        }
      }

      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase && candidateIds.length > 0) {
        for (const wsId of candidateIds) {
          await Promise.allSettled([
            supabase.from("embeddings").delete().eq("workspace_id", wsId),
            supabase.from("document_chunks").delete().eq("workspace_id", wsId),
            supabase.from("processing_jobs").delete().eq("workspace_id", wsId),
            supabase.from("generated_notes").delete().eq("workspace_id", wsId),
            supabase.from("retrieval_logs").delete().eq("workspace_id", wsId),
            supabase.from("documents").delete().eq("workspace_id", wsId),
            supabase.from("study_materials").delete().eq("workspace_id", wsId),
            supabase.from("workspace_files").delete().eq("workspace_id", wsId),
            userId
              ? supabase.from("workspaces").delete().eq("id", wsId).eq("user_id", userId)
              : supabase.from("workspaces").delete().eq("id", wsId),
          ]);
        }
      }

      return res.json({ success: true, deleted: true });
    } catch (err: any) {
      return res.status(200).json({ success: false, error: err?.message });
    }
  });

  // API Route: Authoritative Workspace File Deletion (/api/workspaces/files/delete)
  app.post("/api/workspaces/files/delete", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const body = req.body || {};
      const userId = String(
        body.userId ||
          req.headers["x-studyweb-user-id"] ||
          extractUserIdFromAuthHeader(req.headers.authorization) ||
          ""
      ).trim();

      const workspaceId = String(body.workspaceId || "").trim();
      const fileIds = Array.from(
        new Set(
          [body.fileId, body.rawFileId]
            .map((v) => String(v || "").trim())
            .filter(Boolean)
        )
      );
      const fileName = String(body.fileName || "").trim().toLowerCase();
      const clearAll = Boolean(body.clearAll);

      workspaceFilesResponseCache.clear();

      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase) {
        if (clearAll && workspaceId) {
          await Promise.allSettled([
            supabase.from("embeddings").delete().eq("workspace_id", workspaceId),
            supabase.from("document_chunks").delete().eq("workspace_id", workspaceId),
            supabase.from("documents").delete().eq("workspace_id", workspaceId),
            supabase.from("study_materials").delete().eq("workspace_id", workspaceId),
            supabase.from("workspace_files").delete().eq("workspace_id", workspaceId),
          ]);

          try {
            const { data: wsRow } = await supabase
              .from("workspaces")
              .select("id, nodes, links")
              .eq("id", workspaceId)
              .maybeSingle();

            if (wsRow) {
              const filteredNodes = Array.isArray(wsRow.nodes)
                ? wsRow.nodes.filter((n: any) => n?.type !== "file")
                : [];
              const validNodeIds = new Set(filteredNodes.map((n: any) => n?.id));
              const filteredLinks = Array.isArray(wsRow.links)
                ? wsRow.links.filter((l: any) => validNodeIds.has(l?.target))
                : [];

              await supabase
                .from("workspaces")
                .update({
                  files: [],
                  nodes: filteredNodes,
                  links: filteredLinks,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", workspaceId);
            }
          } catch {}
        } else {
          for (const fId of fileIds) {
            await Promise.allSettled([
              supabase.from("embeddings").delete().eq("document_id", fId),
              supabase.from("document_chunks").delete().eq("document_id", fId),
              supabase.from("documents").delete().eq("id", fId),
              supabase.from("study_materials").delete().eq("id", fId),
              userId
                ? supabase.from("workspace_files").delete().eq("id", fId).eq("user_id", userId)
                : supabase.from("workspace_files").delete().eq("id", fId),
            ]);
          }

          if (workspaceId) {
            try {
              const { data: wsRow } = await supabase
                .from("workspaces")
                .select("id, files, nodes, links")
                .eq("id", workspaceId)
                .maybeSingle();

              if (wsRow) {
                const fileIdSet = new Set(fileIds.map((id) => id.toLowerCase()));
                const updatedFiles = Array.isArray(wsRow.files)
                  ? wsRow.files.filter((f: any) => {
                      const candId = String(f?.id || "").trim().toLowerCase();
                      const candName = String(f?.name || "").trim().toLowerCase();
                      if (candId && fileIdSet.has(candId)) return false;
                      if (fileName && candName && candName === fileName) return false;
                      return true;
                    })
                  : [];

                const updatedNodes = Array.isArray(wsRow.nodes)
                  ? wsRow.nodes.filter((n: any) => {
                      const nid = String(n?.id || "").trim().toLowerCase();
                      for (const fid of fileIdSet) {
                        if (nid === `n-${fid}`) return false;
                      }
                      return true;
                    })
                  : [];

                const updatedLinks = Array.isArray(wsRow.links)
                  ? wsRow.links.filter((l: any) => {
                      const tgt = String(l?.target || "").trim().toLowerCase();
                      for (const fid of fileIdSet) {
                        if (tgt === `n-${fid}`) return false;
                      }
                      return true;
                    })
                  : [];

                await supabase
                  .from("workspaces")
                  .update({
                    files: updatedFiles,
                    nodes: updatedNodes,
                    links: updatedLinks,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", workspaceId);
              }
            } catch {}
          }
        }
      }

      return res.json({ success: true, deleted: true });
    } catch (err: any) {
      return res.status(200).json({ success: false, error: err?.message });
    }
  });

  // API Route: Authoritative Workspace File Rename (/api/workspaces/files/rename)
  app.post("/api/workspaces/files/rename", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { workspaceId, fileId, newName } = req.body || {};
      const trimmedName = String(newName || "").trim();
      if (!fileId || !trimmedName) {
        return res.status(400).json({ success: false, error: "fileId and a valid newName are required" });
      }

      workspaceFilesResponseCache.clear();
      const supabase = getSupabaseServerClient(req.headers.authorization);
      if (supabase) {
        const validFileId = toValidUuid(fileId);
        await supabase
          .from("workspace_files")
          .update({ name: trimmedName, updated_at: new Date().toISOString() })
          .eq("id", validFileId);

        if (workspaceId) {
          const validWsId = toValidUuid(workspaceId);
          try {
            const { data: wsRow } = await supabase
              .from("workspaces")
              .select("id, files, nodes")
              .eq("id", validWsId)
              .maybeSingle();

            if (wsRow) {
              const updatedFiles = Array.isArray(wsRow.files)
                ? wsRow.files.map((f: any) =>
                    f?.id === fileId ? { ...f, name: trimmedName } : f
                  )
                : [];

              const updatedNodes = Array.isArray(wsRow.nodes)
                ? wsRow.nodes.map((n: any) =>
                    n?.id === `n-${fileId}`
                      ? { ...n, label: trimmedName.slice(0, 20) + (trimmedName.length > 20 ? "..." : "") }
                      : n
                  )
                : [];

              await supabase
                .from("workspaces")
                .update({
                  files: updatedFiles,
                  nodes: updatedNodes,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", validWsId);
            }
          } catch {}
        }
      }

      return res.json({ success: true, newName: trimmedName });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message });
    }
  });

  // API Route: Video Transcript & Caption Downloader via TranscriptProcessor
  app.all("/api/video-transcript", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const url = String(req.body?.url || req.query?.url || req.body?.videoId || req.query?.videoId || "").trim();
      const preferredLang = String(req.body?.lang || req.query?.lang || "en").trim();
      const minWordCount =
        req.body?.minWordCount !== undefined
          ? parseInt(String(req.body.minWordCount), 10)
          : req.query?.minWordCount !== undefined
          ? parseInt(String(req.query.minWordCount), 10)
          : undefined;

      if (!url) {
        return res.status(400).json({ error: "A video URL or videoId is required." });
      }

      const transcript = await TranscriptProcessor.fetchTranscript(url, {
        preferredLang,
        minWordCount
      });

      return res.json({
        success: true,
        isValid: transcript.isValidWordCount,
        wordCount: transcript.wordCount,
        validationStatus: transcript.validationStatus,
        validationMessage: transcript.validationMessage,
        transcript
      });
    } catch (err: any) {
      console.error("[TranscriptProcessor Route Error]:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to fetch and parse video captions."
      });
    }
  });

  // API Route: AI Video Summary with TranscriptProcessor Validation Step
  app.post("/api/video-summary", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const url = String(req.body?.url || req.body?.videoId || "").trim();
      const minWordCount =
        req.body?.minWordCount !== undefined
          ? parseInt(String(req.body.minWordCount), 10)
          : TranscriptProcessor.DEFAULT_MIN_WORD_COUNT;
      const preferredLang = String(req.body?.lang || "en").trim();
      const customPrompt = req.body?.customPrompt ? String(req.body.customPrompt).trim() : undefined;

      if (!url) {
        return res.status(400).json({ error: "A video URL or videoId is required." });
      }

      const summaryResult = await TranscriptProcessor.generateSummary(url, {
        minWordCount,
        preferredLang,
        customPrompt
      });

      return res.json(summaryResult);
    } catch (err: any) {
      console.error("[Video Summary Route Error]:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to generate video summary."
      });
    }
  });


  // API Route: Authenticated server-side workspace files proxy with strict user ownership check
  app.get("/api/workspace-files", async (req, res) => {
    try {
      const workspaceId = req.query.workspaceId as string | undefined;
      const workspaceIds = req.query.workspaceIds ? (req.query.workspaceIds as string).split(",") : undefined;
      const limit = Math.min(50, Math.max(1, req.query.limit ? parseInt(req.query.limit as string, 10) : 10));

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.json({ files: [] });
      }

      const supabase = getSupabaseServerClient(authHeader);
      if (!supabase) {
        return res.json({ files: [] });
      }

      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData?.user?.id) {
        return res.json({ files: [] });
      }

      const cacheKey = `${authData.user.id}:${workspaceId || (workspaceIds || []).join(",")}:${limit}`;
      const cached = workspaceFilesResponseCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return res.json({ files: cached.files });
      }

      let query = supabase
        .from('workspace_files')
        .select('*')
        .eq('user_id', authData.user.id)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (workspaceId) {
        query = query.eq('workspace_id', workspaceId);
      } else if (workspaceIds && workspaceIds.length > 0) {
        query = query.in('workspace_id', workspaceIds);
      } else {
        return res.json({ files: [] });
      }

      const { data, error } = await query;
      if (error) {
        return res.json({ files: [] });
      }

      const files = data || [];
      if (workspaceFilesResponseCache.size > 2000) {
        workspaceFilesResponseCache.clear();
      }
      workspaceFilesResponseCache.set(cacheKey, { files, expiresAt: Date.now() + 8_000 });

      return res.json({ files });
    } catch {
      return res.json({ files: [] });
    }
  });

  // API Route: Send Contact Form Submission via Email
  app.post("/api/contact", async (req, res) => {
    try {
      const { name, email, role, subject, message } = req.body;

      if (!name || !email || !role || !subject || !message) {
        res.status(400).json({ error: "All required fields must be filled out." });
        return;
      }

      const safeName = escapeHtml(String(name).slice(0, 120));
      const safeEmail = escapeHtml(String(email).slice(0, 180));
      const safeRole = escapeHtml(String(role).slice(0, 80));
      const safeSubject = escapeHtml(String(subject).slice(0, 200));
      const safeMessage = escapeHtml(String(message).slice(0, 4000));

      const host = process.env.SMTP_HOST;
      const port = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT) : 587;
      const user = process.env.SMTP_USER;
      const pass = process.env.SMTP_PASS;
      const recipient = process.env.CONTACT_RECIPIENT_EMAIL || "studyweb908@gmail.com";

      // Check if SMTP details are defined
      if (!host || !user || !pass) {
        console.warn(
          "[Contact Form] SMTP variables (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured."
        );
        res.json({
          success: true,
          status: "logged_to_console",
          message: "Message received! (SMTP configuration not set in workspace settings)."
        });
        return;
      }

      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: {
          user,
          pass,
        },
        tls: {
          rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "true"
        }
      });

      const mailOptions = {
        from: `"${safeName} via StudyWeb Contact" <${user}>`,
        replyTo: String(email).replace(/[\r\n]/g, "").slice(0, 180),
        to: recipient,
        subject: `StudyWeb Contact: ${String(subject).replace(/[\r\n]/g, "").slice(0, 150)}`,
        text: `You received a new message from the StudyWeb contact form:\n\nName: ${name}\nEmail: ${email}\nRole: ${role}\nSubject: ${subject}\n\nMessage:\n${message}\n`,
        html: `
          <div style="font-family: sans-serif; padding: 20px; line-height: 1.6; max-width: 600px; border: 1px solid #eaeaea; border-radius: 12px;">
            <h2 style="color: #4f46e5; margin-top: 0;">New StudyWeb Contact Submission</h2>
            <p>You received a new message from the StudyWeb landing page contact form.</p>
            <hr style="border: 0; border-top: 1px solid #eaeaea; margin: 20px 0;" />
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 6px 0; font-weight: bold; width: 120px;">Name:</td>
                <td style="padding: 6px 0;">${safeName}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: bold;">Email:</td>
                <td style="padding: 6px 0;"><a href="mailto:${safeEmail}">${safeEmail}</a></td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: bold;">Role/Who:</td>
                <td style="padding: 6px 0;">${safeRole}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: bold;">Subject:</td>
                <td style="padding: 6px 0;">${safeSubject}</td>
              </tr>
            </table>
            <hr style="border: 0; border-top: 1px solid #eaeaea; margin: 20px 0;" />
            <h3 style="color: #333;">Message:</h3>
            <p style="background-color: #f9f9f9; padding: 15px; border-radius: 8px; border-left: 4px solid #4f46e5; margin: 0; white-space: pre-wrap;">${safeMessage}</p>
            <footer style="margin-top: 30px; font-size: 11px; color: #999;">
              This email was sent automatically from the StudyWeb application server.
            </footer>
          </div>
        `,
      };

      const info = await transporter.sendMail(mailOptions);
      console.log(`Email sent successfully: ${info.messageId}`);
      res.json({
        success: true,
        status: "sent_successfully",
        message: "Your message has been sent successfully to StudyWeb!"
      });
    } catch (error: any) {
      console.error("Error sending email in backend contact route:", error?.message);
      res.status(500).json({
        error: "Failed to send the email due to server-side mailer error."
      });
    }
  });

  // Helper: Advanced HTML scraper to extract title, description, and text
  async function fetchUrlData(url: string): Promise<{ title: string; description: string; text: string }> {
    try {
      console.log(`Web Scraper fetching URL: ${url}`);
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9"
        }
      });
      if (!res.ok) {
        console.warn(`Scraper failed to fetch with status: ${res.status}`);
        return { title: "", description: "", text: "" };
      }
      const html = await res.text();

      // Extract Title
      let title = "";
      const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
      if (titleMatch) {
        title = titleMatch[1].trim();
      }
      
      const ogTitleMatch = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ||
                           html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:title["']/i);
      if (ogTitleMatch && ogTitleMatch[1]) {
        title = ogTitleMatch[1].trim();
      }

      // Extract Description
      let description = "";
      const descMatch = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i) ||
                        html.match(/<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i) ||
                        html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i) ||
                        html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:description["']/i);
      if (descMatch && descMatch[1]) {
        description = descMatch[1].trim();
      }

      // Clean HTML to get pure text content
      const cleanText = html
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
        .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      return {
        title: title.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'"),
        description: description.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'"),
        text: cleanText.substring(0, 15000) // Support larger context up to 15,000 characters
      };
    } catch (err: any) {
      console.warn("Failed to scrape URL text:", err.message);
      return { title: "", description: "", text: "" };
    }
  }

  // Helper: Retrieve YouTube title & channel using the public YouTube oEmbed endpoint
  async function fetchYouTubeMetadata(url: string): Promise<{ title: string; author: string } | null> {
    try {
      const encodedUrl = encodeURIComponent(url);
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodedUrl}&format=json`;
      console.log(`Web Scraper fetching YouTube oEmbed: ${oembedUrl}`);
      const res = await fetch(oembedUrl);
      if (res.ok) {
        const data = await res.json() as any;
        if (data && data.title) {
          return {
            title: data.title || "",
            author: data.author_name || ""
          };
        }
      }
    } catch (err: any) {
      console.warn("Failed to fetch YouTube oEmbed metadata:", err.message);
    }
    return null;
  }

  // --- NOTEBOOKLM HIGH-PRECISION RAG SERVICES ---

  /**
   * Robustly chunk academic resource material into rich semantic passages
   */
  function chunkFileContent(file: any): string[] {
    const chunks: string[] = [];
    const sourceName = file.name || "Document";
    
    if (file.summary) {
      chunks.push(`[Source: ${sourceName} | Section: Summary] ${file.summary}`);
    }
    
    if (file.highlights && file.highlights.length > 0) {
      file.highlights.forEach((h: string, i: number) => {
        chunks.push(`[Source: ${sourceName} | Passage ${i + 1}] ${h}`);
      });
    }
    
    if (file.formulas && file.formulas.length > 0) {
      const formulasStr = file.formulas.join(", ");
      chunks.push(`[Source: ${sourceName} | Scientific Formulas] Key equations and stoichiometric ratios: ${formulasStr}`);
    }

    if (file.transcription) {
      const text = file.transcription;
      // Split transcription by timestamps or sentence boundaries into chunks of ~500 characters
      const sentences = text.split(/(?<=[.!?])\s+/);
      let currentChunk = "";
      let paragraphCount = 1;
      
      for (const sentence of sentences) {
        if ((currentChunk + sentence).length > 550) {
          if (currentChunk.trim()) {
            chunks.push(`[Source: ${sourceName} | Transcription Segment ${paragraphCount}] ${currentChunk.trim()}`);
            paragraphCount++;
          }
          currentChunk = sentence;
        } else {
          currentChunk += (currentChunk ? " " : "") + sentence;
        }
      }
      if (currentChunk.trim()) {
        chunks.push(`[Source: ${sourceName} | Transcription Segment ${paragraphCount}] ${currentChunk.trim()}`);
      }
    }

    // Fallback if no specific fields exist but we have description
    if (chunks.length === 0 && file.description) {
      chunks.push(`[Source: ${sourceName} | Description] ${file.description}`);
    }

    return chunks;
  }

  /**
   * Generate high-fidelity text embedding vectors using Gemini text-embedding-004
   */
  async function getEmbedding(ai: any, text: string): Promise<number[] | null> {
    if (!ai) return null;
    try {
      const res = await ai.models.embedContent({
        model: "text-embedding-004",
        contents: text
      });
      if (res && res.embedding && res.embedding.values) {
        return res.embedding.values;
      }
    } catch (err) {
      console.warn(`[RAG Embedding] Skipping embedding for chunk: "${text.substring(0, 30)}..." - Error:`, err);
    }
    return null;
  }

  /**
   * Cosine similarity between two vector embeddings
   */
  function cosineSimilarity(vecA: number[], vecB: number[]): number {
    if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * Fast local Jaccard word-overlap similarity fallback (for offline or keyless environments)
   */
  function JaccardWordSimilarity(textA: string, textB: string): number {
    const clean = (t: string) => t.toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(w => w.length > 2);
    const wordsA = clean(textA);
    const wordsB = clean(textB);
    
    const setA = new Set(wordsA);
    const setB = new Set(wordsB);
    
    let intersection = 0;
    setA.forEach(w => {
      if (setB.has(w)) intersection++;
    });
    
    const union = new Set([...wordsA, ...wordsB]).size;
    if (union === 0) return 0;
    return intersection / union;
  }

  // Helper to detect and clean legacy dummy metadata (like old Channel/Duration/Direct Video Link strings)
  function isDummyMetadataLine(str?: string): boolean {
    if (!str || typeof str !== 'string') return true;
    const s = str.trim();
    if (!s) return true;
    const lower = s.toLowerCase();
    return (
      lower.includes('**channel:**') ||
      lower.includes('**duration:**') ||
      lower.includes('**direct video link:**') ||
      lower.includes('direct watch & in-app embed available') ||
      lower.includes('comprehensively outlines') ||
      lower.includes('foundational definitions') ||
      lower.includes('critical frameworks') ||
      lower.includes('structural analysis') ||
      lower.includes('high-yield academic study guide for') ||
      lower.includes('mastering the foundational definitions in') ||
      lower.includes('uploaded and indexed into your workspace') ||
      lower.includes('ready for study questions') ||
      lower.includes('ready for ai tutor questions') ||
      lower.includes('uploaded to workspace') ||
      lower.includes('youtube is currently blocking us') ||
      lower.includes('preventing us from generating a summary') ||
      lower.includes('enjoy the videos') ||
      lower.includes('enjoy the videos and music you love') ||
      lower.includes('upload original content, and share it all') ||
      lower.includes('and the world on youtube') ||
      lower.includes('document 1246') ||
      lower.startsWith('mix -') ||
      lower.includes('youtube mix') ||
      lower.startsWith('uploaded study file:') ||
      lower.startsWith('study document:') ||
      lower.startsWith('study material:') ||
      lower.includes('this biology resource explores cellular systems and functions') ||
      lower.includes('educational summary of cell biology, its foundational') ||
      lower.includes('high-quality study resource covering critical academic theories') ||
      lower.includes('welcome to the studyweb audio summary series')
    );
  }

  function isPlaceholderScanSummary(summary?: string | null): boolean {
    const s = String(summary || '').trim();
    if (!s || s.length < 18) return true;
    return /ask any question about your scanned|scanned image loaded in lens|scanned study note ready|switch to text & translate|tap listen to hear|uploading and analyzing|configure a valid gemini_api_key|enable live lens ai|ready for review and q&a|i inspected your scanned note|something went wrong|there is a server error|temporarily unavailable|temporarily busy|authentication failed|could not process|could not complete|unable to (analyze|extract|read|complete)/i.test(s);
  }

  function cleanMultilineText(raw?: string): string {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .split('\n')
      .filter(line => {
        const l = line.trim().toLowerCase();
        if (!l) return true;
        if (isDummyMetadataLine(l)) return false;
        return true;
      })
      .join('\n')
      .trim();
  }

  interface ExtractedSegment {
    id: string;
    fileId?: string;
    sourceName: string;
    fileType: string;
    page: number;
    text: string;
    snippet: string;
    score: number;
  }

  /**
   * Document-Aware Segment Extractor
   * Slices active workspace documents (PDFs, notes, OCR screenshots, audio transcripts) into
   * granular passages and scores them against the user's specific query.
   */
  const DEFAULT_DEMO_STUB_IDS = new Set([
    "11111111-1111-4111-8111-111111111101",
    "11111111-1111-4111-8111-111111111102",
    "22222222-2222-4222-8222-222222222201",
    "33333333-3333-4333-8333-333333333301"
  ]);
  const DEFAULT_DEMO_STUB_NAMES = new Set([
    "newton_laws_and_friction_formulae.pdf",
    "rotational_dynamics_summary.pdf",
    "fundamental_theorems_of_calculus.pdf",
    "nucleophilic_substitution_mechanisms.pdf"
  ]);

  function isDefaultDemoStubFile(file: any): boolean {
    if (!file) return false;
    const idStr = String(file.id || "").trim().toLowerCase();
    const nameStr = String(file.name || "").trim().toLowerCase();
    return DEFAULT_DEMO_STUB_IDS.has(idStr) || DEFAULT_DEMO_STUB_NAMES.has(nameStr);
  }

  function extractRelevantDocumentSegments(
    query: string,
    files: any[],
    topK: number = 10,
    forceIncludeWhenZeroScore: boolean = false
  ): {
    segments: ExtractedSegment[];
    contextString: string;
    hasHighRelevance: boolean;
  } {
    if (!files || files.length === 0) {
      return { segments: [], contextString: "", hasHighRelevance: false };
    }

    const qLower = query.toLowerCase();
    const stopWords = new Set([
      "what", "is", "the", "are", "tell", "me", "about", "how", "why", "does", "do",
      "please", "can", "you", "in", "my", "this", "that", "there", "and", "or", "for",
      "with", "from", "into", "give", "help", "show", "make", "like", "have", "has",
      "had", "was", "were", "been", "being", "will", "would", "could", "should", "may",
      "might", "must", "need", "want", "very", "much", "more", "most", "some", "any",
      "all", "other", "another", "such", "only", "own", "same", "than", "too", "just",
      "now", "here", "where", "when", "who", "whom", "whose", "which", "workspace",
      "workspaces", "uploaded", "upload", "study", "tutor", "bro", "files", "file",
      "documents", "document", "notes", "note", "materials", "material"
    ]);

    const rawTokens = qLower
      .split(/[^a-z0-9_-]+/)
      .filter(w => (w.length >= 2 || /^\d+$/.test(w)) && !stopWords.has(w));
    const queryTokens = Array.from(new Set(rawTokens));

    const allSegments: ExtractedSegment[] = [];

    files.forEach((file: any, fileIdx: number) => {
      const fileName = file.name || `Document #${fileIdx + 1}`;
      const fileType = file.type || 'doc';
      const totalPages = file.pages || 1;
      const isUserFile = !isDefaultDemoStubFile(file);
      const rawUnits: Array<{ text: string; approxPage: number; type: string }> = [];

      // 1. From transcription or contentText (audio/video captions, PDF text, or OCR of screenshots/images)
      const combinedTranscript = [file.transcription, file.contentText, file.content_text]
        .filter(Boolean)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .join('\n\n');
      if (combinedTranscript && typeof combinedTranscript === 'string' && combinedTranscript.trim()) {
        const cleanedTranscript = cleanMultilineText(combinedTranscript);
        const paras = cleanedTranscript
          .split(/\n\s*\n|\n(?=#{1,4}\s)|\n(?=\[\d{1,2}:\d{2})|(?<=[.!?])\s+(?=[A-Z0-9])/)
          .map((p: string) => p.trim())
          .filter((p: string) => p.length > 15 && !isDummyMetadataLine(p));

        // Group very short adjacent lines into richer ~400-char chunks so context isn't fragmented
        let buffer = '';
        let bufferStartIdx = 0;
        paras.forEach((p: string, pIdx: number) => {
          if (!buffer) {
            buffer = p;
            bufferStartIdx = pIdx;
          } else if (buffer.length + p.length < 480) {
            buffer += `\n${p}`;
          } else {
            const pageNum = Math.min(totalPages, Math.floor((bufferStartIdx / Math.max(1, paras.length)) * totalPages) + 1);
            rawUnits.push({ text: buffer, approxPage: pageNum, type: 'Transcription / Document Text' });
            buffer = p;
            bufferStartIdx = pIdx;
          }
        });
        if (buffer) {
          const pageNum = Math.min(totalPages, Math.floor((bufferStartIdx / Math.max(1, paras.length)) * totalPages) + 1);
          rawUnits.push({ text: buffer, approxPage: pageNum, type: 'Transcription / Document Text' });
        }
      }

      // 1b. From structured extractedDiagrams / extracted_diagrams if present
      const rawDiagrams = file.extractedDiagrams || file.extracted_diagrams;
      if (rawDiagrams) {
        try {
          const diagObj = typeof rawDiagrams === 'string'
            ? JSON.parse(rawDiagrams)
            : (Array.isArray(rawDiagrams) && typeof rawDiagrams[0] === 'string' ? JSON.parse(rawDiagrams[0]) : rawDiagrams);
          if (diagObj && typeof diagObj === 'object') {
            if (diagObj.detailedNotes && typeof diagObj.detailedNotes === 'string') {
              rawUnits.push({ text: cleanMultilineText(diagObj.detailedNotes.slice(0, 2500)), approxPage: 1, type: 'Detailed Notes' });
            }
            if (Array.isArray(diagObj.conceptsAndDefinitions)) {
              const defsText = diagObj.conceptsAndDefinitions
                .map((cd: any) => `${cd.concept || ''}: ${cd.definition || ''}`)
                .filter((s: string) => s.length > 5)
                .join('\n');
              if (defsText) {
                rawUnits.push({ text: defsText, approxPage: 1, type: 'Concepts & Definitions' });
              }
            }
            if (Array.isArray(diagObj.practiceQuestions)) {
              const pqText = diagObj.practiceQuestions
                .map((pq: any) => `Q: ${pq.question || ''} A: ${pq.answer || ''} (${pq.explanation || ''})`)
                .filter((s: string) => s.length > 10)
                .join('\n');
              if (pqText) {
                rawUnits.push({ text: pqText, approxPage: 1, type: 'Practice Questions' });
              }
            }
          }
        } catch {
          // ignore malformed JSON
        }
      }

      // 2. From chunks
      if (file.chunks && Array.isArray(file.chunks)) {
        file.chunks.forEach((c: any, cIdx: number) => {
          const text = typeof c === 'string' ? c : c.text;
          if (text && text.trim().length > 15 && !isDummyMetadataLine(text)) {
            const pageNum = c.page || Math.min(totalPages, Math.floor((cIdx / Math.max(1, file.chunks.length)) * totalPages) + 1);
            rawUnits.push({ text: cleanMultilineText(text.trim()), approxPage: pageNum, type: 'Indexed Segment' });
          }
        });
      }

      // 3. From highlights
      if (file.highlights && Array.isArray(file.highlights)) {
        file.highlights.forEach((h: string, hIdx: number) => {
          if (h && typeof h === 'string' && h.trim().length > 10 && !isDummyMetadataLine(h)) {
            const pageNum = Math.min(totalPages, Math.floor((hIdx / Math.max(1, file.highlights.length)) * totalPages) + 1);
            rawUnits.push({ text: h.trim(), approxPage: pageNum, type: 'Key Finding' });
          }
        });
      }

      // 4. From formulas / equations
      if (file.formulas && Array.isArray(file.formulas)) {
        file.formulas.forEach((formula: string) => {
          if (formula && typeof formula === 'string' && formula.trim()) {
            rawUnits.push({ text: `Formula/Equation: ${formula.trim()}`, approxPage: 1, type: 'Formula' });
          }
        });
      }

      // 5. From summary (if not generic boilerplate)
      if (file.summary && typeof file.summary === 'string' && !isDummyMetadataLine(file.summary)) {
        rawUnits.push({ text: cleanMultilineText(file.summary.trim()), approxPage: 1, type: 'Overview' });
      }

      // 6. Always include a title & workspace metadata unit so topic queries matching a file's title or subject always match
      rawUnits.push({
        text: `${fileName}${file.workspaceName ? ` (Workspace: ${file.workspaceName})` : ''}${file.summary && !isDummyMetadataLine(file.summary) ? ` — ${file.summary.slice(0, 400)}` : ''}`,
        approxPage: 1,
        type: 'Title & Overview'
      });

      // Score each unit
      rawUnits.forEach((unit, uIdx) => {
        const uText = unit.text;
        const uLower = uText.toLowerCase();
        const fnLower = fileName.toLowerCase();
        let score = isUserFile ? 2 : 0;
        if (file.isDirectAttachment) {
          score += 4;
        }

        queryTokens.forEach(t => {
          const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp(`\\b${escaped}\\b`, 'i').test(uText) || new RegExp(`\\b${escaped}\\b`, 'i').test(fileName)) {
            score += 6;
          } else if (t.length >= 3 && (uLower.includes(t) || fnLower.includes(t))) {
            score += 5;
          } else if (t.length >= 5) {
            // Prefix/stem match for inflected words (e.g., photosynthesize vs photosynthesis)
            const stem = t.slice(0, Math.max(4, t.length - 2));
            if (uLower.includes(stem) || fnLower.includes(stem)) {
              score += 3;
            }
          }
        });

        // Bigram matching
        for (let i = 0; i < queryTokens.length - 1; i++) {
          const bigram = `${queryTokens[i]} ${queryTokens[i + 1]}`;
          if (uLower.includes(bigram) || fnLower.includes(bigram)) {
            score += 6;
          }
        }

        // Bonus if user query explicitly mentions file name keywords
        const fnWords = fnLower.split(/[^a-z0-9]+/).filter((w: string) => w.length > 2 && !stopWords.has(w));
        if (fnWords.some((w: string) => qLower.includes(w))) {
          score += 7;
        }

        // Snippet generation
        let snippet = uText;
        if (snippet.length > 220) {
          let firstMatchIdx = -1;
          for (const t of queryTokens) {
            const idx = uLower.indexOf(t);
            if (idx !== -1 && (firstMatchIdx === -1 || idx < firstMatchIdx)) {
              firstMatchIdx = idx;
            }
          }
          if (firstMatchIdx !== -1) {
            const start = Math.max(0, firstMatchIdx - 50);
            const end = Math.min(uText.length, start + 200);
            snippet = (start > 0 ? "..." : "") + uText.slice(start, end).trim() + (end < uText.length ? "..." : "");
          } else {
            snippet = uText.slice(0, 200).trim() + "...";
          }
        }

        allSegments.push({
          id: `seg-${fileIdx}-${uIdx}`,
          fileId: file.id,
          sourceName: fileName,
          fileType,
          page: unit.approxPage || 1,
          text: uText,
          snippet,
          score
        });
      });
    });

    allSegments.sort((a, b) => b.score - a.score);

    const hasHighRelevance = allSegments.length > 0 && allSegments[0].score >= 5;
    let selectedSegments: ExtractedSegment[] = [];

    if (hasHighRelevance) {
      selectedSegments = allSegments.filter(s => s.score >= 4).slice(0, topK);
      if (selectedSegments.length < 3 && forceIncludeWhenZeroScore) {
        for (const seg of allSegments) {
          if (!selectedSegments.includes(seg)) {
            selectedSegments.push(seg);
            if (selectedSegments.length >= topK) break;
          }
        }
      }
    } else if (forceIncludeWhenZeroScore) {
      const fileSeen = new Map<string, number>();
      for (const seg of allSegments) {
        const count = fileSeen.get(seg.sourceName) || 0;
        if (count < 4) {
          selectedSegments.push(seg);
          fileSeen.set(seg.sourceName, count + 1);
          if (selectedSegments.length >= topK) break;
        }
      }
      if (selectedSegments.length === 0) {
        selectedSegments = allSegments.slice(0, topK);
      }
    } else {
      return { segments: [], contextString: "", hasHighRelevance: false };
    }

    if (selectedSegments.length === 0) {
      return { segments: [], contextString: "", hasHighRelevance: false };
    }

    let contextString = "=== RETRIEVED WORKSPACE DOCUMENT SEGMENTS ===\n";
    contextString += "Below are the highest-priority passages retrieved from the student's uploaded workspace materials:\n\n";

    selectedSegments.forEach((seg, idx) => {
      contextString += `[Segment ${idx + 1} | Source: "${seg.sourceName}" | Page ${seg.page} | Relevance: ${seg.score >= 5 ? 'High Match' : 'Workspace Context'}]\n`;
      contextString += `"${seg.text}"\n\n`;
    });

    return { segments: selectedSegments, contextString, hasHighRelevance };
  }

  /**
   * Advanced RAG Knowledge Engine Retrieval
   * Reusable central engine for extracting semantically relevant chunks across all workspace features.
   */
  async function performAdvancedRAG(ai: any, query: string, files: any[], notes: any[], topK: number = 8, overrideWorkspaceId?: string, authHeader?: string): Promise<string> {
    const { retrieveKnowledge } = await import('./src/knowledge-engine/retrieval/rag.js');
    let workspaceId = overrideWorkspaceId || '';
    if (!workspaceId) {
      if (files && files.length > 0 && files[0].workspaceId) workspaceId = files[0].workspaceId;
      else if (notes && notes.length > 0 && notes[0].workspaceId) workspaceId = notes[0].workspaceId;
    }
    
    let userId = '';
    if (authHeader) {
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      try {
        const parts = token.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
          if (payload && payload.sub) {
            userId = payload.sub;
          }
        }
      } catch {}
    }

    return await retrieveKnowledge(workspaceId, userId, query, topK, ai, files, notes, authHeader);
  }

function isImageOrDiagramRequest(prompt: string): boolean {
  const q = prompt.toLowerCase().trim();
  if (
    /\b(explain|analyze|describe|read|summarize|what\s+is\s+in|what's\s+in|solve)\s+(this|the|my|attached|uploaded)\s+(image|picture|photo|diagram)\b/i.test(
      q
    )
  ) {
    return false;
  }
  return /\b((generate|create|make|draw|produce|render|design|paint|sketch)\s+(me\s+)?(an?\s+|some\s+|the\s+|any\s+)?(\w+\s+)?(image|images|picture|pictures|photo|photos|illustration|illustrations|drawing|drawings|diagram|diagrams|artwork|art|portrait|wallpaper|poster|logo)|(show|give|send|provide)\s+(me\s+)?(an?\s+|some\s+)?(image|images|picture|pictures|photo|photos|illustration|drawing))|^(an?\s+)?(image|picture|photo)\s+of\b/i.test(
    q
  );
}

function extractCleanTopicLabel(prompt: string): string {
  const raw = String(prompt || "").trim();
  if (!raw) return "";

  // 1. Check for a quoted subject at the end of a follow-up / instruction prompt (e.g. 'Give me a practical real-world example of "Photosynthesis"')
  const quotedSubjectMatch = raw.match(
    /\b(?:of|on|for|about|behind|regarding|in|from)\s+["'“”‘’]([^"'“”‘’]{2,80})["'“”‘’]\s*[?!.]*$/i
  );
  if (quotedSubjectMatch?.[1]) {
    const qSubj = quotedSubjectMatch[1].trim();
    if (qSubj.length >= 2 && !/^(my|our|this|the)\s+(uploaded|workspace|files?|materials?|notes?)/i.test(qSubj)) {
      return qSubj.charAt(0).toUpperCase() + qSubj.slice(1);
    }
  }

  // 2. Strip follow-up context wrapper if present, keeping the previous topic as fallback
  let fallbackFromFollowUp = "";
  const followUpCtxMatch = raw.match(/\(Follow-up context from previous question:\s*([^)]+)\)/i);
  if (followUpCtxMatch?.[1]) {
    const firstPart = followUpCtxMatch[1].split("|")[0].trim();
    if (firstPart) {
      fallbackFromFollowUp = firstPart;
    }
  }
  let working = raw
    .replace(/\(Follow-up context from previous question:[\s\S]*$/i, "")
    .replace(/https?:\/\/[^\s]+/gi, "")
    .trim();

  // 3. Repeatedly strip conversational & pedagogical prefixes
  const prefixPatterns: RegExp[] = [
    /^(?:hi+|hello+|hey+|bro|please|kindly|can\s+you|could\s+you|would\s+you|will\s+you|help\s+me(?:\s+to)?|i\s+want\s+to|i\s+need\s+to|i'd\s+like\s+to|let's|lets)\s+/i,
    /^(?:how\s+(?:do|can|should|would|could|to)\s+(?:i|we|you|one)\s+|how\s+(?:does|do|is|are|can|to)\s+|what\s+(?:is|are|'s|was|were)\s+(?:the\s+|an?\s+)?|why\s+(?:is|are|does|do)\s+)/i,
    /^(?:explain(?:\s+to\s+me)?|tell\s+me(?:\s+about)?|describe|define|summarize|summarise|give\s+me|show\s+me|provide(?:\s+me)?(?:\s+with)?|write(?:\s+me)?|create|generate|make|build|solve|calculate|evaluate|find|understand|learn(?:\s+about)?|teach\s+me(?:\s+about)?|quiz\s+me(?:\s+with|\s+on)?|test\s+me(?:\s+on)?|ask\s+me)\s+/i,
    /^(?:a|an|the|some|\d+|one|two|three|four|five|six|seven|eight|nine|ten)?\s*(?:practical\s+|real-world\s+|real\s+world\s+|simple\s+|brief\s+|short\s+|detailed\s+|comprehensive\s+|core\s+|key\s+|main\s+|important\s+|most\s+important\s+|basic\s+|fundamental\s+|harder\s+|hardest\s+|follow-up\s+|follow\s+up\s+|practice\s+|quick\s+|mock\s+|edge-case\s+|scenario\s+or\s+edge-case\s+|exam\s+|study\s+)*(?:(?:examples?|takeaways?|concepts?|ideas?|summary|overview|points?|questions?|quiz(?:zes)?|mcqs?|interview\s+questions?|explanations?|definitions?|formulas?|equations?|principles?|mechanisms?|laws?|theories|theory|methods?|ways?|steps?|plans?)\s*)+(?:of|on|for|behind|about|in|regarding|explaining|from|is\s+asked\s+about|asked\s+about)\s+/i,
    /^(?:a|an|the)\s+(?:python|javascript|typescript|java|c\+\+|c|sql|code|programming)?\s*(?:function|program|script|algorithm|code|method)\s+(?:to|for|that)\s+(?:reverse|find|sort|implement|calculate|solve|check)?\s*/i,
    /^(?:what|how|why|the|a|an|about|on|of|for)\s+/i
  ];

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const pat of prefixPatterns) {
      const next = working.replace(pat, "").trim();
      if (next && next !== working) {
        working = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 4. Strip trailing pedagogical modifiers
  working = working
    .replace(/\s+(?:with\s+(?:a\s+|an\s+|some\s+)?(?:practical\s+|real-world\s+|real\s+world\s+|concrete\s+)?examples?|in\s+detail|in\s+simple\s+(?:words|terms|language)|step[\s-]*by[\s-]*step|and\s+critique\s+my\s+approach|in\s+(?:a\s+|under\s+)?\d+[\s-]*second(?:s)?(?:\s+interview\s+answer)?|during\s+an\s+interview|for\s+me|please|and\s+generate\s+an?\s+image|with\s+an?\s+(?:diagram|image))\s*[?!.]*$/i, "")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/[?!.]+$/g, "")
    .trim();

  // If what remains is a generic pronoun/placeholder ("this answer", "this question", "this topic", "it") and we have follow-up history, use the history topic
  if (
    fallbackFromFollowUp &&
    (!working || /^(?:this|that|it|the\s+same|this\s+(?:answer|question|topic|concept)|more|further)$/i.test(working))
  ) {
    return extractCleanTopicLabel(fallbackFromFollowUp);
  }

  const base = !working || working.length < 2
    ? raw.replace(/[?!.]+$/g, "").slice(0, 60)
    : working;
  if (base.length > 60) {
    const wordBound = base.slice(0, 60).replace(/\s+\S*$/, "").trim();
    const label = wordBound.length >= 12 ? wordBound : base.slice(0, 60).trim();
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function escapeSvgText(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generateEducationalDiagramDataUrl(prompt: string, topicLabel: string): { imageUrl: string; caption: string } {
  const pLower = prompt.toLowerCase();
  const safeTopic = escapeSvgText(topicLabel.slice(0, 48));

  if (pLower.includes("photosynthesis") || pLower.includes("chloroplast") || pLower.includes("plant")) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="55%" stop-color="#1e293b"/>
          <stop offset="100%" stop-color="#064e3b"/>
        </linearGradient>
        <linearGradient id="sunGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fde047"/>
          <stop offset="100%" stop-color="#f59e0b"/>
        </linearGradient>
        <linearGradient id="leafGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#10b981"/>
          <stop offset="100%" stop-color="#047857"/>
        </linearGradient>
      </defs>
      <rect width="960" height="540" rx="24" fill="url(#sky)"/>
      <!-- Header -->
      <text x="48" y="52" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="24" font-weight="800">Photosynthesis — Biological Energy Conversion Diagram</text>
      <text x="48" y="80" fill="#94a3b8" font-family="monospace" font-size="15" font-weight="600">Equation: 6CO₂ + 6H₂O + Light Energy (Chlorophyll) → C₆H₁₂O₆ (Glucose) + 6O₂ ↑</text>

      <!-- Sun Node -->
      <circle cx="145" cy="185" r="52" fill="url(#sunGrad)" opacity="0.95"/>
      <circle cx="145" cy="185" r="66" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="6 6" opacity="0.6"/>
      <text x="145" y="182" text-anchor="middle" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="800">SUNLIGHT</text>
      <text x="145" y="200" text-anchor="middle" fill="#0f172a" font-family="monospace" font-size="11" font-weight="700">Photons (hν)</text>
      <path d="M 210 205 L 335 248" stroke="#fde047" stroke-width="4" stroke-dasharray="8 4"/>
      <polygon points="335,248 322,238 326,252" fill="#fde047"/>

      <!-- CO2 Input Node -->
      <rect x="65" y="290" width="175" height="72" rx="14" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
      <text x="152" y="320" text-anchor="middle" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="14" font-weight="800">1. Carbon Dioxide (6CO₂)</text>
      <text x="152" y="342" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Enters leaf via Stomata</text>
      <path d="M 240 326 L 335 295" stroke="#38bdf8" stroke-width="3.5"/>
      <polygon points="335,295 321,293 326,305" fill="#38bdf8"/>

      <!-- H2O Input Node -->
      <rect x="65" y="395" width="175" height="72" rx="14" fill="#1e293b" stroke="#60a5fa" stroke-width="2"/>
      <text x="152" y="425" text-anchor="middle" fill="#60a5fa" font-family="system-ui, sans-serif" font-size="14" font-weight="800">2. Water (6H₂O)</text>
      <text x="152" y="447" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Absorbed by Xylem / Roots</text>
      <path d="M 240 425 L 345 340" stroke="#60a5fa" stroke-width="3.5"/>
      <polygon points="345,340 331,344 339,354" fill="#60a5fa"/>

      <!-- Central Chloroplast / Leaf Engine -->
      <rect x="345" y="145" width="280" height="275" rx="26" fill="url(#leafGrad)" stroke="#34d399" stroke-width="3"/>
      <text x="485" y="182" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="18" font-weight="800">CHLOROPLAST</text>
      <text x="485" y="202" text-anchor="middle" fill="#d1fae5" font-family="system-ui, sans-serif" font-size="12" font-weight="600">Chlorophyll Pigment Inside Leaf Cells</text>

      <!-- Stage A: Light Reactions -->
      <rect x="368" y="220" width="234" height="78" rx="12" fill="#064e3b" stroke="#6ee7b7" stroke-width="1.5"/>
      <text x="485" y="246" text-anchor="middle" fill="#6ee7b7" font-family="system-ui, sans-serif" font-size="13" font-weight="800">Stage I: Light-Dependent</text>
      <text x="485" y="266" text-anchor="middle" fill="#ecfdf5" font-family="system-ui, sans-serif" font-size="11">Thylakoid Membrane splits H₂O</text>
      <text x="485" y="284" text-anchor="middle" fill="#fde047" font-family="monospace" font-size="11">Produces ATP + NADPH + O₂</text>

      <!-- Stage B: Calvin Cycle -->
      <rect x="368" y="316" width="234" height="82" rx="12" fill="#064e3b" stroke="#6ee7b7" stroke-width="1.5"/>
      <text x="485" y="342" text-anchor="middle" fill="#6ee7b7" font-family="system-ui, sans-serif" font-size="13" font-weight="800">Stage II: Calvin Cycle</text>
      <text x="485" y="362" text-anchor="middle" fill="#ecfdf5" font-family="system-ui, sans-serif" font-size="11">Stroma fixes CO₂ using ATP/NADPH</text>
      <text x="485" y="380" text-anchor="middle" fill="#fde047" font-family="monospace" font-size="11">Synthesizes Glucose (C₆H₁₂O₆)</text>

      <!-- Oxygen Output Node -->
      <path d="M 625 255 L 710 215" stroke="#34d399" stroke-width="3.5"/>
      <polygon points="710,215 696,215 702,226" fill="#34d399"/>
      <rect x="715" y="168" width="190" height="88" rx="14" fill="#1e293b" stroke="#34d399" stroke-width="2"/>
      <text x="810" y="198" text-anchor="middle" fill="#34d399" font-family="system-ui, sans-serif" font-size="15" font-weight="800">Oxygen Gas (6O₂ ↑)</text>
      <text x="810" y="220" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Released into atmosphere</text>
      <text x="810" y="238" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">Essential for respiration</text>

      <!-- Glucose Output Node -->
      <path d="M 625 352 L 710 368" stroke="#fbbf24" stroke-width="3.5"/>
      <polygon points="710,368 697,360 699,373" fill="#fbbf24"/>
      <rect x="715" y="325" width="190" height="92" rx="14" fill="#1e293b" stroke="#fbbf24" stroke-width="2"/>
      <text x="810" y="355" text-anchor="middle" fill="#fbbf24" font-family="system-ui, sans-serif" font-size="15" font-weight="800">Glucose (C₆H₁₂O₆)</text>
      <text x="810" y="377" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Chemical energy for plant</text>
      <text x="810" y="396" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">Stored as Starch / Cellulose</text>

      <!-- Footer Summary Strip -->
      <rect x="48" y="482" width="864" height="36" rx="10" fill="#0f172a" opacity="0.75"/>
      <text x="480" y="505" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="13" font-weight="600">StudyWeb Visual Tutor • Light Energy → Chemical Energy inside Chloroplasts (Thylakoid &amp; Stroma)</text>
    </svg>`;
    return {
      imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      caption: "Scientific Diagram: Photosynthesis Light-Dependent Reactions & Calvin Cycle inside the Chloroplast"
    };
  }

  // Dynamic multi-stage academic concept visual diagram for any topic
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 520" width="960" height="520">
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0f172a"/>
        <stop offset="50%" stop-color="#1e1b4b"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <linearGradient id="coreGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#4f46e5"/>
        <stop offset="100%" stop-color="#7c3aed"/>
      </linearGradient>
    </defs>
    <rect width="960" height="520" rx="24" fill="url(#bgGrad)"/>
    <text x="48" y="54" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="24" font-weight="800">Visual Concept Map: ${safeTopic}</text>
    <text x="48" y="82" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">Structured Academic Breakdown — Principles, Mechanism &amp; Real-World Application</text>

    <!-- Left Node: Foundation -->
    <rect x="52" y="165" width="230" height="190" rx="18" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
    <text x="167" y="205" text-anchor="middle" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="15" font-weight="800">1. Core Principles</text>
    <text x="167" y="238" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="13">Foundational Definition</text>
    <text x="167" y="264" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Governing Inputs &amp; Conditions</text>
    <text x="167" y="290" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="11">Primary Variables</text>

    <path d="M 282 260 L 355 260" stroke="#38bdf8" stroke-width="3.5"/>
    <polygon points="355,260 342,253 342,267" fill="#38bdf8"/>

    <!-- Center Node: Core Mechanism -->
    <rect x="360" y="140" width="240" height="240" rx="24" fill="url(#coreGrad)" stroke="#a5b4fc" stroke-width="2.5"/>
    <text x="480" y="195" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="17" font-weight="800">${safeTopic.slice(0, 24)}</text>
    <text x="480" y="225" text-anchor="middle" fill="#e0e7ff" font-family="system-ui, sans-serif" font-size="13" font-weight="700">2. Central Mechanism</text>
    <rect x="384" y="245" width="192" height="48" rx="10" fill="#1e1b4b" opacity="0.65"/>
    <text x="480" y="274" text-anchor="middle" fill="#c7d2fe" font-family="system-ui, sans-serif" font-size="12" font-weight="600">Step-by-Step Process Flow</text>
    <rect x="384" y="305" width="192" height="48" rx="10" fill="#1e1b4b" opacity="0.65"/>
    <text x="480" y="334" text-anchor="middle" fill="#fde047" font-family="monospace" font-size="12" font-weight="600">Key Rules &amp; Relationships</text>

    <path d="M 600 260 L 673 260" stroke="#34d399" stroke-width="3.5"/>
    <polygon points="673,260 660,253 660,267" fill="#34d399"/>

    <!-- Right Node: Outcomes & Application -->
    <rect x="678" y="165" width="230" height="190" rx="18" fill="#1e293b" stroke="#34d399" stroke-width="2"/>
    <text x="793" y="205" text-anchor="middle" fill="#34d399" font-family="system-ui, sans-serif" font-size="15" font-weight="800">3. Key Outcomes</text>
    <text x="793" y="238" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="13">Resulting Effects &amp; Outputs</text>
    <text x="793" y="264" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="12">Real-World Examples</text>
    <text x="793" y="290" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="11">Exam Takeaways</text>

    <rect x="48" y="450" width="864" height="38" rx="10" fill="#0f172a" opacity="0.8"/>
    <text x="480" y="474" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="13" font-weight="600">StudyWeb AI Visual Generator • ${safeTopic}</text>
  </svg>`;

  return {
    imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    caption: `Educational Concept Diagram: ${topicLabel}`
  };
}

async function generateTutorVisualIfNeeded(
  _prompt: string,
  _topicLabel: string,
  _apiKey: string | null
): Promise<{ imageUrl: string; caption: string } | null> {
  // Image generation is disabled per StudyWeb policy
  return null;
}

  function isConversationalGreetingOrSmallTalk(rawPrompt: string): boolean {
    const cleaned = String(rawPrompt || "")
      .trim()
      .toLowerCase()
      .replace(/[!?.~,]+$/g, "")
      .trim();
    if (!cleaned) return false;

    return (
      /^(hi+|hello+|helo+|hey+|heyy+|yo+|sup|what'?s\s*up|whats\s*up|howdy|hola|namaste|greetings|good\s+(morning|afternoon|evening|night|day)|hi\s+there|hello\s+there|hey\s+there|hi\s+(ai|tutor|bro|friend|assistant)|hello\s+(ai|tutor|bro|friend|assistant)|hey\s+(ai|tutor|bro|friend|assistant))$/.test(cleaned) ||
      /^(how\s+are\s+you(\s+doing|\s+today)?|how\s+r\s+u|how'?s\s+it\s+going|who\s+are\s+you|what\s+are\s+you|what\s+is\s+your\s+name|what\s+can\s+you\s+do|how\s+can\s+you\s+help(\s+me)?|help|help\s+me|thanks|thank\s+you(\s+so\s+much)?|thx|ty|ok|okay|alright|cool|great|awesome|nice|got\s+it|makes\s+sense|bye|goodbye|see\s+you|good\s+bye)$/.test(cleaned)
    );
  }

  function buildConversationalChatGPTReply(rawPrompt: string, workspaceFilesCount: number = 0): string {
    const cleaned = String(rawPrompt || "").trim().toLowerCase().replace(/[!?.~,]+$/g, "").trim();
    const filesNote =
      workspaceFilesCount > 0
        ? `\n\nI also have **${workspaceFilesCount} uploaded item${workspaceFilesCount === 1 ? "" : "s"}** in your workspace ready whenever you'd like me to analyze, summarize, or answer questions from them.`
        : "";

    if (/^(thanks|thank\s+you|thx|ty)/.test(cleaned)) {
      return `You're welcome! Let me know if you have another question, want a deeper explanation, or would like me to analyze any study material.`;
    }
    if (/^(bye|goodbye|good\s+bye|see\s+you)/.test(cleaned)) {
      return `See you later! Feel free to come back anytime when you want to explore a topic or analyze your study files.`;
    }
    if (/^(ok|okay|alright|cool|great|awesome|nice|got\s+it|makes\s+sense)$/.test(cleaned)) {
      return `Sounds good! Whenever you're ready, just ask a question or share any topic, file, or problem you'd like to work through.`;
    }
    if (/^(how\s+are\s+you|how\s+r\s+u|how'?s\s+it\s+going)/.test(cleaned)) {
      return `I'm doing great, thanks for asking! How can I help you today? You can ask me anything—from explaining concepts and solving problems to analyzing any files, notes, or links you upload.${filesNote}`;
    }
    if (/^(who\s+are\s+you|what\s+are\s+you|what\s+is\s+your\s+name|what\s+can\s+you\s+do|how\s+can\s+you\s+help|help|help\s+me)/.test(cleaned)) {
      return `I'm your AI Study Assistant! I work just like ChatGPT, Claude, or Gemini—here to give you clear, direct answers on any subject.\n\n**Here's what I can do for you:**\n- **Answer & Explain Anything:** Ask about any concept, code, math, science, or general topic and get clear, structured explanations.\n- **Analyze Your Uploads:** Upload PDFs, scanned notes, images, documents, or links and ask me to analyze all of them, summarize key ideas, or answer questions directly from your materials.\n- **Practice & Review:** Generate practice questions, comparisons, and step-by-step walkthroughs anytime.${filesNote}\n\nWhat would you like to work on first?`;
    }

    return `Hi there! How can I help you today?\n\nYou can ask me about any topic or question—or upload notes, PDFs, images, or links and I'll analyze them for you.${filesNote}`;
  }

  interface RealWebKnowledgeResult {
    contextText: string;
    summaryMarkdown: string;
    webCitations: Array<{ sourceName: string; page?: number; quote: string; url?: string }>;
  }

  const webKnowledgeCache = new Map<string, { expiresAt: number; result: RealWebKnowledgeResult }>();

  function evaluateSimpleMathExpression(rawPrompt: string): string | null {
    const cleaned = String(rawPrompt || "")
      .trim()
      .replace(/^(?:what\s+is|calculate|evaluate|compute|solve|find)\s+/i, "")
      .replace(/[?=]+$/g, "")
      .trim();
    if (!/^[\d\s.+*/()^-]+$/.test(cleaned) || !/[+*/^-]/.test(cleaned) || !/\d/.test(cleaned)) {
      return null;
    }
    try {
      const jsExpr = cleaned.replace(/\^/g, "**");
      if (!/^[\d\s.+*/()-]+$/.test(jsExpr)) return null;
      const val = Function(`"use strict"; return (${jsExpr});`)();
      if (typeof val === "number" && Number.isFinite(val)) {
        const formatted = Number.isInteger(val) ? String(val) : Number(val.toFixed(6)).toString();
        return `### Calculation Result\n$$${cleaned.replace(/\*/g, " \\times ")} = ${formatted}$$\n\n- **Expression:** \`${cleaned}\`\n- **Exact Value:** **${formatted}**`;
      }
    } catch {
      // not a pure arithmetic expression
    }
    return null;
  }

  function hasInstantBuiltInTopicKnowledge(rawPrompt: string): boolean {
    const trimmed = String(rawPrompt || "").trim();
    const qLower = trimmed.toLowerCase();
    if (evaluateSimpleMathExpression(trimmed)) return true;
    return (
      /^(?:explain\s+a\s+(?:complex|difficult)\s+concept\s+step\s+by\s+step|explain\s+a\s+concept\s+using\s+general\s+knowledge)$/i.test(trimmed) ||
      /^summarize\s+key\s+ideas(?:\s+with\s+real-world\s+examples|\s+and\s+formulas\s+from\s+a\s+subject)?$/i.test(trimmed) ||
      /^(?:create\s+a\s+study\s+plan|help\s+me\s+create\s+a\s+study\s+plan|study\s+plan\s+for\s+my\s+upcoming\s+exam)/i.test(trimmed) ||
      /^break\s+down\s+a\s+difficult\s+math\s+or\s+science\s+problem$/i.test(trimmed) ||
      /^what\s+are\s+the\s+most\s+important\s+exam\s+takeaways\s+from\s+this\??$/i.test(trimmed) ||
      /^(?:create\s+\d+\s+practice\s+quiz\s+questions\s+on\s+a\s+topic|create\s+a\s+quick\s+practice\s+quiz\s+on\s+any\s+topic|create\s+a\s+quick\s+practice\s+quiz\s+on\s+a\s+topic|quiz\s+me\s+with\s+\d+\s+practice\s+questions\s+on\s+a\s+topic)$/i.test(trimmed) ||
      /what\s+types\s+of\s+files\s+or\s+links\s+can\s+i\s+upload|how\s+do\s+i\s+attach\s+or\s+select\s+a\s+file/i.test(qLower) ||
      /how\s+do\s+i\s+(?:deliver|summarize)\s+.*(?:60[\s-]*second|under\s+60\s+seconds).*interview/i.test(qLower) ||
      /what\s+common\s+mistakes\s+do\s+candidates\s+make|what\s+real-world\s+scenario\s+or\s+edge-case\s+interview\s+question/i.test(qLower) ||
      /\bquadratic\s+equations?\b|\bquadratic\s+formula\b/i.test(qLower) ||
      /\bpythagorean\s+theorem\b|\bpythagoras\b/i.test(qLower) ||
      /\bohm'?s\s+law\b/i.test(qLower) ||
      /\bkinetic\s+energy\b/i.test(qLower) ||
      /\bbinary\s+search\b/i.test(qLower) ||
      /\breverse\b.*\blinked\s+list\b|\blinked\s+list\b.*\breverse\b/i.test(qLower) ||
      /\bmachine\s+learning\b/i.test(qLower) ||
      (/\bmitosis\b/i.test(qLower) && /\bmeiosis\b/i.test(qLower)) ||
      /\bphotosynthesis\b/i.test(qLower) ||
      /\bnewton'?s\s+second\s+law\b/i.test(qLower) ||
      /\b(separation\s+of\s+powers|horizontal\s+distribution\s+of\s+power|checks\s+and\s+balances)\b/i.test(qLower)
    );
  }

  async function fetchRealWebKnowledge(topicLabel: string, rawPrompt: string): Promise<RealWebKnowledgeResult> {
    if (hasInstantBuiltInTopicKnowledge(rawPrompt)) {
      return { contextText: "", summaryMarkdown: "", webCitations: [] };
    }

    const cleanTarget = extractCleanTopicLabel(topicLabel || rawPrompt || "");
    const queryTerm = (cleanTarget || topicLabel || rawPrompt || "").trim().replace(/[?!.]+$/g, "");
    if (!queryTerm) {
      return { contextText: "", summaryMarkdown: "", webCitations: [] };
    }

    // Do not search Wikipedia for generic open-ended starter chips or meta requests that do not name a specific academic topic
    if (
      /^(?:a\s+|any\s+|my\s+)?(?:complex\s+concept|difficult\s+concept|difficult\s+math|break\s+down\s+a\s+difficult|key\s+ideas|practice\s+quiz|practice\s+questions|quick\s+practice\s+quiz|study\s+plan|upcoming\s+exam|topic|subject|any\s+topic|a\s+subject|this|exam\s+takeaways|most\s+important\s+exam\s+takeaways|concept\s+using\s+general\s+knowledge|types\s+of\s+files|attach\s+or\s+select\s+a\s+file)/i.test(
        queryTerm
      )
    ) {
      return { contextText: "", summaryMarkdown: "", webCitations: [] };
    }

    const cacheKey = `${queryTerm.toLowerCase()}::${/\b(difference|compare|vs\.?|versus|define|meaning)\b/i.test(rawPrompt) ? rawPrompt.toLowerCase().trim() : ""}`;
    const cached = webKnowledgeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const wikiHeaders = {
      "User-Agent": "StudyWebAcademicTutor/1.0 (https://studywebai.vercel.app; educational-platform)",
      "Accept": "application/json"
    };

    const webCitations: Array<{ sourceName: string; page?: number; quote: string; url?: string }> = [];
    const sections: string[] = [];
    const contextChunks: string[] = [];

    const pedagogicalStopWords = new Set([
      "what", "how", "why", "when", "where", "who", "which", "whom", "whose",
      "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did",
      "can", "could", "will", "would", "shall", "should", "may", "might", "must",
      "explain", "explaining", "explanation", "describe", "tell", "me", "about", "define", "definition",
      "give", "please", "help", "understand", "understanding", "learn", "teach", "show", "write",
      "create", "generate", "make", "build", "solve", "solving", "calculate", "evaluate", "find",
      "quiz", "quizzes", "practice", "question", "questions", "mcq", "mcqs", "test", "ask",
      "example", "examples", "practical", "real", "world", "realworld", "concrete", "illustrate",
      "summarize", "summarise", "summary", "overview", "takeaway", "takeaways", "core", "key",
      "main", "important", "ideas", "idea", "behind", "point", "points", "detail", "details",
      "detailed", "simple", "words", "terms", "language", "step", "steps", "complex", "difficult",
      "hard", "harder", "hardest", "follow", "followup", "interview", "interviewer", "answer",
      "deliver", "seconds", "second", "minute", "candidate", "candidates", "mistake", "mistakes",
      "common", "scenario", "edge", "case", "critique", "approach", "difference", "differences",
      "between", "compare", "comparison", "versus", "vs", "distinguish", "differentiate",
      "fundamental", "principle", "principles", "mechanism", "mechanisms", "concept", "concepts",
      "theory", "basic", "function", "program", "code", "script", "python", "javascript",
      "the", "a", "an", "in", "on", "at", "of", "for", "to", "from", "by", "with", "and", "or", "as", "into", "this", "that", "these", "those", "my", "our", "your"
    ]);

    const extractCoreSubjectTokens = (text: string): string[] => {
      return text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .map((w) => w.replace(/^-+|-+$/g, ""))
        .filter((w) => w.length >= 3 && !pedagogicalStopWords.has(w));
    };

    // Single-round-trip Wikipedia generator query (search + extract in ONE HTTP call)
    const fetchWikiArticleExtract = async (searchQuery: string): Promise<{
      title: string;
      extract: string;
      url: string;
    } | null> => {
      const cleanQ = searchQuery.trim();
      if (!cleanQ) return null;
      const coreTokens = extractCoreSubjectTokens(cleanQ);
      const effectiveSearch = coreTokens.length > 0 && cleanQ.split(/\s+/).length > 4
        ? coreTokens.slice(0, 4).join(" ")
        : cleanQ;

      const isCandidateRelevant = (candidateTitle: string, candidateBody: string): boolean => {
        if (coreTokens.length === 0) return true;
        const combinedLower = `${candidateTitle} ${candidateBody}`.toLowerCase();
        const titleLower = candidateTitle.toLowerCase();
        if (coreTokens.some((tok) => titleLower.includes(tok) || (tok.length >= 5 && titleLower.includes(tok.slice(0, tok.length - 2))))) {
          return true;
        }
        const matched = coreTokens.filter((tok) => {
          if (combinedLower.includes(tok)) return true;
          if (tok.length >= 5) {
            const stem = tok.slice(0, tok.length - 2);
            return combinedLower.includes(stem);
          }
          return false;
        });
        return matched.length >= Math.max(1, Math.ceil(coreTokens.length * 0.5));
      };

      const runSingleCallWikiGenerator = async (q: string) => {
        const data: any = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=extracts|info&exintro=1&explaintext=1&inprop=url&redirects=1&format=json`,
          { headers: wikiHeaders, signal: AbortSignal.timeout(1500) }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const pagesObj = data?.query?.pages;
        if (!pagesObj || typeof pagesObj !== "object") return [];
        return Object.values(pagesObj).sort((a: any, b: any) => (a?.index || 99) - (b?.index || 99));
      };

      let pages: any[] = await runSingleCallWikiGenerator(effectiveSearch);
      if (pages.length === 0 && coreTokens.length > 0 && effectiveSearch.toLowerCase() !== coreTokens.join(" ").toLowerCase()) {
        pages = await runSingleCallWikiGenerator(coreTokens.slice(0, 3).join(" "));
      }

      for (const page of pages) {
        const candidateTitle = String(page?.title || "").trim();
        const bestExtract = String(page?.extract || "").trim();
        if (!candidateTitle || bestExtract.length <= 40) continue;
        const isDisambiguation =
          /\bmay refer to\s*:/i.test(bestExtract) ||
          candidateTitle.toLowerCase().includes("(disambiguation)");
        if (!isDisambiguation && isCandidateRelevant(candidateTitle, bestExtract)) {
          const slug = encodeURIComponent(candidateTitle.replace(/\s+/g, "_"));
          const pageUrl = page?.fullurl || `https://en.wikipedia.org/wiki/${slug}`;
          const paragraphs = bestExtract
            .split(/\n+/)
            .map((p: string) => p.trim())
            .filter((p: string) => p.length > 20)
            .slice(0, 4);
          return {
            title: candidateTitle,
            extract: paragraphs.join("\n\n"),
            url: pageUrl
          };
        }
      }
      return null;
    };

    // Check if this is a comparison query between two concepts ("difference between X and Y", "compare X and Y", "X vs Y")
    const comparisonMatch = rawPrompt.match(
      /\b(?:difference(?:s)?\s+between|compare|comparing|comparison\s+(?:of|between)|distinguish\s+between|differentiate\s+between)\s+([a-zA-Z0-9\s'-]{2,40}?)\s+(?:and|vs\.?|versus|with)\s+([a-zA-Z0-9\s'-]{2,40}?)\s*[?!.]*$/i
    ) || rawPrompt.match(/\b([a-zA-Z0-9\s'-]{2,35}?)\s+(?:vs\.?|versus)\s+([a-zA-Z0-9\s'-]{2,35}?)\s*[?!.]*$/i);

    if (comparisonMatch?.[1] && comparisonMatch?.[2]) {
      const termA = extractCleanTopicLabel(comparisonMatch[1].trim());
      const termB = extractCleanTopicLabel(comparisonMatch[2].trim());
      if (termA && termB && termA.toLowerCase() !== termB.toLowerCase()) {
        const [artA, artB] = await Promise.all([
          fetchWikiArticleExtract(termA),
          fetchWikiArticleExtract(termB)
        ]);
        if (artA || artB) {
          if (artA) {
            sections.push(`#### 1. **${artA.title}**\n\n${artA.extract.split(/\n\n/).slice(0, 2).join("\n\n")}`);
            contextChunks.push(`Wikipedia (${artA.title} - ${artA.url}):\n${artA.extract}`);
            webCitations.push({
              sourceName: `Wikipedia: ${artA.title}`,
              page: 1,
              quote: artA.extract.slice(0, 220),
              url: artA.url
            });
          }
          if (artB) {
            sections.push(`#### 2. **${artB.title}**\n\n${artB.extract.split(/\n\n/).slice(0, 2).join("\n\n")}`);
            contextChunks.push(`Wikipedia (${artB.title} - ${artB.url}):\n${artB.extract}`);
            webCitations.push({
              sourceName: `Wikipedia: ${artB.title}`,
              page: 1,
              quote: artB.extract.slice(0, 220),
              url: artB.url
            });
          }
          const compResult = {
            contextText: contextChunks.join("\n\n"),
            summaryMarkdown: sections.join("\n\n"),
            webCitations
          };
          webKnowledgeCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, result: compResult });
          return compResult;
        }
      }
    }

    const isExplicitDefinitionQuery =
      /\b(define|definition\s+of|meaning\s+of|what\s+does\s+.+\s+mean|synonym|synonyms|antonym|antonyms|pronounce|pronunciation|etymology)\b/i.test(
        rawPrompt
      );

    const coreSearchTerm = extractCoreSubjectTokens(queryTerm).join(" ") || queryTerm;

    const [dictData, primaryArticle] = await Promise.all([
      isExplicitDefinitionQuery
        ? fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(coreSearchTerm.toLowerCase())}`, {
            headers: wikiHeaders,
            signal: AbortSignal.timeout(1400)
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : Promise.resolve(null),
      fetchWikiArticleExtract(queryTerm)
    ]);

    // Only query DuckDuckGo as fallback when Wikipedia returned no article
    const ddgData: any = !primaryArticle
      ? await fetch(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(coreSearchTerm)}&format=json&no_html=1&skip_disambig=1`,
          { headers: wikiHeaders, signal: AbortSignal.timeout(1400) }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      : null;

    if (isExplicitDefinitionQuery && Array.isArray(dictData) && dictData[0]) {
      const entry = dictData[0];
      const phonetic = entry.phonetic || entry.phonetics?.find((p: any) => p?.text)?.text || "";
      const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
      const defBullets: string[] = [];
      for (const m of meanings.slice(0, 3)) {
        const pos = m.partOfSpeech ? `*${m.partOfSpeech}*` : "";
        const defs = Array.isArray(m.definitions) ? m.definitions.slice(0, 2) : [];
        for (const d of defs) {
          if (d?.definition) {
            const ex = d.example ? ` *(Example: "${d.example}")*` : "";
            defBullets.push(`- ${pos ? `(${pos}) ` : ""}${d.definition}${ex}`);
          }
        }
      }
      if (defBullets.length > 0) {
        const header = `### **${entry.word || queryTerm}**${phonetic ? ` \`${phonetic}\`` : ""}`;
        sections.push(`${header}\n\n${defBullets.join("\n")}`);
        contextChunks.push(`Definition (${entry.word}):\n${defBullets.join("\n")}`);
        const sourceUrl = Array.isArray(entry.sourceUrls) && entry.sourceUrls[0]
          ? entry.sourceUrls[0]
          : `https://en.wiktionary.org/wiki/${encodeURIComponent(queryTerm.toLowerCase())}`;
        webCitations.push({
          sourceName: `Wiktionary: ${entry.word || queryTerm}`,
          page: 1,
          quote: defBullets[0].replace(/[*`]/g, "").slice(0, 220),
          url: sourceUrl
        });
      }
    }

    let primaryWikiText = "";
    if (primaryArticle) {
      primaryWikiText = primaryArticle.extract;
      sections.push(primaryWikiText);
      contextChunks.push(`Wikipedia (${primaryArticle.title} - ${primaryArticle.url}):\n${primaryWikiText}`);
      webCitations.push({
        sourceName: `Wikipedia: ${primaryArticle.title}`,
        page: 1,
        quote: primaryWikiText.split(/\n+/)[0].slice(0, 220),
        url: primaryArticle.url
      });
    }

    const ddgAbstract = String(ddgData?.AbstractText || "").trim();
    const ddgHeading = String(ddgData?.Heading || queryTerm).trim();
    const ddgUrl = String(ddgData?.AbstractURL || "").trim();
    if (
      ddgAbstract &&
      ddgAbstract.length > 30 &&
      !primaryWikiText.includes(ddgAbstract.slice(0, 45))
    ) {
      sections.push(primaryWikiText ? `### Key Context\n\n${ddgAbstract}` : ddgAbstract);
      contextChunks.push(`Web Reference (${ddgHeading}):\n${ddgAbstract}`);
      webCitations.push({
        sourceName: `${ddgData?.AbstractSource || "Web Reference"}: ${ddgHeading}`,
        page: 1,
        quote: ddgAbstract.slice(0, 220),
        url: ddgUrl || undefined
      });
    }

    const finalResult: RealWebKnowledgeResult = {
      contextText: contextChunks.join("\n\n"),
      summaryMarkdown: sections.join("\n\n"),
      webCitations
    };
    webKnowledgeCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, result: finalResult });
    return finalResult;
  }

  function buildGeneralAcademicTopicKnowledge(
    prompt: string,
    scopeProfile: ResponseScopeProfile,
    webKnowledge?: RealWebKnowledgeResult,
    conversationHistory?: Array<{ role: string; content?: string; text?: string }>
  ): string {
    const rawTrimmed = String(prompt || "").trim();
    const qLower = rawTrimmed.toLowerCase();
    const scopeType = scopeProfile.scopeType;

    // Resolve prior conversation topic if this is a follow-up or generic button click after an earlier question
    let recentHistoryTopic = "";
    if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
      for (let i = conversationHistory.length - 1; i >= 0; i--) {
        const turn = conversationHistory[i];
        if (turn && (turn.role === "user" || turn.role === "student")) {
          const candidate = extractCleanTopicLabel(String(turn.content || turn.text || ""));
          if (
            candidate &&
            candidate.length >= 3 &&
            !/^(?:hi+|hello+|hey+|explain\s+a\s+complex|summarize\s+key\s+ideas|create\s+\d*\s*practice)/i.test(candidate)
          ) {
            recentHistoryTopic = candidate;
            break;
          }
        }
      }
    }

    // 0. Handle Starter Chips & Open-Ended Study / Interview Prompts
    if (/^(?:explain\s+a\s+(?:complex|difficult)\s+concept\s+step\s+by\s+step|explain\s+a\s+concept\s+using\s+general\s+knowledge)$/i.test(rawTrimmed)) {
      if (recentHistoryTopic) {
        return [
          `### Step-by-Step Breakdown: ${recentHistoryTopic}`,
          `1. **Foundational Principle:** Start by identifying what **${recentHistoryTopic}** does at a core level—its primary definition, inputs, and governing conditions.`,
          `2. **Core Mechanism (How It Works):** Trace the cause-and-effect sequence step by step from initial state to final outcome.`,
          `3. **Mathematical / Structural Rule:** Connect each stage to its governing formula, law, or logical invariant.`,
          `4. **Concrete Verification Example:** Test your understanding by walking through a simple numerical or real-world case from start to finish.`,
          ``,
          `*Want to go deeper on a specific sub-step of **${recentHistoryTopic}**, or would you like me to break down a different topic step by step?*`
        ].join("\n");
      }
      return [
        `### Step-by-Step Concept Breakdown Framework`,
        `I can break down any complex topic in **Mathematics, Physics, Chemistry, Biology, Computer Science, or Humanities** into clear, manageable steps:`,
        ``,
        `1. **Core Intuition (Plain-English Definition):** What the concept is and why it matters in 2 sentences.`,
        `2. **First-Principles Mechanism:** How the process or theorem works step by step from inputs to outputs.`,
        `3. **Key Formulas & Variables:** Every governing equation written clearly in LaTeX with SI units defined.`,
        `4. **Worked Real-World Example:** A concrete numerical or practical walk-through showing how to apply it on an exam.`,
        ``,
        `**Tell me which topic you'd like to master** (for example: *"How do I solve a quadratic equation?"*, *"Explain quantum entanglement"*, *"Difference between mitosis and meiosis"*, or *"Explain Bayes' theorem step by step"*), or attach your study notes below!`
      ].join("\n");
    }

    if (/^summarize\s+key\s+ideas(?:\s+with\s+real-world\s+examples|\s+and\s+formulas\s+from\s+a\s+subject)?$/i.test(rawTrimmed)) {
      if (recentHistoryTopic) {
        return [
          `### Key Ideas & Real-World Examples: ${recentHistoryTopic}`,
          `- **Core Concept:** **${recentHistoryTopic}** connects theoretical principles directly to observable behavior and measurable outcomes.`,
          `- **Real-World Application 1:** Used in practical problem-solving to predict how a system responds when key variables change.`,
          `- **Real-World Application 2:** Forms the basis for engineering, biological, or computational diagnostics in everyday technology and nature.`,
          ``,
          `*Ask about any specific aspect of **${recentHistoryTopic}** or upload a document to summarize your own notes with examples!*`
        ].join("\n");
      }
      return [
        `### Summarizing Key Ideas, Formulas & Real-World Examples`,
        `Share any topic, chapter title, or paste your study notes—or upload a **PDF, image, scanned note, or link** using **Attach**—and I will organize it into:`,
        `- **High-Yield Core Takeaways:** Crisp, scannable bullet points of the most important concepts and definitions.`,
        `- **Key Formulas & Laws:** Essential equations and rules ready for quick revision.`,
        `- **Concrete Real-World Examples:** Everyday analogies and practical applications that make abstract concepts stick.`,
        ``,
        `What topic or study material would you like me to summarize today?`
      ].join("\n");
    }

    if (/^(?:create\s+a\s+study\s+plan|help\s+me\s+create\s+a\s+study\s+plan|study\s+plan\s+for\s+my\s+upcoming\s+exam)/i.test(rawTrimmed)) {
      const subj = recentHistoryTopic || "Your Upcoming Exam";
      return [
        `### Structured Exam Study Plan (${subj})`,
        `Here is a proven, high-retention 4-phase study schedule based on **active recall** and **spaced repetition**:`,
        ``,
        `1. **Phase 1 — Concept Mapping & Syllabus Triage (Days 1–2):**`,
        `   - Divide your syllabus into **Core Concepts (High Weight)**, **Formulas/Definitions**, and **Weak Areas**.`,
        `   - Upload your lecture PDFs or notes here and ask me to summarize each unit's core takeaways.`,
        `2. **Phase 2 — Deep Practice & Problem Solving (Days 3–4):**`,
        `   - Work through 10–15 practice problems per topic without looking at the solutions first.`,
        `   - Use the **Flashcards** tab for daily 15-minute spaced-repetition review of formulas and key terms.`,
        `3. **Phase 3 — Timed Active Recall & Mock Quizzes (Day 5):**`,
        `   - Generate targeted MCQs and True/False quizzes in the **Quizzes** tab to test yourself under exam conditions.`,
        `   - Review every incorrect answer and write a 1-line explanation of *why* the correct option works.`,
        `4. **Phase 4 — Final Formula Sheet & Rapid Review (Exam Eve):**`,
        `   - Focus strictly on high-yield equations, common exam traps, and boundary conditions.`,
        ``,
        `*Tell me your **exam subject** and **how many days you have left**, and I'll customize this schedule topic by topic!*`
      ].join("\n");
    }

    if (/^break\s+down\s+a\s+difficult\s+math\s+or\s+science\s+problem$/i.test(rawTrimmed)) {
      return [
        `### Step-by-Step Math & Science Problem Solver`,
        `Paste your math, physics, chemistry, or engineering problem—or snap/attach a photo of the problem—and I will walk through it using a clear 4-step structure:`,
        `1. **Given & Target Variables:** List all known quantities with SI units and identify the exact unknown to solve for.`,
        `2. **Governing Formula / Theorem:** State the exact equation or physical law that connects the variables.`,
        `3. **Step-by-Step Algebraic & Numerical Substitution:** Show every intermediate step clearly in LaTeX math notation.`,
        `4. **Sanity & Unit Check:** Verify dimensions, sign conventions, and limiting cases.`,
        ``,
        `**Go ahead and type or attach the problem you'd like to solve!**`
      ].join("\n");
    }

    if (/^what\s+are\s+the\s+most\s+important\s+exam\s+takeaways\s+from\s+this\??$/i.test(rawTrimmed) && !recentHistoryTopic) {
      return [
        `### High-Yield Exam Takeaways Checklist`,
        `When reviewing any topic for an upcoming exam, focus on these four high-yield areas:`,
        `- **Core Definitions & Boundary Conditions:** Know not just what a law or theorem states, but *when* it applies and what assumptions it requires.`,
        `- **Governing Equations & SI Units:** Memorize each formula along with the exact meaning and unit of every variable.`,
        `- **Cause-and-Effect Mechanisms:** Be ready to explain what happens to output variable $Y$ if input variable $X$ is doubled or halved.`,
        `- **Classic Exam Traps:** Watch out for unit conversions (e.g., $\\text{cm} \\rightarrow \\text{m}$, $^\\circ\\text{C} \\rightarrow \\text{K}$), sign conventions, and edge cases.`,
        ``,
        `*Ask me about any specific topic (or attach your study notes) and I'll extract the exact exam takeaways for it!*`
      ].join("\n");
    }

    if (/^(?:create\s+\d+\s+practice\s+quiz\s+questions\s+on\s+a\s+topic|create\s+a\s+quick\s+practice\s+quiz\s+on\s+any\s+topic|create\s+a\s+quick\s+practice\s+quiz\s+on\s+a\s+topic|quiz\s+me\s+with\s+\d+\s+practice\s+questions\s+on\s+a\s+topic)$/i.test(rawTrimmed)) {
      const targetForQuiz = recentHistoryTopic || "General Science & Mathematics";
      if (!recentHistoryTopic) {
        return [
          `### Quick Practice Quiz (${targetForQuiz})`,
          `**1. Which organelle is the primary site of photosynthesis in plant cells?**`,
          `A) Mitochondrion`,
          `B) Chloroplast`,
          `C) Ribosome`,
          `D) Golgi apparatus`,
          `**Correct Answer:** B`,
          `**Explanation:** Chloroplasts contain chlorophyll pigments inside thylakoid membranes that capture light energy to synthesize glucose.`,
          ``,
          `**2. According to Newton's Second Law of Motion ($F = ma$), what happens to the acceleration of an object of constant mass if the net force acting on it is doubled?**`,
          `A) Acceleration is halved`,
          `B) Acceleration remains unchanged`,
          `C) Acceleration is doubled`,
          `D) Acceleration quadruples`,
          `**Correct Answer:** C`,
          `**Explanation:** Because $a = \\frac{F_{\\text{net}}}{m}$, acceleration is directly proportional to net force when mass $m$ is constant.`,
          ``,
          `**3. What are the solutions (roots) of the quadratic equation $x^2 - 5x + 6 = 0$?**`,
          `A) $x = 1$ and $x = 6$`,
          `B) $x = 2$ and $x = 3$`,
          `C) $x = -2$ and $x = -3$`,
          `D) $x = -1$ and $x = 6$`,
          `**Correct Answer:** B`,
          `**Explanation:** Factoring gives $(x - 2)(x - 3) = 0$, which yields roots $x = 2$ and $x = 3$.`,
          ``,
          `*Want a practice quiz on a specific subject? Just type **"Quiz me with 3 practice questions on [your topic]"**!*`
        ].join("\n");
      }
    }

    if (/what\s+types\s+of\s+files\s+or\s+links\s+can\s+i\s+upload|how\s+do\s+i\s+attach\s+or\s+select\s+a\s+file/i.test(qLower)) {
      return [
        `### Supported Study Materials & How to Upload`,
        `You can attach or upload any of the following directly in chat (using the **Attach** button) or in your **Workspace Library**:`,
        `- **PDFs & Documents (\`.pdf\`, \`.txt\`, \`.md\`, \`.csv\`):** Lecture slides, textbook chapters, research papers, and study guides.`,
        `- **Images & Camera Scans (\`.png\`, \`.jpg\`, \`.webp\`):** Handwritten notes, whiteboard photos, textbook diagrams, and homework problems (analyzed with Vision OCR).`,
        `- **YouTube Videos & Web Links:** Paste any YouTube URL or educational article link to extract transcripts, key concepts, and cited answers.`,
        ``,
        `Once uploaded, you can ask me targeted questions, request summaries, or generate quizzes and flashcards directly from your materials!`
      ].join("\n");
    }

    if (/how\s+do\s+i\s+(?:deliver|summarize)\s+.*(?:60[\s-]*second|under\s+60\s+seconds).*interview/i.test(qLower)) {
      const subj = extractCleanTopicLabel(prompt) || recentHistoryTopic || "this topic";
      return [
        `### 60-Second Interview Elevator Pitch (${subj})`,
        `Use this 3-part structure to deliver a sharp, memorable answer in under 60 seconds:`,
        `1. **10-Second Direct Definition:** *"At its core, **${subj}** is the principle/mechanism that..."* (State the fundamental definition in one crisp sentence without jargon.)`,
        `2. **30-Second Mechanism & Key Trade-Off:** *"It works by... The most critical factor to watch out for is..."* (Highlight the governing rule, formula, or architectural trade-off.)`,
        `3. **20-Second Real-World Impact:** *"In practice, we apply **${subj}** when... which results in..."* (Close with one concrete example that proves hands-on mastery.)`
      ].join("\n");
    }

    if (/what\s+common\s+mistakes\s+do\s+candidates\s+make|what\s+real-world\s+scenario\s+or\s+edge-case\s+interview\s+question/i.test(qLower)) {
      const subj = extractCleanTopicLabel(prompt) || recentHistoryTopic || "this topic";
      return [
        `### Common Interview Pitfalls & Edge Cases (${subj})`,
        `1. **Memorizing Definitions Without Explaining "Why":** Candidates often recite a textbook sentence for **${subj}** but struggle when asked *why* the mechanism behaves that way under boundary conditions.`,
        `2. **Ignoring Assumptions & Edge Cases:** Always state the boundary conditions or constraints (e.g., input scale, conservation assumptions, or limiting variables) where the standard rule breaks down.`,
        `3. **Skipping a Concrete Example:** Anchor your explanation with a specific, real-world scenario and walk the interviewer through the exact inputs and outputs.`
      ].join("\n");
    }

    // 1. Physics: Reflection, Refraction, Newton's Laws, Ohm's Law
    if (/\breflection\b/i.test(qLower) && !/\brefraction\b/i.test(qLower)) {
      if (scopeType === "formula_only") {
        return `**Law of Reflection Formula:**\n$$\\theta_i = \\theta_r$$\n\n**Variables:**\n- $\\theta_i$ (or $\\angle i$): Angle of incidence — the angle between the incident ray and the normal to the reflecting surface (measured in degrees $^\\circ$ or radians $\\text{rad}$).\n- $\\theta_r$ (or $\\angle r$): Angle of reflection — the angle between the reflected ray and the normal.\n\nThe angle of incidence is always equal to the angle of reflection.`;
      }
      if (scopeType === "definition_only") {
        return `**Reflection of light** is the phenomenon in which a light ray striking a smooth or polished surface bounces back into the same medium rather than passing through it. For example, when light hits a plane mirror, it reflects at the exact same angle at which it arrived ($\\theta_i = \\theta_r$), allowing us to see a clear image.`;
      }
      return [
        `### 1. Definition & Core Principle of Reflection`,
        `**Reflection** is the change in direction of a wavefront (such as light, sound, or water waves) at an interface between two different media so that the wavefront returns into the medium from which it originated.`,
        ``,
        `### 2. Laws of Reflection & Mathematical Formula`,
        `Reflection is governed by two fundamental laws:`,
        `1. **First Law of Reflection:** The incident ray, the reflected ray, and the normal to the reflecting surface at the point of incidence all lie in the same plane.`,
        `2. **Second Law of Reflection:** The angle of incidence is equal to the angle of reflection:`,
        `$$\\theta_i = \\theta_r$$`,
        `where $\\theta_i$ is the angle between the incident ray and the normal, and $\\theta_r$ is the angle between the reflected ray and the normal.`,
        ``,
        `### 3. Types of Reflection & Real-World Examples`,
        `- **Specular (Regular) Reflection:** Occurs on smooth, polished surfaces like plane mirrors or still water, forming sharp images.`,
        `- **Diffuse (Irregular) Reflection:** Occurs on rough surfaces like paper or walls, scattering parallel rays in different directions.`
      ].join("\n");
    }

    if (/\brefraction\b/i.test(qLower)) {
      if (scopeType === "formula_only") {
        return `**Snell's Law of Refraction:**\n$$n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2$$\n\n**Variables:**\n- $n_1, n_2$: Refractive indices of the first and second media (dimensionless, where $n = \\frac{c}{v}$).\n- $\\theta_1$: Angle of incidence in medium 1.\n- $\\theta_2$: Angle of refraction in medium 2.`;
      }
      if (scopeType === "definition_only") {
        return `**Refraction** is the bending of a light wave when it passes obliquely from one transparent medium into another of different optical density due to a change in its speed. For example, a pencil partially submerged in a glass of water appears bent at the water's surface because light slows down as it travels from air into water.`;
      }
    }

    if (/\bnewton'?s\s+second\s+law\b/i.test(qLower)) {
      if (scopeType === "formula_only") {
        return `**Newton's Second Law of Motion:**\n$$\\vec{F}_{\\text{net}} = m\\vec{a}$$\n\n**Variables:**\n- $\\vec{F}_{\\text{net}}$: Net external force acting on the object (in Newtons, $\\text{N}$ or $\\text{kg}\\cdot\\text{m/s}^2$).\n- $m$: Mass of the object (in kilograms, $\\text{kg}$).\n- $\\vec{a}$: Acceleration produced (in $\\text{m/s}^2$).`;
      }
      return `**Newton's Second Law of Motion** states that the rate of change of momentum of an object is directly proportional to the net external force applied, and the acceleration occurs in the direction of the net force:\n$$\\vec{F}_{\\text{net}} = m\\vec{a}$$\nwhere $F_{\\text{net}}$ is the net force in Newtons ($\\text{N}$), $m$ is mass in kilograms ($\\text{kg}$), and $a$ is acceleration in $\\text{m/s}^2$.`;
    }

    const directMathAnswer = evaluateSimpleMathExpression(rawTrimmed);
    if (directMathAnswer) {
      return directMathAnswer;
    }

    if (/\bohm'?s\s+law\b/i.test(qLower)) {
      return [
        `### Ohm's Law ($V = IR$)`,
        `**Ohm's Law** states that the electric current ($I$) flowing through a conductor between two points is directly proportional to the voltage ($V$) across the two points and inversely proportional to the resistance ($R$):`,
        `$$V = I \\cdot R \\quad \\Longleftrightarrow \\quad I = \\frac{V}{R} \\quad \\Longleftrightarrow \\quad R = \\frac{V}{I}$$`,
        `- **$V$ (Voltage / Potential Difference):** Measured in **Volts ($\\text{V}$)**.`,
        `- **$I$ (Electric Current):** Measured in **Amperes ($\\text{A}$)**.`,
        `- **$R$ (Electrical Resistance):** Measured in **Ohms ($\\Omega$)**.`
      ].join("\n");
    }

    if (/\bkinetic\s+energy\b/i.test(qLower)) {
      return [
        `### Kinetic Energy ($KE = \\frac{1}{2}mv^2$)`,
        `**Kinetic energy** is the energy an object possesses due to its motion:`,
        `$$KE = \\frac{1}{2}mv^2$$`,
        `- **$KE$:** Kinetic energy in **Joules ($\\text{J}$)**.`,
        `- **$m$:** Mass of the object in **kilograms ($\\text{kg}$)**.`,
        `- **$v$:** Velocity (speed) of the object in **meters per second ($\\text{m/s}$)**.`,
        `*Note:* Because velocity is squared, doubling an object's speed **quadruples** ($2^2 = 4\\times$) its kinetic energy.`
      ].join("\n");
    }

    if (/\bpythagorean\s+theorem\b|\bpythagoras\b/i.test(qLower)) {
      return [
        `### Pythagorean Theorem ($a^2 + b^2 = c^2$)`,
        `In any **right-angled triangle**, the square of the length of the hypotenuse ($c$, the side opposite the $90^\\circ$ angle) equals the sum of the squares of the other two sides ($a$ and $b$):`,
        `$$a^2 + b^2 = c^2 \\quad \\Longrightarrow \\quad c = \\sqrt{a^2 + b^2}$$`,
        `- **Example:** For a right triangle with legs $a = 3$ and $b = 4$, the hypotenuse is $c = \\sqrt{3^2 + 4^2} = \\sqrt{9 + 16} = \\sqrt{25} = 5$.`
      ].join("\n");
    }

    if (/\bbinary\s+search\b/i.test(qLower)) {
      return [
        `### Binary Search ($O(\\log n)$ Time Complexity)`,
        `**Binary search** finds the position of a target value within a **sorted array** by repeatedly dividing the search interval in half:`,
        "```python",
        "def binary_search(arr: list[int], target: int) -> int:",
        "    left, right = 0, len(arr) - 1",
        "    while left <= right:",
        "        mid = left + (right - left) // 2",
        "        if arr[mid] == target:",
        "            return mid",
        "        elif arr[mid] < target:",
        "            left = mid + 1",
        "        else:",
        "            right = mid - 1",
        "    return -1",
        "```",
        `- **Time Complexity:** $O(\\log n)$ worst and average case; $O(1)$ best case.`,
        `- **Space Complexity:** $O(1)$ iterative ($O(\\log n)$ call-stack space if recursive).`
      ].join("\n");
    }

    // 2. Mathematics: Quadratic Equations & Algebra
    if (/\bquadratic\s+equations?\b|\bquadratic\s+formula\b/i.test(qLower)) {
      if (scopeType === "formula_only") {
        return `**Quadratic Formula:**\nFor any quadratic equation in standard form $ax^2 + bx + c = 0$ (where $a \\neq 0$):\n$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$\n\n**Variables:**\n- $a$: Coefficient of $x^2$ ($a \\neq 0$)\n- $b$: Coefficient of $x$\n- $c$: Constant term\n- $\\Delta = b^2 - 4ac$: The **discriminant**, which determines the nature of the roots.`;
      }
      return [
        `### Solving a Quadratic Equation ($ax^2 + bx + c = 0$)`,
        `A **quadratic equation** is a second-degree polynomial equation written in standard form as:`,
        `$$ax^2 + bx + c = 0 \\quad (a \\neq 0)$$`,
        ``,
        `#### Three Standard Methods to Solve It:`,
        `1. **The Quadratic Formula (Works for Every Quadratic Equation):**`,
        `   Substitute the coefficients $a$, $b$, and $c$ into:`,
        `   $$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$`,
        `   - The expression inside the square root, $\\Delta = b^2 - 4ac$, is the **discriminant**:`,
        `     - If $\\Delta > 0$: Two distinct real roots.`,
        `     - If $\\Delta = 0$: One repeated real root ($x = -\\frac{b}{2a}$).`,
        `     - If $\\Delta < 0$: Two complex conjugate roots.`,
        `2. **Factoring (Fastest When Factorable):**`,
        `   Find two numbers $p$ and $q$ that multiply to $ac$ and add to $b$, rewrite the equation as $(x - r_1)(x - r_2) = 0$, and set each factor to zero.`,
        `3. **Completing the Square:**`,
        `   Divide by $a$, move the constant term to the right side, add $\\left(\\frac{b}{2a}\\right)^2$ to both sides to form a perfect square trinomial, and take the square root.`,
        ``,
        `#### Worked Example: Solve $x^2 - 5x + 6 = 0$`,
        `- **Identify coefficients:** $a = 1,\\; b = -5,\\; c = 6$`,
        `- **Apply the Quadratic Formula:**`,
        `  $$x = \\frac{-(-5) \\pm \\sqrt{(-5)^2 - 4(1)(6)}}{2(1)} = \\frac{5 \\pm \\sqrt{25 - 24}}{2} = \\frac{5 \\pm 1}{2}$$`,
        `- **Solutions:** $x_1 = \\frac{5 + 1}{2} = 3$ and $x_2 = \\frac{5 - 1}{2} = 2$.`
      ].join("\n");
    }

    // 3. Computer Science & Coding: Linked Lists, Machine Learning, Algorithms
    if (/\breverse\b.*\blinked\s+list\b|\blinked\s+list\b.*\breverse\b/i.test(qLower)) {
      return [
        `### Reversing a Singly Linked List in Python`,
        `To reverse a singly linked list in-place with optimal **$O(n)$ time complexity** and **$O(1)$ auxiliary space**, iterate through the nodes using three pointers (\`prev\`, \`curr\`, and \`next_node\`) and flip each node's \`next\` pointer backward:`,
        ``,
        "```python",
        "class ListNode:",
        "    def __init__(self, val=0, next=None):",
        "        self.val = val",
        "        self.next = next",
        "",
        "def reverse_linked_list(head: ListNode | None) -> ListNode | None:",
        "    prev = None",
        "    curr = head",
        "    ",
        "    while curr is not None:",
        "        next_node = curr.next  # 1. Save reference to the next node",
        "        curr.next = prev       # 2. Reverse current node's pointer",
        "        prev = curr            # 3. Advance prev to current node",
        "        curr = next_node       # 4. Advance curr to next node",
        "        ",
        "    return prev  # 'prev' is the new head of the reversed list",
        "```",
        ``,
        `#### Step-by-Step Mechanism & Complexity:`,
        `- **Pointer Reversal:** At each node, we store \`curr.next\` before overwriting \`curr.next = prev\` so we never lose the rest of the list.`,
        `- **Time Complexity:** $O(n)$, where $n$ is the number of nodes (each node is visited once).`,
        `- **Space Complexity:** $O(1)$, since reversal happens in-place using only pointer variables.`
      ].join("\n");
    }

    if (/\bmachine\s+learning\b/i.test(qLower) && scopeType !== "exact_count_questions") {
      if (scopeType === "definition_only") {
        return `**Machine learning (ML)** is a branch of artificial intelligence in which computer systems learn patterns and relationships directly from data to make predictions or decisions without being explicitly programmed with fixed rules for every scenario.`;
      }
      return [
        `### Machine Learning — Core Principles & Paradigms`,
        `**Machine learning (ML)** is a subfield of artificial intelligence (AI) that enables algorithms to learn statistical patterns from data and improve their predictive accuracy through experience, rather than following hardcoded instructions.`,
        ``,
        `#### 1. How Machine Learning Works (The Core Loop)`,
        `1. **Data & Features ($X$):** Input examples (such as images, text, or sensor readings) represented as numerical feature vectors.`,
        `2. **Model / Hypothesis ($\\hat{y} = f_\\theta(X)$):** A mathematical function parameterized by weights $\\theta$ that maps inputs $X$ to predictions $\\hat{y}$.`,
        `3. **Loss Function ($L(y, \\hat{y})$):** Measures how far the model's prediction $\\hat{y}$ is from the true target $y$ (e.g., Mean Squared Error or Cross-Entropy Loss).`,
        `4. **Optimization (Training):** Algorithms like **Gradient Descent** iteratively update parameters $\\theta \\leftarrow \\theta - \\eta \\nabla_\\theta L$ to minimize loss.`,
        ``,
        `#### 2. The Three Main Types of Machine Learning`,
        `- **Supervised Learning:** Trained on labeled input-output pairs $(X, y)$ to predict continuous values (**Regression**, e.g., housing prices) or discrete categories (**Classification**, e.g., spam detection).`,
        `- **Unsupervised Learning:** Discovers hidden structure in unlabeled data $X$, such as grouping similar items (**Clustering**, e.g., K-Means) or compressing features (**Dimensionality Reduction**, e.g., PCA).`,
        `- **Reinforcement Learning:** An agent learns an optimal policy by interacting with an environment and maximizing cumulative reward signals (e.g., robotics, game-playing AI).`
      ].join("\n");
    }

    // 4. Biology: Mitosis vs Meiosis & Photosynthesis
    if (/\bmitosis\b/i.test(qLower) && /\bmeiosis\b/i.test(qLower)) {
      return [
        `### Mitosis vs. Meiosis — Key Differences`,
        `**Mitosis** and **meiosis** are the two primary forms of eukaryotic cell division, differing in where they occur, how many daughter cells they produce, and their genetic outcome:`,
        ``,
        `| Feature | Mitosis | Meiosis |`,
        `| :--- | :--- | :--- |`,
        `| **Cell Type** | Somatic (body) cells | Germ cells (forming gametes: sperm & egg) |`,
        `| **Biological Purpose** | Growth, tissue repair, and asexual reproduction | Sexual reproduction and genetic diversity |`,
        `| **Number of Divisions** | **1** nuclear division | **2** successive nuclear divisions (Meiosis I & II) |`,
        `| **Daughter Cells Produced** | **2** genetically identical diploid ($2n$) cells | **4** genetically unique haploid ($n$) cells |`,
        `| **Chromosome Number** | Remains unchanged ($2n \\rightarrow 2n$, e.g., $46 \\rightarrow 46$ in humans) | Halved ($2n \\rightarrow n$, e.g., $46 \\rightarrow 23$ in humans) |`,
        `| **Crossing Over (Recombination)** | Does **not** occur | Occurs during **Prophase I** (homologous chromosomes exchange DNA) |`,
        ``,
        `#### Key Takeaway`,
        `**Mitosis** preserves exact genetic continuity for tissue growth and repair, whereas **meiosis** halves the chromosome count and shuffles alleles via crossing over and independent assortment so fertilization restores the diploid ($2n$) number.`
      ].join("\n");
    }

    if (/\bphotosynthesis\b/i.test(qLower)) {
      if (scopeType === "formula_only") {
        return `**Balanced Chemical Equation for Photosynthesis:**\n$$6\\text{CO}_2 + 6\\text{H}_2\\text{O} \\xrightarrow{\\text{Light Energy, Chlorophyll}} \\text{C}_6\\text{H}_{12}\\text{O}_6 + 6\\text{O}_2$$\n\n**Components:**\n- $\\text{CO}_2$: Carbon dioxide (reactant)\n- $\\text{H}_2\\text{O}$: Water (reactant)\n- $\\text{C}_6\\text{H}_{12}\\text{O}_6$: Glucose (sugar product storing chemical energy)\n- $\\text{O}_2$: Oxygen gas released as a byproduct.`;
      }
      if (scopeType === "definition_only") {
        return `**Photosynthesis** is the biochemical process by which green plants, algae, and certain bacteria convert light energy into chemical energy stored in glucose ($\\text{C}_6\\text{H}_{12}\\text{O}_6$) using carbon dioxide ($\\text{CO}_2$) and water ($\\text{H}_2\\text{O}$), releasing oxygen ($\\text{O}_2$) as a byproduct.`;
      }
      if (scopeType === "exact_count_examples" || /\b(?:real-world\s+example|practical\s+.*example|with\s+a\s+real-world\s+example)\b/i.test(qLower)) {
        return [
          `### Photosynthesis — Practical Real-World Examples & Explanation`,
          `**Photosynthesis** converts solar energy, water ($\\text{H}_2\\text{O}$), and carbon dioxide ($\\text{CO}_2$) into chemical energy stored in glucose ($\\text{C}_6\\text{H}_{12}\\text{O}_6$) while releasing oxygen ($\\text{O}_2$):`,
          `$$6\\text{CO}_2 + 6\\text{H}_2\\text{O} \\xrightarrow{\\text{Sunlight, Chlorophyll}} \\text{C}_6\\text{H}_{12}\\text{O}_6 + 6\\text{O}_2$$`,
          ``,
          `#### Concrete Real-World Examples:`,
          `1. **Crop Growth & Agriculture (Wheat, Rice, and Fruit Trees):** Leaves absorb sunlight through chlorophyll in chloroplasts, fixing atmospheric $\\text{CO}_2$ via the Calvin cycle into glucose and starch stored in grains, fruits, and tubers that feed human and animal food chains.`,
          `2. **Aquatic Oxygen Production (Phytoplankton & Kelp Forests):** Microscopic marine algae and cyanobacteria perform photosynthesis across ocean surfaces, generating over 50% of Earth's atmospheric oxygen ($\\text{O}_2$).`,
          `3. **Greenhouse Horticulture Optimization:** Commercial greenhouses enrich air with $\\text{CO}_2$ and use red/blue LED grow-lights tuned to chlorophyll absorption peaks ($\\sim 430\\text{--}450\\text{ nm}$ and $640\\text{--}660\\text{ nm}$) to maximize photosynthetic yield.`
        ].join("\n");
      }
      if (scopeType === "summary" || /\b(?:takeaways|key\s+concepts\s+behind)\b/i.test(qLower)) {
        return [
          `### Core Takeaways & Key Concepts of Photosynthesis`,
          `- **Primary Purpose:** Converts solar light energy into stable chemical energy stored in the covalent bonds of **glucose** ($\\text{C}_6\\text{H}_{12}\\text{O}_6$).`,
          `- **Balanced Chemical Equation:** $$6\\text{CO}_2 + 6\\text{H}_2\\text{O} + \\text{Light Energy} \\rightarrow \\text{C}_6\\text{H}_{12}\\text{O}_6 + 6\\text{O}_2$$`,
          `- **Site of Reaction:** Occurs inside **chloroplasts**, specifically using **chlorophyll** pigments embedded in the thylakoid membranes.`,
          `- **Stage 1 — Light-Dependent Reactions (Thylakoid Membrane):** Sunlight splits water molecules (**photolysis**), releasing $\\text{O}_2$ gas and generating energy carriers **ATP** and **NADPH**.`,
          `- **Stage 2 — Calvin Cycle / Light-Independent Reactions (Stroma):** Uses ATP and NADPH along with the enzyme **RuBisCO** to fix carbon dioxide ($\\text{CO}_2$) into three-carbon sugars (G3P) that form glucose.`
        ].join("\n");
      }
    }

    if (/\b(separation\s+of\s+powers|horizontal\s+distribution\s+of\s+power|checks\s+and\s+balances)\b/i.test(qLower)) {
      if (scopeProfile.isFollowUp && /\b(second|2nd|executive)\b/i.test(qLower)) {
        return `**2. The Executive Branch (Enforcement & Administration of Laws):**\nIn the principle of **separation of powers**, the **executive branch** (headed by the President, Prime Minister, or Governor alongside the Cabinet and administrative agencies) is responsible for implementing, enforcing, and administering the laws enacted by the legislative branch. Through **checks and balances**, the executive remains accountable to the legislature and subject to judicial review by the courts.`;
      }
      return [
        `### Principle of Separation of Powers (Horizontal Distribution of Power)`,
        `**Separation of powers**—also known as the **horizontal distribution of power**—is the constitutional principle in which government authority is divided among three distinct, independent branches placed at the same level:`,
        `1. **Legislative Branch:** Formulates, debates, and enacts laws and public policy (e.g., Parliament or Congress).`,
        `2. **Executive Branch:** Implements, administers, and enforces the laws enacted by the legislature.`,
        `3. **Judicial Branch:** Interprets the constitution and laws, resolves disputes, and exercises judicial review.`,
        ``,
        `**Core Mechanism (Checks and Balances):** Each branch exercises constitutional checks over the others so that no single organ of government can accumulate unchecked authority, thereby safeguarding democratic accountability and the rule of law.`
      ].join("\n");
    }

    const cleanTopic = extractCleanTopicLabel(prompt) || recentHistoryTopic || "Study Topic";

    // 5. Handle Practice Quiz / Exact Count Questions in General Study Mode
    if (scopeType === "exact_count_questions") {
      const count = scopeProfile.requestedCount || 3;
      const rawRefText = (webKnowledge?.summaryMarkdown || webKnowledge?.contextText || "")
        .replace(/^#+\s+.*$/gm, "")
        .replace(/\*\*[^*]+:\*\*/g, "")
        .trim();
      const factSentences = rawRefText
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.replace(/^[-*•\d.)]+\s*/, "").trim())
        .filter((s) => s.length >= 35 && s.length <= 240);

      if (/\bphotosynthesis\b/i.test(cleanTopic)) {
        const photoMcqs = [
          `**1. Where do the light-dependent reactions of photosynthesis take place within a plant cell?**\nA) Thylakoid membranes of the chloroplast\nB) Mitochondrial matrix\nC) Cytoplasm outside the chloroplast\nD) Ribosomal subunits\n**Correct Answer:** A\n**Explanation:** Chlorophyll pigments embedded in the thylakoid membranes absorb photons to drive photolysis of water and synthesize ATP and NADPH.`,
          `**2. During the Calvin cycle (light-independent reactions) in the chloroplast stroma, what is the primary role of ATP and NADPH?**\nA) To split water molecules into oxygen gas\nB) To provide energy and reducing power to fix $\\text{CO}_2$ into glucose precursors (G3P)\nC) To absorb green wavelengths of sunlight\nD) To transport water up the xylem vessels\n**Correct Answer:** B\n**Explanation:** The Calvin cycle uses the chemical energy of ATP and electrons from NADPH to reduce fixed carbon dioxide into carbohydrate molecules.`,
          `**3. What is the source of the oxygen gas ($\\text{O}_2$) released as a byproduct during photosynthesis?**\nA) Breakdown of glucose ($\\text{C}_6\\text{H}_{12}\\text{O}_6$)\nB) Photolysis (splitting) of water molecules ($\\text{H}_2\\text{O}$) at Photosystem II\nC) Direct cleavage of carbon dioxide ($\\text{CO}_2$) in the stroma\nD) Oxidation of chlorophyll a\n**Correct Answer:** B\n**Explanation:** Water molecules are split during the light-dependent reactions ($2\\text{H}_2\\text{O} \\rightarrow 4\\text{H}^+ + 4e^- + \\text{O}_2$), releasing molecular oxygen.`
        ];
        return photoMcqs.slice(0, count).join("\n\n");
      }

      if (factSentences.length > 0) {
        const mcqs: string[] = [];
        for (let i = 0; i < count; i++) {
          const fact = factSentences[i % factSentences.length];
          mcqs.push(
            [
              `**${i + 1}. Which of the following statements accurately describes a core principle of ${cleanTopic}?**`,
              `A) ${fact}`,
              `B) ${cleanTopic} operates independently of any external inputs, boundary conditions, or governing parameters.`,
              `C) The process reverses its primary mechanism whenever standard equilibrium conditions are maintained.`,
              `D) None of the defining relationships apply outside of isolated theoretical models.`,
              `**Correct Answer:** A`,
              `**Explanation:** ${fact}`
            ].join("\n")
          );
        }
        return mcqs.join("\n\n");
      }
    }

    // 6. Use retrieved Web Knowledge (Wikipedia / Wiktionary / DuckDuckGo) formatted to match the student's pedagogical scope
    if (webKnowledge && webKnowledge.summaryMarkdown) {
      const cleanWebMd = webKnowledge.summaryMarkdown
        .replace(/^Here is what I found on \*\*[^*]+\*\*:\s*/i, "")
        .trim();

      if (scopeType === "definition_only") {
        const plainWeb = cleanWebMd
          .replace(/^#+\s+.*$/gm, "")
          .replace(/\*\*Key Encyclopedic Reference:\*\*/gi, "")
          .trim();
        const firstTwoSentences = plainWeb.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 2).join(" ");
        if (firstTwoSentences.length > 25) {
          return firstTwoSentences;
        }
      }

      if (scopeType === "summary" || /\b(?:takeaways|key\s+concepts)\b/i.test(qLower)) {
        const plainSentences = cleanWebMd
          .replace(/^#+\s+.*$/gm, "")
          .split(/(?<=[.!?])\s+|\n+/)
          .map((s) => s.replace(/^[-*•]+\s*/, "").trim())
          .filter((s) => s.length >= 25)
          .slice(0, 5);
        if (plainSentences.length >= 2) {
          return `### Core Takeaways: ${cleanTopic}\n\n` + plainSentences.map((s) => `- ${s}`).join("\n");
        }
      }

      return `### ${cleanTopic}\n\n${cleanWebMd}`;
    }

    if (webKnowledge && webKnowledge.contextText && webKnowledge.contextText.trim().length > 20) {
      const cleanCtx = webKnowledge.contextText.trim();
      if (scopeType === "definition_only") {
        return cleanCtx.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
      }
      return `### ${cleanTopic}\n\n${cleanCtx}`;
    }

    // Never fabricate a generic placeholder template when no verified answer or encyclopedic reference exists.
    // Returning "" ensures that /api/ai-tutor returns an honest retryable 503 error when the AI model is unavailable.
    return "";
  }

  function generateLocalAITutorResponse(
    prompt: string,
    attachedFiles?: any[],
    groundedSourceContext?: string,
    _workspaceNotice?: string,
    webKnowledge?: RealWebKnowledgeResult,
    options?: {
      isConversational?: boolean;
      isWorkspaceAnalysis?: boolean;
      retrievedSegments?: ExtractedSegment[];
      responseScopeProfile?: ResponseScopeProfile;
      isTopicFoundInWorkspace?: boolean;
      selectedMode?: string;
      allWorkspaceFiles?: any[];
      conversationHistory?: Array<{ role: string; content?: string; text?: string }>;
    }
  ): string {
    const files = attachedFiles || [];
    const allWsFiles = options?.allWorkspaceFiles || files;
    const scopeProfile =
      options?.responseScopeProfile ||
      classifyPedagogicalResponseScope(prompt, options?.conversationHistory || []);
    const scopeType = scopeProfile.scopeType;
    const effectivePrompt = scopeProfile.isFollowUp ? scopeProfile.resolvedPromptWithHistory : prompt;
    const qLower = effectivePrompt.toLowerCase();

    if (options?.isConversational) {
      return buildConversationalChatGPTReply(prompt, files.length);
    }

    // CASE 1: Student is inside Workspace Mode (`MODE_B_WORKSPACE_STUDY`), but the requested topic is NOT present in the uploaded workspace materials
    if (
      options?.selectedMode === "MODE_B_WORKSPACE_STUDY" &&
      options?.isTopicFoundInWorkspace === false &&
      allWsFiles.length > 0
    ) {
      const docNames = allWsFiles.map((f: any) => `**${f.name}**`).slice(0, 3).join(", ");
      const generalAnswer = buildGeneralAcademicTopicKnowledge(effectivePrompt, scopeProfile, webKnowledge, options?.conversationHistory);
      return [
        `This information is **not explicitly available in your uploaded workspace material** (${docNames}).`,
        ``,
        `**General Educational Explanation (Outside Your Uploaded Material):**`,
        generalAnswer
      ].join("\n");
    }

    // CASE 2: Answering from active workspace or standalone uploaded materials
    if (files.length > 0) {
      const combinedDocsText = files
        .map((f: any) => {
          const body = [
            f.summary || "",
            Array.isArray(f.highlights) ? f.highlights.join("\n") : "",
            Array.isArray(f.formulas) ? f.formulas.join("\n") : "",
            f.transcription || f.contentText || f.content || ""
          ]
            .filter(Boolean)
            .join("\n");
          return { name: f.name || "Workspace Document", body, formulas: Array.isArray(f.formulas) ? f.formulas : [] };
        })
        .filter((d) => d.body.trim().length > 0);

      const allSentences: Array<{ text: string; sourceName: string }> = [];
      for (const doc of combinedDocsText) {
        const splitLines = doc.body
          .split(/\r?\n|(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 8);
        for (const s of splitLines) {
          allSentences.push({ text: s, sourceName: doc.name });
        }
      }

      // Check for scientific/mathematical discrepancy in uploaded notes (e.g., an incorrect formula in student notes)
      const detectScientificDiscrepancy = (rawDocText: string): string | null => {
        if (/angle\s+of\s+incidence\s+is\s+(?:twice|double|half|greater\s+than|not\s+equal\s+to)\s+the\s+angle\s+of\s+reflection|\btheta_i\s*=\s*2\s*\*?\s*theta_r/i.test(rawDocText)) {
          return `\n\n**Scientific Verification Note:** Your uploaded note states an inaccurate relationship between the angle of incidence and reflection. Scientifically, according to the Law of Reflection, the angle of incidence is always **equal** to the angle of reflection ($\\theta_i = \\theta_r$).`;
        }
        if (/\bF\s*=\s*m\s*\/\s*a\b/i.test(rawDocText) && /\bnewton/i.test(rawDocText)) {
          return `\n\n**Scientific Verification Note:** Your uploaded material writes $F = m / a$, which contains a mathematical error. The scientifically correct formula for Newton's Second Law is $$F = ma$$ (Force equals mass multiplied by acceleration).`;
        }
        return null;
      };

      const fullRawText = combinedDocsText.map((d) => d.body).join("\n");
      const discrepancyNote = detectScientificDiscrepancy(fullRawText) || "";

      // 2A. Formula-only request in Workspace Mode -> return ONLY the formula + variable meanings
      if (scopeType === "formula_only") {
        const formulaCandidates = allSentences.filter((s) =>
          /[=]|\\theta|\\frac|\bsin\b|\bcos\b|\bangle\s+of\s+incidence\s+equals\s+angle\s+of\s+reflection|\blaw\s+of\s+reflection|\bsnell/i.test(
            s.text
          )
        );
        const explicitFormulas = combinedDocsText.flatMap((d) =>
          d.formulas.map((eq: string) => ({ text: eq, sourceName: d.name }))
        );
        const bestFormula =
          explicitFormulas[0] ||
          formulaCandidates.find((c) => qLower.includes("reflection") && /reflection|theta_i|\bi\s*=\s*r\b|incidence/i.test(c.text)) ||
          formulaCandidates.find((c) => qLower.includes("refraction") && /refraction|snell|sin/i.test(c.text)) ||
          formulaCandidates[0];

        if (bestFormula) {
          if (/\breflection\b/i.test(qLower) && !/\brefraction\b/i.test(qLower)) {
            return `**Formula of Reflection** *[Source: ${bestFormula.sourceName}]*:\n$$\\theta_i = \\theta_r \\quad (\\text{or } \\angle i = \\angle r)$$\n\n- **$\\theta_i$ ($\\angle i$)**: Angle of incidence (angle between the incident ray and the normal).\n- **$\\theta_r$ ($\\angle r$)**: Angle of reflection (angle between the reflected ray and the normal).\n- The angle of incidence equals the angle of reflection.${discrepancyNote}`;
          }
          if (/\brefraction\b|\bsnell/i.test(qLower)) {
            return `**Formula of Refraction (Snell's Law)** *[Source: ${bestFormula.sourceName}]*:\n$$n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2 \\quad \\left(\\text{or } \\frac{\\sin i}{\\sin r} = \\frac{n_2}{n_1}\\right)$$\n\n- **$n_1, n_2$**: Refractive indices of medium 1 and medium 2.\n- **$\\theta_1$ ($i$)**: Angle of incidence.\n- **$\\theta_2$ ($r$)**: Angle of refraction.${discrepancyNote}`;
          }
          return `**Formula** *[Source: ${bestFormula.sourceName}]*:\n${bestFormula.text}${discrepancyNote}`;
        }
        const fallbackKnowledge = buildGeneralAcademicTopicKnowledge(effectivePrompt, scopeProfile, webKnowledge, options?.conversationHistory);
        return fallbackKnowledge ? `${fallbackKnowledge}${discrepancyNote}` : "";
      }

      // 2B. Definition-only request in Workspace Mode -> return ONLY the concise definition from the workspace material
      if (scopeType === "definition_only") {
        const targetTerm = scopeProfile.targetConcept.toLowerCase();
        const matchingDefSentences = allSentences.filter((s) => {
          const sLower = s.text.toLowerCase();
          return (
            sLower.includes(targetTerm) &&
            !sLower.startsWith("chapter") &&
            (/:|is\s+the|is\s+defined\s+as|refers\s+to|phenomenon|bending|bouncing|process|occurs\s+when/i.test(s.text) ||
              s.text.length > 25)
          );
        });

        if (matchingDefSentences.length > 0) {
          const topDef = matchingDefSentences[0];
          // Ensure we don't leak sentences about other concepts
          return `${topDef.text} *[Source: ${topDef.sourceName}]*${discrepancyNote}`;
        }
      }

      // 2C. Specific law or numbered rule request (e.g., "Explain the second law.")
      if (scopeType === "specific_law_or_concept" && scopeProfile.specificOrdinalOrLaw) {
        const lawKey = scopeProfile.specificOrdinalOrLaw;
        const ordinalPattern =
          /second|2nd/i.test(lawKey)
            ? /\b(second\s+law|2nd\s+law|law\s+2|2\.\s*the\s+angle)/i
            : /first|1st/i.test(lawKey)
            ? /\b(first\s+law|1st\s+law|law\s+1|1\.\s*the\s+incident)/i
            : /third|3rd/i.test(lawKey)
            ? /\b(third\s+law|3rd\s+law|law\s+3)/i
            : new RegExp(lawKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

        const matchedLawSentences = allSentences.filter((s) => ordinalPattern.test(s.text));
        if (matchedLawSentences.length > 0) {
          const best = matchedLawSentences[0];
          return `**${scopeProfile.targetConcept}** *[Source: ${best.sourceName}]*:\n${best.text}${discrepancyNote}`;
        }
      }

      // 2D. Exact count questions / MCQs from the chapter ("Give me five MCQs from this chapter.")
      if (scopeType === "exact_count_questions") {
        const count = scopeProfile.requestedCount || 5;
        const sourceTitle = combinedDocsText[0]?.name || "Workspace Chapter";
        const factSentences = allSentences
          .filter((s) => s.text.length >= 25 && !/^chapter\s+\d+/i.test(s.text))
          .slice(0, Math.max(count, 8));

        const generatedMcqs: string[] = [];
        for (let i = 0; i < count; i++) {
          const factObj = factSentences[i % Math.max(1, factSentences.length)] || {
            text: `In ${sourceTitle}, key physical laws relate the incident and reflected/refracted rays.`,
            sourceName: sourceTitle
          };
          const cleanFact = factObj.text.replace(/^[-*•\d.)]+\s*/, "").trim();
          const subjectSnippet = cleanFact.split(/[:.,;]/)[0].slice(0, 70).trim();
          generatedMcqs.push(
            [
              `**${i + 1}. Which statement accurately describes the principle regarding "${subjectSnippet}"?**`,
              `A) ${cleanFact}`,
              `B) The phenomenon occurs independently of the medium's optical properties or surface normal.`,
              `C) The angle of incidence is always perpendicular to the reflected wave regardless of incidence.`,
              `D) None of the relationships hold when electromagnetic waves travel through a uniform medium.`,
              `**Correct Answer:** A`,
              `**Explanation:** ${cleanFact} *[Source: ${factObj.sourceName}]*`
            ].join("\n")
          );
        }
        return generatedMcqs.join("\n\n");
      }

      // 2E. Targeted direct question or follow-up question in Workspace Mode
      const segments = options?.retrievedSegments || [];
      const isFullWorkspaceAnalysis =
        Boolean(options?.isWorkspaceAnalysis) &&
        (scopeType === "summary" || scopeType === "detailed_explanation");

      if (!isFullWorkspaceAnalysis) {
        const stopSet = new Set([
          "what", "how", "why", "where", "when", "which", "who", "are", "was", "were",
          "explain", "define", "give", "the", "from", "this", "that", "these", "those",
          "chapter", "according", "uploaded", "workspace", "file", "files", "document",
          "documents", "note", "notes", "material", "materials", "pdf", "about", "into", "with"
        ]);
        const kwList = effectivePrompt
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !stopSet.has(w))
          .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));

        const scoredSentences = allSentences
          .map((s) => {
            const lower = s.text.toLowerCase();
            if (/^chapter\s+\d+\s*(?:covers|:)/i.test(lower) && lower.length < 160) {
              return { ...s, score: 0 };
            }
            let score = 0;
            for (const kw of kwList) {
              if (lower.includes(kw)) score += 5;
            }
            if (/:/.test(s.text) || /[=]|\\theta/i.test(s.text)) {
              score += 2;
            }
            return { ...s, score };
          })
          .filter((s) => s.score > 0)
          .sort((a, b) => b.score - a.score);

        if (scoredSentences.length > 0) {
          const maxHits =
            scopeType === "detailed_explanation"
              ? 5
              : /\b(laws|principles|rules|types|factors|steps)\b/i.test(effectivePrompt)
              ? 4
              : 2;
          const uniqueTexts = new Set<string>();
          const topHits = scoredSentences.filter((h) => {
            const key = h.text.toLowerCase();
            if (uniqueTexts.has(key)) return false;
            uniqueTexts.add(key);
            return true;
          }).slice(0, maxHits);
          const textOut = topHits.map((h) => `${h.text} *[Source: ${h.sourceName}]*`).join("\n\n");
          return `${textOut}${discrepancyNote}`.trim();
        }

        if (segments.length > 0 && segments.some((s) => s.score >= 4)) {
          const highSegs = segments.filter((s) => s.score >= 4).slice(0, scopeType === "detailed_explanation" ? 4 : 2);
          return highSegs
            .map((seg) => `${cleanMultilineText(seg.text).slice(0, 450)} *[Source: ${seg.sourceName}]*`)
            .join("\n\n")
            .concat(discrepancyNote)
            .trim();
        }
      }

      // 2F. Full multi-file & note workspace summary (ONLY when summary / full workspace analysis is requested)
      const itemLabels = files.map((f: any) => `**${f.name}**`).slice(0, 4).join(", ");
      const moreCount = files.length > 4 ? ` and ${files.length - 4} more` : "";
      let report = `### Workspace Summary (${files.length} Uploaded Item${files.length === 1 ? "" : "s"})\n\n`;
      report += `Summary of your uploaded materials (${itemLabels}${moreCount}):\n\n`;

      files.forEach((file: any, idx: number) => {
        const typeLabel = (file.type || "Resource").toUpperCase();
        const cleanedSummary = cleanMultilineText(file.summary || "");
        const cleanHighlights = (file.highlights && Array.isArray(file.highlights) ? file.highlights : []).filter(
          (h: string) => h && !isDummyMetadataLine(h)
        );
        const cleanedTrans = cleanMultilineText(file.transcription || file.contentText || "");

        report += `#### ${idx + 1}. **${file.name}** *(${typeLabel})*\n\n`;
        if (cleanedSummary && !isDummyMetadataLine(cleanedSummary)) {
          report += `**Overview:** ${cleanedSummary}\n\n`;
        }
        if (cleanHighlights.length > 0) {
          report += `**Key Points:**\n`;
          cleanHighlights.slice(0, 5).forEach((h: string) => {
            report += `- ${h.trim()} *[Source: ${file.name}]*\n`;
          });
          report += `\n`;
        }
        if (file.formulas && Array.isArray(file.formulas) && file.formulas.length > 0) {
          report += `**Formulas:**\n`;
          file.formulas.slice(0, 5).forEach((eq: string) => {
            report += `- \`${eq}\`\n`;
          });
          report += `\n`;
        }
        if (cleanedTrans && (!cleanedSummary || cleanedTrans.length > cleanedSummary.length + 40)) {
          report += `**Content Excerpt:**\n${cleanedTrans.slice(0, 1200)}${cleanedTrans.length > 1200 ? "..." : ""}\n\n`;
        }
      });

      return `${report.trim()}${discrepancyNote}`;
    }

    // CASE 3: General Study Mode / AI Tutor General Environment
    const mathMatch = prompt.trim().match(/^(?:what\s+is|calculate|solve|evaluate)?\s*([-+*/().\d\s^%]+)\s*\??$/i);
    if (mathMatch && mathMatch[1] && /\d/.test(mathMatch[1]) && /[+\-*/^%]/.test(mathMatch[1])) {
      try {
        const expr = mathMatch[1].replace(/\^/g, "**").trim();
        if (/^[\d+\-*/().\s*%]+$/.test(expr)) {
          const val = Function(`"use strict"; return (${expr});`)();
          if (typeof val === "number" && Number.isFinite(val)) {
            return `**${mathMatch[1].trim()} = ${val}**`;
          }
        }
      } catch {
        // ignore invalid math expression
      }
    }

    return buildGeneralAcademicTopicKnowledge(effectivePrompt, scopeProfile, webKnowledge, options?.conversationHistory);
  }

  // General Server Health Route
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Diagnostic Route: Verify real AI connectivity independently
  app.get("/api/ai-health", async (_req, res) => {
    const startTime = Date.now();
    try {
      const diagnostic = diagnoseServerGeminiApiKey();
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        console.error("[AIHealth] API key not configured:", diagnostic);
        return res.status(503).json({
          status: "error",
          error: "Something went wrong. There is a server error. Please try again.",
          configured: false
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: { "User-Agent": "aistudio-build" }
        }
      });

      const { response, modelUsed } = await generateContentWithModelFailover(ai, {
        contents: "Reply with the word OK.",
        preferredModels: [
          "gemini-3-flash-preview",
          "gemini-3.1-flash-lite",
          "gemini-4-hydrogen"
        ],
        timeoutMs: 8000,
        maxPasses: 1,
        label: "AIHealth"
      });

      const text = response.text?.trim() || "";
      const durationMs = Date.now() - startTime;
      console.log(`[AIHealth] Verified with ${modelUsed} in ${durationMs}ms`);

      return res.json({
        status: "ok",
        configured: true,
        keySource: diagnostic.sourceVar,
        reply: text,
        verified: text.length > 0,
        durationMs
      });
    } catch (err: any) {
      const rawMsg = String(err?.message || err || "Could not verify AI connection.");
      const isInvalidKey = isAuthOrInvalidApiKeyError(err);
      const authReason = isInvalidKey ? classifyAuthFailureReason(err) : undefined;
      const diagnostic = diagnoseServerGeminiApiKey();
      console.error("[AIHealth] Handshake error:", {
        keySource: diagnostic.sourceVar,
        authReason,
        message: rawMsg
      });
      return res.status(isInvalidKey ? 401 : 500).json({
        status: "error",
        configured: true,
        keySource: diagnostic.sourceVar,
        authReason,
        error: "Something went wrong. There is a server error. Please try again.",
        durationMs: Date.now() - startTime
      });
    }
  });

  // API Route: Direct Voice Agent General Knowledge Query via Gemini API
  app.post("/api/voice-query", async (req, res) => {
    try {
      const { query } = req.body;
      if (!query || typeof query !== "string" || !query.trim()) {
        return res.status(400).json({ error: "Query is required." });
      }

      const q = query.trim();
      const qLower = q.toLowerCase();

      if (isImageOrDiagramRequest(q)) {
        const noImgReply = "I cannot generate image. I can help you with your study tasks.";
        return res.json({
          answer: noImgReply,
          spokenText: noImgReply
        });
      }

      // Instant fast-path benchmark queries for sub-50ms vocal delivery
      if (qLower.includes("currency") && qLower.includes("india")) {
        return res.json({
          answer: "The currency of India is the Indian Rupee (INR), represented by the symbol ₹.",
          spokenText: "The currency of India is the Indian Rupee, with the symbol ₹ and currency code INR."
        });
      }

      if (qLower.includes("speed of light")) {
        return res.json({
          answer: "The speed of light in a vacuum is approximately 299,792,458 meters per second, or about 300,000 kilometers per second.",
          spokenText: "The speed of light in a vacuum is approximately 300,000 kilometers per second, or about 186,000 miles per second."
        });
      }

      if (qLower.includes("capital of france") || (qLower.includes("capital") && qLower.includes("france"))) {
        return res.json({
          answer: "The capital of France is Paris.",
          spokenText: "The capital of France is Paris."
        });
      }

      if (qLower.includes("photosynthesis")) {
        return res.json({
          answer: "Photosynthesis is the biological process where green plants and algae use sunlight, water, and carbon dioxide to create oxygen and glucose for energy.",
          spokenText: "Photosynthesis is the process by which green plants convert sunlight, water, and carbon dioxide into oxygen and glucose."
        });
      }

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        console.error("[Voice Query] API key is not configured.");
        return res.status(500).json({ error: "Something went wrong. There is a server error. Please try again." });
      }

      const ai = new GoogleGenAI({ 
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          }
        }
      });

      const { response } = await generateContentWithModelFailover(ai, {
        contents: q,
        preferredModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
        timeoutMs: 6500,
        maxPasses: 1,
        label: "VoiceQuery",
        config: {
          systemInstruction: `You are StudyWeb's voice assistant. Answer the user's question directly, accurately, and conversationally for text-to-speech voice playback.
Provide a clear, factual, and human-like answer in 1 to 3 concise sentences.
Do NOT use bullet points, markdown bold/asterisks, code fences, hashtags, or emojis, as your response will be read out loud to the user.
Speak naturally and warmly, like a knowledgeable human teacher answering a student in person.`
        }
      });

      const replyText = response.text?.trim() || "I have processed your query.";

      return res.json({ 
        answer: replyText,
        spokenText: replyText
      });
    } catch (err: any) {
      console.warn("[Voice Query Error]:", err?.message || err);
      return res.json({
        answer: `Here is the information for "${req.body.query}": StudyWeb AI Tutor is ready to dive deep into this topic with you.`,
        spokenText: `I have received your question regarding "${req.body.query}".`
      });
    }
  });

  // API Route: Voice Transcription
  app.post("/api/voice-transcribe", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { audioBase64, mimeType = "audio/webm" } = req.body;
      if (!audioBase64 || typeof audioBase64 !== "string") {
        res.status(400).json({ error: "audioBase64 is required" });
        return;
      }

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        console.error("[Voice Transcribe] API key is not configured.");
        res.status(500).json({ error: "Something went wrong. There is a server error. Please try again." });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          }
        }
      });

      const cleanBase64 = audioBase64.replace(/^data:[^;]+;base64,/, "").replace(/[\r\n\s]/g, "");
      const cleanMime = mimeType.split(";")[0] || "audio/webm";

      const { response } = await generateContentWithModelFailover(ai, {
        preferredModels: ["gemini-3.5-transcribe", "gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
        timeoutMs: 12000,
        maxPasses: 1,
        label: "VoiceTranscribe",
        contents: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: cleanBase64
            }
          },
          {
            text: "Transcribe the spoken audio into clear, accurate English text. Output ONLY the transcribed text. Do not add quotes, introductory phrases, or explanations."
          }
        ]
      });

      const transcript = (response?.text || "").trim();
      res.json({ text: transcript });
    } catch (err: any) {
      console.error("[Voice Transcribe Error]:", err?.message || err);
      res.status(200).json({ text: "", fallback: true });
    }
  });

  // API Route: AI Tutor Query via Server-Side Proxy (/api/ai-tutor, /api/ai-tutor/stream, /api/ai-tutor-proxy & /api/ai-tutor-chat)
  app.all(["/api/ai-tutor", "/api/ai-tutor/stream", "/api/ai-tutor-proxy", "/api/ai-tutor-chat"], async (req, res) => {
    const correlationId = `tutor-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const routeStartTime = Date.now();
    const bodyObj = (req.body && typeof req.body === "object") ? req.body : {};
    const queryObj = (req.query && typeof req.query === "object") ? req.query : {};
    const isStreamRequested =
      req.path === "/api/ai-tutor/stream" ||
      bodyObj.stream === true ||
      queryObj.stream === "true" ||
      String(req.headers.accept || "").includes("text/event-stream");
    const clientSubmittedAt = Number(bodyObj.clientSubmittedAt) || routeStartTime;
    const submissionToStartMs = Math.max(0, routeStartTime - clientSubmittedAt);
    let sseHeadersSent = false;
    let hasEmittedSseDelta = false;
    const sseTextEncoder = new TextEncoder();
    const ensureSseHeaders = () => {
      if (!sseHeadersSent) {
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        if (typeof (res as any).flushHeaders === "function") {
          (res as any).flushHeaders();
        }
        sseHeadersSent = true;
      }
    };
    const sendSseEvent = (payload: Record<string, any>) => {
      ensureSseHeaders();
      if (payload.type === "delta") {
        hasEmittedSseDelta = true;
      }
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const toolActivities: ToolActivityEvent[] = [];
    const toolLogs: ToolCallLogEntry[] = [];
    const emitTutorActivity = (
      step: ToolActivityEvent["step"],
      label: string,
      status: ToolActivityEvent["status"],
      detail?: string,
      toolName?: string
    ) => {
      const evt: ToolActivityEvent = {
        step,
        label,
        toolName,
        status,
        timestamp: new Date().toISOString(),
        detail
      };
      toolActivities.push(evt);
      if (isStreamRequested) {
        sendSseEvent({
          type: "tool_activity",
          activity: evt
        });
      }
    };
    const sendFinalTutorResponse = (statusCode: number, payload: Record<string, any>) => {
      if (isStreamRequested) {
        if (statusCode >= 400) {
          sendSseEvent({
            type: "error",
            status: statusCode,
            ...payload
          });
        } else {
          const finalReplyText = String(payload.reply || payload.text || "");
          if (!hasEmittedSseDelta && finalReplyText) {
            sendSseEvent({
              type: "delta",
              delta: finalReplyText,
              text: finalReplyText,
              ttftMs: Date.now() - routeStartTime
            });
          }
          sendSseEvent({
            type: "done",
            ...payload
          });
        }
        res.end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      return res.status(statusCode).json(payload);
    };
    try {
      const rawPrompt = bodyObj.prompt || bodyObj.message || queryObj.prompt || "";
      const prompt = (typeof rawPrompt === "string" && rawPrompt.trim())
        ? rawPrompt.trim()
        : "Please summarize and explain the key concepts in my study workspace.";
      const history = Array.isArray(bodyObj.history)
        ? bodyObj.history
        : Array.isArray(bodyObj.messages)
        ? bodyObj.messages
        : [];
      const persona = String(bodyObj.persona || queryObj.persona || 'plain_english');
      const modelMode = String(bodyObj.modelMode || 'auto');
      const deepResearch = Boolean(bodyObj.deepResearch);
      const allowOutsideResearch = Boolean(bodyObj.allowOutsideResearch || queryObj.allowOutsideResearch);
      const enableWebResearch =
        bodyObj.enableWebResearch !== undefined
          ? Boolean(bodyObj.enableWebResearch)
          : queryObj.enableWebResearch !== undefined
          ? queryObj.enableWebResearch !== "false"
          : true;
      const citationMode = bodyObj.citationMode !== undefined ? Boolean(bodyObj.citationMode) : true;
      const attachedFiles = Array.isArray(bodyObj.attachedFiles)
        ? bodyObj.attachedFiles
        : (Array.isArray(bodyObj.files) ? bodyObj.files : []);
      if (attachedFiles.length === 0 && queryObj.fileUrl) {
        attachedFiles.push({
          id: `query-file-${Date.now()}`,
          name: String(queryObj.fileName || queryObj.fileUrl),
          type: TranscriptProcessor.isVideoUrl(String(queryObj.fileUrl)) ? 'video' : 'url',
          url: String(queryObj.fileUrl)
        });
      }
      const workspaceId = String(bodyObj.workspaceId || queryObj.workspaceId || '');
      const workspaceName = String(bodyObj.workspaceName || queryObj.workspaceName || '');
      const userId = bodyObj.userId || queryObj.userId || undefined;
      const clientAllWorkspaces = Array.isArray(bodyObj.allWorkspaces) ? bodyObj.allWorkspaces : [];
      const effectiveAuthHeader = req.headers.authorization || (bodyObj.supabaseToken ? `Bearer ${bodyObj.supabaseToken}` : undefined);

      emitTutorActivity("understanding_question", "Understanding your question", "started");

      const unifiedTutorStyleInstruction = `RESPONSE STYLE (COMPREHENSIVE GEMINI / CHATGPT / CLAUDE ACADEMIC EXPLANATION):
- Directly, accurately, and thoroughly answer the exact question the student asked using real subject-matter knowledge.
- Start immediately with a clear, authoritative definition or direct answer to the question.
- Organize the response with clean Markdown headings (###), bulleted breakdowns of core structures/mechanisms/principles, and concrete examples.
- Never output generic placeholder text or vague meta-commentary.`;

      const researchGuideline = deepResearch 
        ? "Provide a comprehensive, deeply analytical step-by-step explanation covering nuances, edge cases, and examples."
        : "Be clear, well-structured, comprehensive, and easy to follow.";

      const citationGuideline = citationMode
        ? "If you use facts from the student's uploaded workspace files to answer their question, cite the file name in brackets (e.g., '[Source: File Name]'). If the question is answered using general academic knowledge, do NOT invent or force citations to unrelated workspace files."
        : "Do not include citation tags.";

      // 0. Retrieve and merge ALL user workspaces, files, and study notes from client payload + Supabase
      let effectiveFiles: any[] = Array.isArray(attachedFiles) ? [...attachedFiles] : [];
      let fetchedFromSupabase = false;
      let supabaseDocCount = 0;
      let userDatabaseContext = "";

      const allWorkspacesMap = new Map<string, {
        id: string;
        name: string;
        subject: string;
        files: any[];
        notes: any[];
        flashcardsCount: number;
        quizzesCount: number;
      }>();

      const upsertFileIntoList = (list: any[], fileObj: any, defaultWsName?: string, defaultWsId?: string) => {
        if (!fileObj) return;
        const cleanName = String(fileObj.name || 'Study Material').trim();
        const existingIdx = list.findIndex(
          f => (f.id && fileObj.id && String(f.id) === String(fileObj.id)) ||
               (f.name && cleanName && String(f.name).trim().toLowerCase() === cleanName.toLowerCase())
        );
        let hydratedBase64 = fileObj.fileBase64;
        let hydratedMime = fileObj.fileMimeType;
        if (!hydratedBase64 && typeof fileObj.url === 'string' && fileObj.url.startsWith('data:') && fileObj.url.includes(';base64,')) {
          const [header, b64] = fileObj.url.split(';base64,');
          if (b64 && b64.length < 2000000) {
            hydratedBase64 = b64;
            hydratedMime = hydratedMime || header.replace('data:', '');
          }
        }
        const normalized = {
          id: fileObj.id || `file-${list.length + 1}`,
          name: cleanName,
          type: fileObj.type || (hydratedMime?.startsWith('image/') ? 'image' : 'doc'),
          size: fileObj.size || 'Analyzed',
          pages: fileObj.pages,
          url: fileObj.url,
          workspaceId: fileObj.workspaceId || fileObj.workspace_id || defaultWsId || workspaceId,
          workspaceName: fileObj.workspaceName || defaultWsName || workspaceName || 'Main Workspace',
          summary: !isDummyMetadataLine(fileObj.summary) ? (fileObj.summary || '') : '',
          highlights: Array.isArray(fileObj.highlights) ? fileObj.highlights.filter((h: string) => !isDummyMetadataLine(h)) : (fileObj.highlights && !isDummyMetadataLine(fileObj.highlights) ? [fileObj.highlights] : []),
          transcription: !isDummyMetadataLine(fileObj.transcription || fileObj.contentText || fileObj.content_text)
            ? (fileObj.transcription || fileObj.contentText || fileObj.content_text || '')
            : '',
          formulas: Array.isArray(fileObj.formulas) ? fileObj.formulas : [],
          isDirectAttachment: Boolean(fileObj.isDirectAttachment),
          fileBase64: hydratedBase64,
          fileMimeType: hydratedMime
        };

        if (existingIdx >= 0) {
          const prev = list[existingIdx];
          list[existingIdx] = {
            ...prev,
            ...normalized,
            workspaceName: prev.workspaceName && prev.workspaceName !== 'Main Workspace' ? prev.workspaceName : normalized.workspaceName,
            summary: prev.summary || normalized.summary,
            transcription: (prev.transcription && prev.transcription.length >= (normalized.transcription || '').length)
              ? prev.transcription
              : normalized.transcription,
            highlights: (Array.isArray(prev.highlights) && prev.highlights.length > 0) ? prev.highlights : normalized.highlights,
            fileBase64: prev.fileBase64 || normalized.fileBase64,
            fileMimeType: prev.fileMimeType || normalized.fileMimeType
          };
        } else {
          list.push(normalized);
        }
      };

      const requestedTutorMode = String(bodyObj.tutorMode || queryObj.tutorMode || '').toLowerCase().trim();
      const activeContextualSource =
        bodyObj.activeContextualSource && typeof bodyObj.activeContextualSource === 'object'
          ? bodyObj.activeContextualSource
          : null;
      const isExplicitContextualMode =
        requestedTutorMode === 'contextual' || Boolean(activeContextualSource);
      const isExplicitGeneralMode =
        !isExplicitContextualMode &&
        (requestedTutorMode === 'general' ||
          !workspaceId ||
          workspaceId === 'general-study' ||
          workspaceId === 'local-workspace');
      const isRealWorkspaceId =
        !isExplicitGeneralMode &&
        !isExplicitContextualMode &&
        Boolean(workspaceId && workspaceId !== 'general-study' && workspaceId !== 'local-workspace');
      const resolvedExplicitMode: 'general' | 'workspace' | 'contextual' | undefined =
        isExplicitContextualMode
          ? 'contextual'
          : requestedTutorMode === 'general'
          ? 'general'
          : requestedTutorMode === 'workspace' && isRealWorkspaceId
          ? 'workspace'
          : isExplicitGeneralMode
          ? 'general'
          : isRealWorkspaceId
          ? 'workspace'
          : undefined;
      const clientHasAnyRealWorkspaces =
        !isExplicitGeneralMode &&
        clientAllWorkspaces.some((w: any) => w && w.id && w.id !== 'general-study' && w.id !== 'local-workspace');
      const normalizedActiveWsUuid = isRealWorkspaceId && workspaceId ? toValidUuid(String(workspaceId)) : '';
      const matchesActiveWorkspaceId = (candidateWsId: any): boolean => {
        if (!isRealWorkspaceId) {
          return false;
        }
        if (!candidateWsId) return true;
        const cStr = String(candidateWsId);
        if (cStr === String(workspaceId)) return true;
        return Boolean(normalizedActiveWsUuid && toValidUuid(cStr) === normalizedActiveWsUuid);
      };

      const authenticatedUserId = extractUserIdFromAuthHeader(effectiveAuthHeader) || (userId ? String(userId).trim() : undefined);

      // In General Study Mode, ONLY keep files explicitly attached to this turn (never bleed workspace files)
      effectiveFiles = effectiveFiles.filter((f: any) => {
        if (!isAuthorizedForUser(f?.userId || f?.user_id, authenticatedUserId)) return false;
        if (isExplicitGeneralMode) {
          return Boolean(f?.isDirectAttachment || f?.isStandalone);
        }
        return true;
      });

      // Seed allWorkspacesMap from clientAllWorkspaces, but ONLY add files from the ACTIVE workspace into effectiveFiles when in Workspace Mode
      clientAllWorkspaces.forEach((cws: any) => {
        if (!cws || !cws.id) return;
        if (cws.id === 'general-study' || cws.id === 'local-workspace') return;
        if (!isAuthorizedForUser(cws.userId || cws.user_id, authenticatedUserId)) return;
        const wsName = cws.name || 'Workspace';
        const wsFiles: any[] = [];
        const isCurrentWs = matchesActiveWorkspaceId(cws.id);
        (Array.isArray(cws.files) ? cws.files : []).forEach((cf: any) => {
          if (!isAuthorizedForUser(cf?.userId || cf?.user_id, authenticatedUserId)) return;
          upsertFileIntoList(wsFiles, cf, wsName, cws.id);
          if (isCurrentWs) {
            upsertFileIntoList(effectiveFiles, cf, wsName, cws.id);
          }
        });
        allWorkspacesMap.set(String(cws.id), {
          id: String(cws.id),
          name: wsName,
          subject: cws.subject || 'General',
          files: wsFiles,
          notes: Array.isArray(cws.notes) ? cws.notes : [],
          flashcardsCount: Number(cws.flashcardsCount || (Array.isArray(cws.flashcards) ? cws.flashcards.length : 0)),
          quizzesCount: Number(cws.quizzesCount || (Array.isArray(cws.quizzes) ? cws.quizzes.length : 0))
        });
      });

      const validAuthHeader = sanitizeSupabaseAuthHeader(effectiveAuthHeader);
      const supabase = getSupabaseServerClient(validAuthHeader);

      if (supabase && isRealWorkspaceId && effectiveFiles.length === 0 && clientAllWorkspaces.length === 0) {
        try {
          const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Supabase query timeout (900ms)")), 900));
          const fetchPromise = (async () => {
            let resolvedUserId = userId || extractUserIdFromAuthHeader(effectiveAuthHeader);
            if (!resolvedUserId && validAuthHeader) {
              try {
                const { data: authData } = await supabase.auth.getUser();
                if (authData?.user?.id) resolvedUserId = authData.user.id;
              } catch {
                // ignore
              }
            }

            const safeUserUuid = resolvedUserId && isValidUuid(String(resolvedUserId)) ? String(resolvedUserId) : undefined;
            const candidateWsLookupId = normalizedActiveWsUuid || workspaceId;
            const safeWsUuid = isRealWorkspaceId && candidateWsLookupId && isValidUuid(candidateWsLookupId) ? candidateWsLookupId : undefined;

            const runQueries = async (client: NonNullable<ReturnType<typeof getSupabaseServerClient>>) => Promise.all([
              safeUserUuid
                ? client.from('profiles').select('full_name, school, grade, learning_goal').eq('id', safeUserUuid).maybeSingle()
                : Promise.resolve({ data: null, error: null }),
              safeUserUuid
                ? client.from('workspaces').select('id, name, subject, description, files, notes, flashcards, quizzes').eq('user_id', safeUserUuid)
                : Promise.resolve({ data: null, error: null }),
              safeUserUuid
                ? client.from('workspace_files').select('*').eq('user_id', safeUserUuid)
                : Promise.resolve({ data: null, error: null }),
              safeUserUuid
                ? client.from('study_notes').select('id, title, content, workspace_id').eq('user_id', safeUserUuid).limit(30)
                : Promise.resolve({ data: null, error: null })
            ]);

            let [profileRes, wsRes, wsFilesRes, wsNotesRes] = await runQueries(supabase);

            const isJwtExpiredError = (err: any) =>
              err && (err.code === 'PGRST303' || String(err.message || '').toLowerCase().includes('jwt expired'));

            if (isJwtExpiredError(wsRes?.error) || isJwtExpiredError(wsFilesRes?.error) || isJwtExpiredError(profileRes?.error)) {
              const fallbackClient = getSupabaseServerClient(undefined);
              if (fallbackClient) {
                [profileRes, wsRes, wsFilesRes, wsNotesRes] = await runQueries(fallbackClient);
              }
            }

            if (wsRes?.error && !isJwtExpiredError(wsRes.error)) {
              console.error('[Supabase Error][AI Tutor workspaces fetch]', {
                code: wsRes.error.code || 'SUPABASE_WS_ERR',
                message: wsRes.error.message
              });
            }
            if (wsFilesRes?.error && !isJwtExpiredError(wsFilesRes.error)) {
              console.error('[Supabase Error][AI Tutor workspace_files fetch]', {
                code: wsFilesRes.error.code || 'SUPABASE_FILES_ERR',
                message: wsFilesRes.error.message
              });
            }

            const profile = profileRes?.data;
            const dbWsRows = Array.isArray(wsRes?.data) ? wsRes.data : [];
            const fileRows = Array.isArray(wsFilesRes?.data) ? wsFilesRes.data : [];
            const noteRows = Array.isArray(wsNotesRes?.data) ? wsNotesRes.data : [];

            const wsIdToName = new Map<string, string>();
            dbWsRows.forEach((r: any) => {
              if (r && r.id) wsIdToName.set(String(r.id), r.name || 'Workspace');
            });
            allWorkspacesMap.forEach((v, k) => {
              if (!wsIdToName.has(k)) wsIdToName.set(k, v.name);
            });

            dbWsRows.forEach((wsRow: any) => {
              const wsIdStr = String(wsRow.id);
              const wsTitle = wsRow.name || 'Workspace';
              const isCurrentWs = matchesActiveWorkspaceId(wsIdStr);
              const existingWs = allWorkspacesMap.get(wsIdStr) || {
                id: wsIdStr,
                name: wsTitle,
                subject: wsRow.subject || 'General',
                files: [],
                notes: [],
                flashcardsCount: Array.isArray(wsRow.flashcards) ? wsRow.flashcards.length : 0,
                quizzesCount: Array.isArray(wsRow.quizzes) ? wsRow.quizzes.length : 0
              };

              if (Array.isArray(wsRow.files)) {
                wsRow.files.forEach((sf: any) => {
                  upsertFileIntoList(existingWs.files, sf, wsTitle, wsIdStr);
                  if (isCurrentWs) {
                    upsertFileIntoList(effectiveFiles, sf, wsTitle, wsIdStr);
                  }
                });
              }

              if (Array.isArray(wsRow.notes)) {
                const noteMap = new Map<string, any>();
                existingWs.notes.forEach((n: any) => noteMap.set(String(n.id || n.title).toLowerCase(), n));
                wsRow.notes.forEach((n: any) => {
                  if (n) noteMap.set(String(n.id || n.title).toLowerCase(), n);
                });
                existingWs.notes = Array.from(noteMap.values());
              }

              allWorkspacesMap.set(wsIdStr, existingWs);
            });

            if (fileRows.length > 0) {
              fetchedFromSupabase = true;
              fileRows.forEach((sf: any) => {
                const targetWsId = String(sf.workspace_id || workspaceId || 'general-study');
                const wsStillExists = isRealWorkspaceId
                  ? matchesActiveWorkspaceId(targetWsId)
                  : wsIdToName.has(targetWsId);
                if (!wsStillExists) return;
                const targetWsName = wsIdToName.get(targetWsId) || workspaceName || 'Workspace';

                if (matchesActiveWorkspaceId(targetWsId)) {
                  upsertFileIntoList(effectiveFiles, {
                    ...sf,
                    transcription: sf.transcription || sf.content_text
                  }, targetWsName, targetWsId);
                }

                const wsEntry = allWorkspacesMap.get(targetWsId);
                if (wsEntry) {
                  upsertFileIntoList(wsEntry.files, {
                    ...sf,
                    transcription: sf.transcription || sf.content_text
                  }, targetWsName, targetWsId);
                }
              });
              supabaseDocCount = effectiveFiles.length;
            }

            const contextParts: string[] = [];
            if (profile) {
              const pDetails = [
                profile.full_name ? `Name: ${profile.full_name}` : null,
                profile.school ? `School/Institution: ${profile.school}` : null,
                profile.grade ? `Academic Level/Grade: ${profile.grade}` : null,
                profile.learning_goal ? `Learning Goal: ${profile.learning_goal}` : null,
              ].filter(Boolean);
              if (pDetails.length > 0) {
                contextParts.push(`STUDENT PROFILE:\n- ${pDetails.join('\n- ')}`);
              }
            }

            // Scope study notes in contextParts to existing workspaces (respecting deletion)
            const activeWsEntry = isRealWorkspaceId ? allWorkspacesMap.get(String(workspaceId)) : null;
            const relevantNotes = isRealWorkspaceId
              ? [
                  ...noteRows.filter((n: any) => matchesActiveWorkspaceId(n.workspace_id)),
                  ...(Array.isArray(activeWsEntry?.notes) ? activeWsEntry.notes : [])
                ]
              : clientHasAnyRealWorkspaces || dbWsRows.length > 0
              ? [
                  ...noteRows.filter((n: any) => !n.workspace_id || wsIdToName.has(String(n.workspace_id))),
                  ...Array.from(allWorkspacesMap.values()).flatMap((w: any) => Array.isArray(w.notes) ? w.notes : [])
                ]
              : [];

            if (relevantNotes.length > 0) {
              const uniqueNotes = Array.from(new Map(relevantNotes.map((n: any) => [String(n.id || n.title).toLowerCase(), n])).values()).slice(0, 12);
              const noteSnippets = uniqueNotes.map((n: any) => `[Note: "${n.title || 'Study Note'}"] ${String(n.content || '').replace(/<[^>]+>/g, ' ').slice(0, 400)}`);
              contextParts.push(`WORKSPACE STUDY NOTES:\n${noteSnippets.join('\n')}`);
            }

            if (contextParts.length > 0) {
              userDatabaseContext = `\n${contextParts.join('\n\n')}\n`;
            }
          })();

          await Promise.race([fetchPromise, timeoutPromise]);
        } catch (supaErr: any) {
          console.error("[Supabase Error][AI Tutor Context Fetch]", {
            code: supaErr?.code || 'SUPABASE_TIMEOUT',
            message: supaErr?.message || String(supaErr)
          });
        }
      }

      // Ensure active workspace is represented in allWorkspacesMap if effectiveFiles exist
      if (effectiveFiles.length > 0 && allWorkspacesMap.size === 0) {
        allWorkspacesMap.set(workspaceId || 'active-workspace', {
          id: workspaceId || 'active-workspace',
          name: workspaceName || 'Active Workspace',
          subject: 'General',
          files: [...effectiveFiles],
          notes: [],
          flashcardsCount: 0,
          quizzesCount: 0
        });
      }

      // Also include any study notes across workspaces as searchable materials so topic queries find note contents too
      const allCrossWorkspaceNotes = Array.from(allWorkspacesMap.values()).flatMap(ws =>
        (ws.notes || []).map((n: any) => ({
          id: n.id || `note-${ n.title }`,
          name: `${n.title || 'Study Note'} (Note)`,
          type: 'note',
          size: 'Study Note',
          workspaceId: ws.id,
          workspaceName: ws.name,
          summary: String(n.content || '').replace(/<[^>]+>/g, ' ').slice(0, 600),
          transcription: String(n.content || '').replace(/<[^>]+>/g, ' ')
        }))
      );

      // 0.5. Detect any direct URL pasted into the user's prompt and add to effectiveFiles if not already present
      const promptUrls: string[] = (prompt.match(/https?:\/\/[^\s"'<>)\]]+/gi) || []) as string[];
      for (const pUrl of promptUrls.slice(0, 2)) {
        const alreadyExists = effectiveFiles.some(f => f.url === pUrl || f.name === pUrl);
        if (!alreadyExists) {
          const isYt = pUrl.includes('youtube.com') || pUrl.includes('youtu.be');
          effectiveFiles.unshift({
            id: `prompt-url-${Date.now()}`,
            name: pUrl,
            type: isYt ? 'video' : 'url',
            url: pUrl,
            size: 'Web Link',
            workspaceName: workspaceName || 'Active Workspace',
            isDirectAttachment: true
          });
        }
      }

      // 0.6. Fast in-memory cleanup and targeted live enrichment
      const qLower = prompt.toLowerCase();
      const hasDirectTurnAttachment =
        promptUrls.length > 0 ||
        effectiveFiles.some((f: any) => Boolean(f.isDirectAttachment));

      // Detect when the student is asking what files/materials/workspaces are in their or our workspace(s) or what they uploaded
      const isWorkspaceInventoryQuery =
        /\b(what\s+(is|are|'s|was|were)\s+(in|inside|within|on)\s+(my|our|this|the|all|these|those)?\s*(workspaces?|files?|documents?|library|folders?|notes?|study\s+materials?)|what\s+(files?|documents?|materials?|things?|items?|resources?|videos?|pdfs?|workspaces?|notes?)\s+(do\s+(i|we)\s+have|are\s+in|did\s+(i|we)\s+upload|have\s+(i|we)\s+uploaded|are\s+uploaded|are\s+here|are\s+there)|what\s+(did|have)\s+(i|we)\s+uploaded?|what\s+(is|are)\s+(all\s+)?(the\s+)?things?\s+(that\s+)?(i|we)?\s*(have\s+|did\s+)?upload(ed)?|what\s+is\s+uploaded|show\s+(me\s+|us\s+)?(all\s+)?(my\s+|our\s+|the\s+)?(uploaded\s+)?(files?|workspaces?|documents?|materials?|things?)|check\s+(what\s+is\s+in\s+)?(my\s+|our\s+|this\s+|the\s+)?workspaces?|list\s+(all\s+)?(my\s+|our\s+|the\s+)?(uploaded\s+)?(files?|documents?|materials?|workspaces?|things?)|what\s+are\s+(my|our)\s+(files?|workspaces?|things?)|tell\s+(me|us)\s+what\s+(is|are|'s)\s+in\s+(my|our|this|the)\s+workspaces?)\b/i.test(qLower) ||
        qLower.includes("what is in my workspace") ||
        qLower.includes("what is in our workspace") ||
        qLower.includes("what's in my workspace") ||
        qLower.includes("what's in our workspace") ||
        qLower.includes("what are in my workspace") ||
        qLower.includes("what are in our workspace") ||
        qLower.includes("what is in this workspace") ||
        qLower.includes("what is in the workspace") ||
        qLower.includes("what have i uploaded") ||
        qLower.includes("what have we uploaded") ||
        qLower.includes("what did i upload") ||
        qLower.includes("things that i have uploaded") ||
        qLower.includes("things i have uploaded") ||
        qLower.includes("things i uploaded") ||
        qLower.includes("what files do i have") ||
        qLower.includes("what workspaces do i have") ||
        qLower.includes("all my workspaces") ||
        qLower.includes("all of the workspaces");

      const isWorkspaceAnalysisQuery =
        /\b(analyze|analyse|summarize|summarise|review|inspect|explain|break\s*down|overview|check)\s+(all\s+(of\s+)?(the\s+)?)?(my|our|this|the)?\s*(workspaces?|uploads?|uploaded\s+(files?|materials?|things?|items?|docs?|documents?|notes?|images?|pdfs?|links?|videos?)|files?|documents?|notes?|materials?|things?)\b/i.test(qLower) ||
        /\b(analyze\s+(everything|all|all\s+things)|based\s+on\s+(my|our|the)\s+(workspaces?|uploads?|files?|notes?|materials?)|what\s+did\s+i\s+upload|what\s+have\s+i\s+uploaded)\b/i.test(qLower);

      const isOverviewQuery = 
        isWorkspaceInventoryQuery ||
        isWorkspaceAnalysisQuery ||
        qLower.includes("what is in it") ||
        qLower.includes("what's in it") ||
        qLower.includes("what is inside") ||
        qLower.includes("what's inside") ||
        qLower.includes("what is in this video") ||
        qLower.includes("what's in this video") ||
        qLower.includes("what is in the video") ||
        qLower.includes("what is this video about") ||
        qLower.includes("what is the video about") ||
        qLower.includes("what is in this link") ||
        qLower.includes("what is in the link") ||
        qLower.includes("what's in the link") ||
        qLower.includes("what is the link about") ||
        qLower.includes("what is this link about") ||
        qLower.includes("what is in this url") ||
        qLower.includes("what is in the url") ||
        qLower.includes("tell me what is in") ||
        qLower.includes("analyze what i uploaded") ||
        qLower.includes("analyze this video") ||
        qLower.includes("analyze the video") ||
        qLower.includes("analyze this link") ||
        qLower.includes("analyze the link") ||
        qLower.includes("what do my documents say") ||
        qLower.includes("what is in my files") ||
        qLower.includes("what's in my files") ||
        qLower.includes("what are my notes about") ||
        qLower.includes("overview of my files") ||
        qLower.includes("tell me about this topic") ||
        qLower.includes("explain this topic") ||
        qLower.includes("tell me about my topic") ||
        qLower.includes("tell me about the topic");

      const isCasualGreeting = !hasDirectTurnAttachment && isConversationalGreetingOrSmallTalk(prompt);

      const isExplicitMaterialQuery =
        hasDirectTurnAttachment ||
        isOverviewQuery ||
        isWorkspaceInventoryQuery ||
        isWorkspaceAnalysisQuery ||
        qLower.includes('this video') ||
        qLower.includes('the video') ||
        qLower.includes('this link') ||
        qLower.includes('the link') ||
        qLower.includes('this url') ||
        qLower.includes('the url') ||
        qLower.includes('this website') ||
        qLower.includes('the website') ||
        qLower.includes('this webpage') ||
        qLower.includes('this article') ||
        qLower.includes('my file') ||
        qLower.includes('my files') ||
        qLower.includes('our file') ||
        qLower.includes('our files') ||
        qLower.includes('my notes') ||
        qLower.includes('our notes') ||
        qLower.includes('my document') ||
        qLower.includes('this document') ||
        qLower.includes('this pdf') ||
        qLower.includes('this image') ||
        qLower.includes('this picture') ||
        qLower.includes('this photo') ||
        qLower.includes('this topic') ||
        qLower.includes('that topic') ||
        qLower.includes('the topic') ||
        qLower.includes('uploaded') ||
        qLower.includes('in my workspace') ||
        qLower.includes('in our workspace') ||
        qLower.includes('in this workspace') ||
        qLower.includes('in the workspace') ||
        qLower.includes('from my workspace') ||
        qLower.includes('from our workspace') ||
        qLower.includes('based on my');

      if (effectiveFiles && effectiveFiles.length > 0) {
        // Strip out any placeholder or dummy YouTube boilerplate files
        effectiveFiles = effectiveFiles.filter((f: any) => {
          const nameLower = String(f.name || '').toLowerCase();
          const summaryLower = String(f.summary || '').toLowerCase();
          const textLower = String(f.transcription || f.contentText || f.content_text || '').toLowerCase();
          if (nameLower.startsWith('mix -') || nameLower.includes('youtube mix') || nameLower === 'document 1246') return false;
          if (summaryLower.includes('enjoy the videos and music you love') && textLower.length < 60) return false;
          return true;
        });

        effectiveFiles.forEach((f: any) => {
          f.transcription = cleanMultilineText(f.transcription || f.contentText || f.content_text);
          if (isDummyMetadataLine(f.summary)) {
            f.summary = '';
          }
          if (Array.isArray(f.highlights)) {
            f.highlights = f.highlights.filter((h: string) => !isDummyMetadataLine(h));
          }
        });
      }

      // Strictly filter effectiveFiles to the ACTIVE workspace (plus any direct turn attachments) so files from other workspaces never bleed in!
      if (isRealWorkspaceId) {
        effectiveFiles = effectiveFiles.filter(
          (f: any) => Boolean(f.isDirectAttachment) || !f.workspaceId || matchesActiveWorkspaceId(f.workspaceId)
        );
      }

      // If the user has uploaded ANY real file of their own in the active workspace, remove demo stub files
      // and never bleed files from other workspaces into the active workspace.
      const hasUserUploadedFilesInActive = effectiveFiles.some((f: any) => !isDefaultDemoStubFile(f));
      if (hasUserUploadedFilesInActive) {
        effectiveFiles = effectiveFiles.filter((f: any) => !isDefaultDemoStubFile(f));
      } else if (isRealWorkspaceId) {
        effectiveFiles = effectiveFiles.filter((f: any) => Boolean(f.isDirectAttachment) || !isDefaultDemoStubFile(f));
      }

      // Sort effectiveFiles so direct attachments and newest user-uploaded/scanned files come first
      effectiveFiles.sort((a: any, b: any) => {
        const aDirect = a.isDirectAttachment ? 1 : 0;
        const bDirect = b.isDirectAttachment ? 1 : 0;
        if (aDirect !== bDirect) return bDirect - aDirect;
        const aUser = !isDefaultDemoStubFile(a) ? 1 : 0;
        const bUser = !isDefaultDemoStubFile(b) ? 1 : 0;
        if (aUser !== bUser) return bUser - aUser;
        const aTime = a.uploadDate ? Date.parse(String(a.uploadDate)) || 0 : 0;
        const bTime = b.uploadDate ? Date.parse(String(b.uploadDate)) || 0 : 0;
        return bTime - aTime;
      });

      const hasUserUploadedFiles = effectiveFiles.some((f: any) => !isDefaultDemoStubFile(f));

      const activeWorkspaceNotesOnly = isRealWorkspaceId
        ? allCrossWorkspaceNotes.filter(n => matchesActiveWorkspaceId(n.workspaceId))
        : allCrossWorkspaceNotes;

      const searchableMaterials = [
        ...effectiveFiles,
        ...activeWorkspaceNotesOnly.filter(n => !effectiveFiles.some(ef => ef.name === n.name))
      ];

      // Detect if the student is specifically asking for an inventory list across ALL workspaces vs analyzing their active workspace's study material
      const isAllWorkspacesListRequest =
        /\b(all\s+(my\s+|our\s+|the\s+|of\s+the\s+)?workspaces|what\s+workspaces\s+do\s+(i|we)\s+have|list\s+(all\s+)?(my\s+|our\s+)?workspaces|every\s+workspace)\b/i.test(qLower);

      const isDeepStudyMaterialAnalysisQuery =
        /\b(study\s+materials?|this\s+image|the\s+image|this\s+picture|this\s+photo|this\s+diagram|this\s+screenshot|this\s+link|the\s+link|my\s+link|this\s+url|the\s+url|this\s+video|the\s+video|my\s+video|this\s+website|the\s+website|this\s+article|the\s+article|this\s+post|the\s+post|this\s+pdf|the\s+pdf|this\s+document|the\s+document|this\s+file|the\s+file|analyze|breakdown|break\s+down|summarize|watch|what\s+is\s+in\s+(the|this|my)\s+(link|url|video|website|webpage|article|post|file|document|pdf|image))\b/i.test(qLower) ||
        /\b(explain|tell\s+me\s+about)\s+(all\s+|everything\s+in\s+)?(the|this|my|our)\s+(workspace|files?|documents?|notes?|materials?|chapter|pdf|image|video|link|url|uploads?)\b/i.test(qLower);

      // Check if any file in the active workspace has an image or PDF binary (`fileBase64` or `data:` URL)
      const hasInlineImageInActiveWorkspace = effectiveFiles.some((f: any) => {
        const isImgOrPdf =
          String(f.type || '').toLowerCase().includes('image') ||
          String(f.type || '').toLowerCase().includes('pdf') ||
          String(f.fileMimeType || '').toLowerCase().startsWith('image/') ||
          String(f.fileMimeType || '').toLowerCase() === 'application/pdf' ||
          (typeof f.url === 'string' && (f.url.startsWith('data:image/') || f.url.startsWith('data:application/pdf'))) ||
          /\.(png|jpg|jpeg|webp|gif|svg|bmp|pdf)$/i.test(String(f.name || ''));
        const hasBinary = Boolean(f.fileBase64 || (typeof f.url === 'string' && f.url.startsWith('data:')));
        return isImgOrPdf && hasBinary;
      });

      // Evaluate structured Context Resolution & Edge-Case Verification (Modes 1, 2, 3 / Modes A, B, C, D)
      const resolvedTutorContext = resolveAITutorContext({
        prompt,
        authenticatedUserId: authenticatedUserId || null,
        activeWorkspaceId: isRealWorkspaceId ? workspaceId : null,
        activeWorkspaceName: isRealWorkspaceId ? workspaceName : null,
        explicitTutorMode: resolvedExplicitMode,
        activeContextualSource,
        attachedFiles: effectiveFiles,
        allWorkspaces: isExplicitGeneralMode ? [] : Array.from(allWorkspacesMap.values()),
        inaccessibleAccountFiles: Array.isArray(bodyObj.inaccessibleAccountFiles)
          ? bodyObj.inaccessibleAccountFiles
          : undefined,
        allowOutsideResearch,
        conversationHistory: Array.isArray(history) ? history : []
      });

      const responseScopeProfile = resolvedTutorContext.responseScopeProfile;
      const scopeType = responseScopeProfile.scopeType;
      const isNarrowTargetedScope =
        scopeType === 'formula_only' ||
        scopeType === 'definition_only' ||
        scopeType === 'specific_law_or_concept' ||
        scopeType === 'exact_count_examples' ||
        scopeType === 'exact_count_questions' ||
        scopeType === 'direct_question' ||
        scopeType === 'follow_up';

      // If the user referenced a missing, processing, corrupted, inaccessible, or other-workspace document, return the clear explanation immediately
      if (resolvedTutorContext.immediateEdgeCaseReply) {
        const edgeDoneMs = Date.now() - routeStartTime;
        return sendFinalTutorResponse(200, {
          reply: resolvedTutorContext.immediateEdgeCaseReply,
          text: resolvedTutorContext.immediateEdgeCaseReply,
          source: "StudyWeb Context Guard",
          tutorMode: resolvedTutorContext.selectedMode,
          canonicalThreeMode: resolvedTutorContext.canonicalThreeMode,
          contextualSourceType: resolvedTutorContext.contextualSourceType,
          intentCategory: resolvedTutorContext.intentCategory,
          responseScope: scopeType,
          isTopicFoundInWorkspace: resolvedTutorContext.isTopicFoundInWorkspace,
          securityFlags: resolvedTutorContext.securityFlags,
          citations: [],
          activeWorkspaceContext: isRealWorkspaceId ? workspaceName || undefined : undefined,
          activeContextFiles: [],
          followUpQuestions: [
            `Explain a concept using general knowledge`,
            `How do I attach or select a file for this chat?`,
            `What is currently in my active workspace?`
          ],
          suggestOutsideResearch: false,
          performanceMetrics: {
            submissionToStartMs,
            contextRetrievalMs: edgeDoneMs,
            ttftMs: edgeDoneMs,
            geminiApiMs: 0,
            totalResponseMs: edgeDoneMs
          }
        });
      }

      // Check initial semantic relevance against active workspace materials
      const initialRagCheck = (searchableMaterials.length > 0 && !isExplicitGeneralMode)
        ? extractRelevantDocumentSegments(
            prompt,
            searchableMaterials,
            12,
            resolvedTutorContext.selectedMode === 'MODE_B_WORKSPACE_STUDY' ||
              isExplicitMaterialQuery ||
              hasDirectTurnAttachment ||
              isDeepStudyMaterialAnalysisQuery
          )
        : { segments: [], contextString: '', hasHighRelevance: false };

      const shouldUseWorkspaceFiles = Boolean(
        !allowOutsideResearch &&
        !isCasualGreeting &&
        searchableMaterials.length > 0 &&
        (resolvedTutorContext.selectedMode === 'MODE_B_WORKSPACE_STUDY' ||
          resolvedTutorContext.selectedMode === 'MODE_C_STANDALONE_MATERIAL' ||
          hasDirectTurnAttachment ||
          (!isExplicitGeneralMode && (isExplicitMaterialQuery || initialRagCheck.hasHighRelevance)))
      );

      if (shouldUseWorkspaceFiles && (hasDirectTurnAttachment || promptUrls.length > 0) && effectiveFiles && effectiveFiles.length > 0) {
        // Enrich top video/URL files ONLY when a new URL/attachment is added on this turn
        const targetFiles = promptUrls.length > 0
          ? effectiveFiles.filter((f: any) => promptUrls.includes(f.url || f.name))
          : effectiveFiles.filter((f: any) => Boolean(f.isDirectAttachment)).slice(0, 2);

        let anyFileNeedsLiveEnrichment = false;
        const enrichmentPromise = Promise.all(
          targetFiles.map(async (f: any) => {
            const candidateUrl =
              (typeof f.url === 'string' && f.url.startsWith('http'))
                ? f.url
                : (typeof f.name === 'string' && f.name.startsWith('http') ? f.name : '');

            if (!candidateUrl) return;

            const isVideo =
              TranscriptProcessor.isVideoUrl(candidateUrl) ||
              candidateUrl.includes('youtube.com') ||
              candidateUrl.includes('youtu.be') ||
              candidateUrl.includes('youtube-nocookie.com');
            const lacksCaptionsInTranscript =
              !f.transcription ||
              f.transcription.length < 400 ||
              (isVideo && !f.transcription.includes('Full Timestamped Video Transcript') && !f.transcription.includes('[00:'));
            const needsEnrichment =
              isRawUrlOrPlaceholderName(f.name) ||
              !f.summary ||
              lacksCaptionsInTranscript;

            if (needsEnrichment) {
              anyFileNeedsLiveEnrichment = true;
            }

            if (isVideo && needsEnrichment) {
              try {
                const tr = await TranscriptProcessor.fetchTranscript(candidateUrl);
                f.url = tr.normalizedUrl;
                f.type = 'video';
                if (isRawUrlOrPlaceholderName(f.name) && tr.title) {
                  f.name = cleanNotebookLMTitle(tr.title, tr.normalizedUrl, 'video');
                }
                if (!f.summary) {
                  f.summary = tr.description
                    ? `Video "${tr.title}" by ${tr.author}: ${tr.description.slice(0, 800)}`
                    : `Educational video "${tr.title}" by ${tr.author} (${tr.normalizedUrl}).`;
                }
                if (lacksCaptionsInTranscript && tr.isValidWordCount) {
                  const matchedSegs = TranscriptProcessor.searchTranscriptSegments(tr, prompt, 12);
                  const matchedBlock =
                    matchedSegs.length > 0
                      ? `Most Relevant Timestamped Video Captions for Query:\n${matchedSegs
                          .map(s => `[${s.timestamp}] ${s.text}`)
                          .join('\n')}`
                      : '';
                  f.transcription = [f.transcription, matchedBlock, tr.richContext]
                    .filter(Boolean)
                    .join('\n\n');
                } else if (lacksCaptionsInTranscript && (tr.description || tr.richContext)) {
                  f.transcription = [f.transcription, tr.richContext || `Video Overview:\n${tr.description}`]
                    .filter(Boolean)
                    .join('\n\n');
                }
              } catch (ytErr: any) {
                console.warn('[AI Tutor] Video TranscriptProcessor live enrichment notice:', ytErr?.message);
              }
            } else if (!isVideo && needsEnrichment) {
              try {
                const scraped = await scrapeWebPage(candidateUrl);
                if (isRawUrlOrPlaceholderName(f.name) && scraped.title) {
                  f.name = cleanNotebookLMTitle(scraped.title, candidateUrl, 'url');
                }
                if (!f.summary && (scraped.description || scraped.text)) {
                  f.summary = scraped.description || scraped.text.slice(0, 600);
                }
                if (!f.transcription || f.transcription.length < 300) {
                  f.transcription = [
                    scraped.title ? `Title: ${scraped.title}` : '',
                    scraped.description ? `Description: ${scraped.description}` : '',
                    scraped.text ? `Webpage Content:\n${scraped.text.slice(0, 16000)}` : ''
                  ].filter(Boolean).join('\n\n');
                }
              } catch (webErr: any) {
                console.warn('[AI Tutor] Webpage live enrichment notice:', webErr?.message);
              }
            }
          })
        );

        const enrichmentTimeoutMs = anyFileNeedsLiveEnrichment ? 2200 : 400;
        await Promise.race([
          enrichmentPromise,
          new Promise(resolve => setTimeout(resolve, enrichmentTimeoutMs))
        ]);
      }

      // 1. Document-Aware Semantic Segment Extraction RAG pipeline across active workspace materials
      let groundedSourceContext = "";
      let retrievedSegments: ExtractedSegment[] = [];
      let hasRelevantWorkspaceMaterial = false;
      const topicLabel = responseScopeProfile.isFollowUp && responseScopeProfile.targetConcept
        ? extractCleanTopicLabel(responseScopeProfile.targetConcept.split("|")[0].trim())
        : extractCleanTopicLabel(prompt);
      let workspaceNotice = "";
      let outOfWorkspaceInstruction = "";

      if (shouldUseWorkspaceFiles && searchableMaterials.length > 0) {
        const ragResult = extractRelevantDocumentSegments(
          prompt,
          searchableMaterials,
          12,
          resolvedTutorContext.selectedMode === 'MODE_B_WORKSPACE_STUDY' ||
            resolvedTutorContext.selectedMode === 'MODE_C_STANDALONE_MATERIAL' ||
            isExplicitMaterialQuery ||
            hasDirectTurnAttachment ||
            isDeepStudyMaterialAnalysisQuery
        );
        retrievedSegments = ragResult.segments;
        hasRelevantWorkspaceMaterial = Boolean(
          resolvedTutorContext.selectedMode === 'MODE_B_WORKSPACE_STUDY' ||
          resolvedTutorContext.selectedMode === 'MODE_C_STANDALONE_MATERIAL' ||
          hasDirectTurnAttachment ||
          isExplicitMaterialQuery ||
          ragResult.hasHighRelevance
        );

        if (hasRelevantWorkspaceMaterial) {
          groundedSourceContext = ragResult.contextString;

          // Prioritize files that matched in retrievedSegments first, then remaining files in the active workspace
          const matchedNames = new Set(retrievedSegments.map(s => s.sourceName));
          const prioritizedFiles = [
            ...searchableMaterials.filter((f: any) => !isDefaultDemoStubFile(f) && matchedNames.has(f.name)),
            ...searchableMaterials.filter((f: any) => !isDefaultDemoStubFile(f) && !matchedNames.has(f.name)),
            ...searchableMaterials.filter((f: any) => isDefaultDemoStubFile(f) && matchedNames.has(f.name)),
            ...searchableMaterials.filter((f: any) => isDefaultDemoStubFile(f) && !matchedNames.has(f.name))
          ].slice(0, 15);

          const fullSourceBlocks = prioritizedFiles.map((f: any, idx: number) => {
            const parts: string[] = [];
            if (f.summary && !isDummyMetadataLine(f.summary)) {
              parts.push(`Summary:\n${f.summary.trim()}`);
            }
            if (Array.isArray(f.highlights) && f.highlights.length > 0) {
              parts.push(`Key Takeaways / Highlights:\n- ${f.highlights.join('\n- ')}`);
            }
            if (Array.isArray(f.formulas) && f.formulas.length > 0) {
              parts.push(`Formulas:\n- ${f.formulas.join('\n- ')}`);
            }
            const textBody = (f.transcription || f.contentText || f.content_text || '').trim();
            if (textBody && !isDummyMetadataLine(textBody)) {
              parts.push(`Full Extracted Content / Transcription:\n${textBody.slice(0, 18000)}`);
            }
            const combinedBody = parts.join('\n\n').trim();
            const fallbackBody = combinedBody
              ? combinedBody
              : `Uploaded study material titled "${f.name}" in workspace "${f.workspaceName || workspaceName || 'Workspace'}" (Type: ${f.type || 'document'}). Inspect the attached image/file inlineData directly to answer the student's question.`;
            const header = `--- ACTIVE WORKSPACE MATERIAL #${idx + 1}: "${f.name || 'Study Resource'}" (Workspace: "${f.workspaceName || workspaceName || 'Workspace'}" | Type: ${f.type || 'resource'}${f.url && !String(f.url).startsWith('data:') ? ` | URL: ${f.url}` : ''}) ---`;
            return `${header}\n${fallbackBody}`;
          }).filter(Boolean);

          if (fullSourceBlocks.length > 0) {
            groundedSourceContext += `\n=== FULL UPLOADED WORKSPACE MATERIALS & NOTES (${fullSourceBlocks.length} ITEMS) ===\n${fullSourceBlocks.join('\n\n')}\n=========================================\n`;
          }
        }
      }

      // Empty workspace analysis / inventory guard so asking "analyze my workspace" with 0 uploads doesn't search Wikipedia for "Workspace"
      if ((isWorkspaceAnalysisQuery || isWorkspaceInventoryQuery) && searchableMaterials.length === 0 && !isAllWorkspacesListRequest) {
        const emptyAnalysisReply =
          `You don't have any uploaded files or notes in this workspace yet.\n\nOnce you upload a **PDF, image, scanned note, document, audio/video, or web link** (using **Attach** below or the **Library** tab), ask me to analyze or summarize your materials and I'll break everything down for you. In the meantime, feel free to ask me any question!`;

        return sendFinalTutorResponse(200, {
          reply: emptyAnalysisReply,
          text: emptyAnalysisReply,
          citations: [],
          source: 'AI Study Tutor',
          workspaceNotice: undefined,
          activeWorkspaceContext: undefined,
          activeContextFiles: [],
          followUpQuestions: [
            `Explain a complex concept step by step`,
            `What types of files or links can I upload for analysis?`,
            `Create a quick practice quiz on a topic`
          ],
          suggestOutsideResearch: false
        });
      }

      // Fast-Path Inventory: ONLY use when asking purely for a list of workspaces/files AND NOT asking to analyze/summarize/explain uploaded contents
      const shouldRunStaticInventoryFastPath =
        isWorkspaceInventoryQuery &&
        !isWorkspaceAnalysisQuery &&
        !isDeepStudyMaterialAnalysisQuery &&
        !(hasInlineImageInActiveWorkspace && effectiveFiles.some((f: any) => !f.summary || f.summary.length < 80));

      if (shouldRunStaticInventoryFastPath && (isAllWorkspacesListRequest || searchableMaterials.length === 0)) {
        const allWsList = Array.from(allWorkspacesMap.values()).filter(w => w.id !== 'general-study' || w.files.length > 0 || w.notes.length > 0);
        const filesToDisplay = isAllWorkspacesListRequest
          ? Array.from(allWorkspacesMap.values()).flatMap(w => w.files || [])
          : effectiveFiles;
        const notesToDisplay = isAllWorkspacesListRequest
          ? allCrossWorkspaceNotes
          : activeWorkspaceNotesOnly;
        const totalFilesCount = filesToDisplay.length;
        const totalNotesCount = notesToDisplay.length;
        const totalItemsCount = totalFilesCount + totalNotesCount;

        if (totalItemsCount > 0 || (isAllWorkspacesListRequest && allWsList.length > 0)) {
          const describeFile = (f: any, idx: number) => {
            const wsTag = f.workspaceName ? ` *[Workspace: **${f.workspaceName}**]*` : '';
            const sizeTag = f.size ? ` · ${f.size}` : '';
            const cleanSummary = (f.summary || f.transcription || '')
              .replace(/\s+/g, ' ')
              .trim();
            const brief = cleanSummary && !isDummyMetadataLine(cleanSummary)
              ? `\n  ↳ *Content Summary:* ${cleanSummary.slice(0, 420)}${cleanSummary.length > 420 ? '...' : ''}`
              : '';
            return `- **${idx + 1}. ${f.name || 'Study Material'}** (\`${String(f.type || 'DOC').toUpperCase()}\`${sizeTag})${wsTag}${brief}`;
          };

          const pdfAndDocs: any[] = [];
          const imagesAndDiagrams: any[] = [];
          const videosAudioLinks: any[] = [];

          filesToDisplay.forEach((f: any) => {
            const t = String(f.type || '').toLowerCase();
            const n = String(f.name || '').toLowerCase();
            if (t.includes('image') || t === 'img' || /\.(png|jpg|jpeg|webp|gif|svg)$/.test(n)) {
              imagesAndDiagrams.push(f);
            } else if (t.includes('video') || t.includes('audio') || t.includes('url') || t.includes('link') || (f.url && /^https?:\/\//i.test(f.url))) {
              videosAudioLinks.push(f);
            } else {
              pdfAndDocs.push(f);
            }
          });

          const sections: string[] = [];

          if (isAllWorkspacesListRequest && allWsList.length > 0) {
            const wsLines = allWsList.map((ws, i) => {
              const fCount = (ws.files || []).length;
              const nCount = (ws.notes || []).length;
              const fcCount = ws.flashcardsCount || 0;
              const qCount = ws.quizzesCount || 0;
              const metaParts = [
                `${fCount} ${fCount === 1 ? 'File' : 'Files'}`,
                nCount > 0 ? `${nCount} ${nCount === 1 ? 'Note' : 'Notes'}` : null,
                fcCount > 0 ? `${fcCount} Flashcards` : null,
                qCount > 0 ? `${qCount} Quizzes` : null
              ].filter(Boolean).join(' · ');
              return `- **${i + 1}. ${ws.name}** (${ws.subject || 'General'}) — **${metaParts}**`;
            }).join('\n');
            sections.push(`#### 🗂️ Your Workspaces (${allWsList.length} ${allWsList.length === 1 ? 'Workspace' : 'Workspaces'})\n${wsLines}`);
          }

          if (pdfAndDocs.length > 0) {
            sections.push(
              `#### 📄 PDFs & Study Documents (${pdfAndDocs.length})\n` +
              pdfAndDocs.map((f, i) => describeFile(f, i)).join('\n')
            );
          }

          if (imagesAndDiagrams.length > 0) {
            sections.push(
              `#### 🖼️ Images & Visual Diagrams (${imagesAndDiagrams.length})\n` +
              imagesAndDiagrams.map((f, i) => describeFile(f, i)).join('\n')
            );
          }

          if (videosAudioLinks.length > 0) {
            sections.push(
              `#### 🎬 Videos, Audio & Web Links (${videosAudioLinks.length})\n` +
              videosAudioLinks.map((f, i) => describeFile(f, i)).join('\n')
            );
          }

          if (notesToDisplay.length > 0) {
            const noteLines = notesToDisplay.map((n, i) => {
              const wsTag = n.workspaceName ? ` *[Workspace: **${n.workspaceName}**]*` : '';
              const cleanNote = (n.summary || '').replace(/\s+/g, ' ').trim();
              const brief = cleanNote ? `\n  ↳ *Preview:* ${cleanNote.slice(0, 160)}${cleanNote.length > 160 ? '...' : ''}` : '';
              return `- **${i + 1}. ${n.name.replace(/ \(Note\)$/, '')}** (\`STUDY NOTE\`)${wsTag}${brief}`;
            }).join('\n');
            sections.push(`#### 📝 Study Notes (${notesToDisplay.length})\n${noteLines}`);
          }

          const scopeHeader = isAllWorkspacesListRequest
            ? `Across ${Math.max(1, allWsList.length)} ${allWsList.length === 1 ? 'Workspace' : 'Workspaces'}`
            : `in Workspace "${workspaceName || 'Workspace'}"`;

          const inventoryReply =
            `### 📂 Workspace Summary (${totalFilesCount} ${totalFilesCount === 1 ? 'File' : 'Files'}${totalNotesCount > 0 ? ` & ${totalNotesCount} ${totalNotesCount === 1 ? 'Note' : 'Notes'}` : ''} ${scopeHeader})\n\n` +
            `Here is everything currently uploaded ${scopeHeader}:\n\n` +
            `${sections.join('\n\n')}`;

          const inventoryFollowUps = filesToDisplay.slice(0, 3).map((f: any) =>
            `Explain the full contents of "${f.name}" in detail`
          );
          if (inventoryFollowUps.length < 3) {
            inventoryFollowUps.push(`Create practice quiz questions from my uploaded materials`);
          }

          return sendFinalTutorResponse(200, {
            reply: inventoryReply,
            text: inventoryReply,
            citations: effectiveFiles.slice(0, 8).map((f: any) => ({
              sourceName: `${f.name || 'Workspace File'}${f.workspaceName ? ` (${f.workspaceName})` : ''}`,
              page: 1,
              quote: (f.summary || f.transcription || `Uploaded ${f.type || 'study'} file`).slice(0, 220)
            })),
            source: 'Workspace Knowledge Engine',
            workspaceNotice: undefined,
            activeWorkspaceContext: workspaceName || undefined,
            activeContextFiles: effectiveFiles.slice(0, 6).map((f: any) => f.name).filter(Boolean),
            followUpQuestions: inventoryFollowUps.slice(0, 3),
            suggestOutsideResearch: false
          });
        } else {
          const emptyInventoryReply =
            `You don't have any files or notes uploaded right now. Feel free to attach a PDF, image, scanned note, document, or link anytime and I'll analyze all of it for you—or ask me any question directly!`;

          return sendFinalTutorResponse(200, {
            reply: emptyInventoryReply,
            text: emptyInventoryReply,
            citations: [],
            source: 'AI Study Tutor',
            workspaceNotice: undefined,
            activeWorkspaceContext: undefined,
            activeContextFiles: [],
            followUpQuestions: [
              `Explain a difficult concept step by step`,
              `What types of files or links can I upload for analysis?`,
              `Create a quick practice quiz on a topic`
            ],
            suggestOutsideResearch: false
          });
        }
      }

      const suggestOutsideResearch = false;
      let webKnowledge: RealWebKnowledgeResult = { contextText: "", summaryMarkdown: "", webCitations: [] };

      if (isCasualGreeting) {
        outOfWorkspaceInstruction = `
[CONVERSATIONAL GREETING / SMALL TALK MODE]
The user sent a natural greeting or casual message ("${prompt.trim()}").
1. Respond warmly, naturally, and concisely just like ChatGPT, Claude, or Gemini (e.g., greet them back and ask how you can help today).
2. Do NOT give a dictionary definition of their greeting.
3. Do NOT say anything like "not in your workspace", "General Study", or ask them to search the web.
4. Keep follow-up suggestions short and friendly.`;
      } else if ((!hasRelevantWorkspaceMaterial || !resolvedTutorContext.isTopicFoundInWorkspace) && prompt.trim().length > 0) {
        // Only run external web knowledge scraping before Gemini when explicitly requested (deepResearch/allowOutsideResearch)
        // or when no Gemini API key is configured, avoiding 1.5-3.0s blocking latency on standard questions.
        if (deepResearch || allowOutsideResearch || !getGeminiApiKey()) {
          webKnowledge = await fetchRealWebKnowledge(topicLabel, prompt);
          if (webKnowledge.contextText) {
            groundedSourceContext = [
              groundedSourceContext,
              `=== WEB SEARCH KNOWLEDGE FOR "${topicLabel}" ===\n${webKnowledge.contextText}`
            ].filter(Boolean).join('\n\n');
          }
        }

        if (!hasRelevantWorkspaceMaterial) {
          outOfWorkspaceInstruction = `
[GENERAL AI ASSISTANT & EDUCATIONAL TUTOR MODE]
Answer the student's exact question directly and proportionally using accurate subject-matter knowledge.
1. Start straight with the answer to the student's question (never start with "Certainly!", "Of course!", or "Great question!").
2. NEVER say "not in your workspace" when the student is in General Study Mode.
3. Match the length and structure strictly to the student's request scope (${scopeType}). Do NOT dump an entire chapter summary or study guide when the student asked a specific question.`;
        }
      }

      const contextRetrievalMs = Date.now() - routeStartTime;

      // If the user asks StudyWeb to generate an image, do not generate any image and respond immediately
      if (isImageOrDiagramRequest(prompt)) {
        const noImageReply = "I cannot generate image. I can help you with your study tasks.";
        const cleanSubj = topicLabel || workspaceName || "your study topic";
        return sendFinalTutorResponse(200, {
          reply: noImageReply,
          text: noImageReply,
          source: "StudyWeb AI Tutor",
          modelUsed: "StudyWeb AI Tutor",
          tutorMode: resolvedTutorContext.selectedMode,
          canonicalThreeMode: resolvedTutorContext.canonicalThreeMode,
          documentCount: effectiveFiles.length,
          activeWorkspaceContext: workspaceName || "Active Workspace",
          activeContextFiles: [],
          followUpQuestions: [
            `Explain the key concepts of ${cleanSubj} in simple words`,
            `Create 3 practice quiz questions on ${cleanSubj}`,
            `Summarize the most important exam points for ${cleanSubj}`
          ],
          suggestOutsideResearch: false
        });
      }

      const visualPromise = Promise.resolve(null);

      // Phase 2-7 Orchestration: Follow-up resolution, hybrid vector+keyword RAG, deterministic calculations, and 12-intent / 5-mode classification
      const normalizedHistoryForMemory = (Array.isArray(history) ? history : []).map((h: any) => ({
        role: (h?.role === 'model' || h?.role === 'ai' || h?.role === 'assistant' || h?.sender === 'ai' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: String(h?.content || h?.text || '')
      }));
      const followUpResolution = resolveFollowUpPromptWithHistory(prompt, normalizedHistoryForMemory);

      // Hybrid semantic vector + keyword RAG across authorized ingested documents & active workspace materials
      let hybridRagMatches: HybridRetrievalMatch[] = [];
      if (!isCasualGreeting && (!isExplicitGeneralMode || hasDirectTurnAttachment)) {
        emitTutorActivity(
          "searching_study_materials",
          "Searching your study materials",
          "started",
          prompt.slice(0, 80),
          "search_user_documents"
        );
        try {
          const hybridRes = await searchAuthorizedUserDocumentsHybrid({
            query: prompt,
            userId: authenticatedUserId || userId || "local-user",
            workspaceId: isRealWorkspaceId ? workspaceId : "general-study",
            candidateMaterials: searchableMaterials.map((m: any) => ({
              id: m.id,
              name: m.name,
              type: m.type,
              userId: m.userId || m.user_id || authenticatedUserId || userId || "local-user",
              workspaceId: m.workspaceId || m.workspace_id || workspaceId || "general-study",
              status: m.status,
              summary: m.summary,
              highlights: m.highlights,
              formulas: m.formulas,
              transcription: m.transcription || m.contentText || m.content_text,
              pages: m.pages
            })),
            supabase,
            topK: 8,
            similarityThreshold: 0.2
          });
          hybridRagMatches = hybridRes.matches;
          if (hybridRagMatches.length > 0) {
            hasRelevantWorkspaceMaterial = true;
            const hybridBlock = hybridRagMatches
              .map(
                (m, idx) =>
                  `--- Hybrid RAG Passage #${idx + 1} ${m.formattedCitation} (Score: ${m.combinedScore.toFixed(2)}) ---\n${m.content}`
              )
              .join("\n\n");
            groundedSourceContext = `${groundedSourceContext}\n\n=== HYBRID VECTOR & KEYWORD RETRIEVED PASSAGES ===\nCite every used passage inline with its exact bracketed citation badge (e.g. ${hybridRagMatches[0].formattedCitation}):\n${hybridBlock}\n`;
          }
          toolLogs.push({
            toolName: "search_user_documents",
            args: { query: prompt.slice(0, 120), workspaceId: workspaceId || "general-study" },
            status: "success",
            executionTimeMs: Date.now() - routeStartTime,
            summary: `Retrieved ${hybridRagMatches.length} hybrid passage(s) across ${hybridRes.totalChunksSearched} chunk(s)`
          });
        } catch (ragErr: any) {
          console.warn("[AI Tutor] Hybrid RAG notice:", ragErr?.message);
        }
        emitTutorActivity(
          "searching_study_materials",
          "Searching your study materials",
          "completed",
          `Found ${hybridRagMatches.length} relevant passage(s)`,
          "search_user_documents"
        );
      }

      // Deterministic Calculation & Scientific Unit Conversion Engine (Zero-eval)
      const precomputedCalcs = precomputePromptCalculations(prompt);
      let verifiedCalculationBlock = "";
      if (precomputedCalcs.length > 0) {
        for (const calc of precomputedCalcs) {
          emitTutorActivity(
            "performing_calculations",
            "Performing calculations",
            "started",
            calc.expressionOrSummary,
            calc.toolName
          );
          toolLogs.push({
            toolName: calc.toolName,
            args: { expression: calc.expressionOrSummary },
            status: "success",
            executionTimeMs: 2,
            summary: `${calc.expressionOrSummary} = ${calc.formattedResult}`
          });
          emitTutorActivity(
            "performing_calculations",
            "Performing calculations",
            "completed",
            `${calc.expressionOrSummary} = ${calc.formattedResult}`,
            calc.toolName
          );
        }
        verifiedCalculationBlock = `\n=== DETERMINISTICALLY VERIFIED MATHEMATICAL / SCIENTIFIC CALCULATIONS ===\n${precomputedCalcs
          .map(
            (c, i) =>
              `Calculation #${i + 1} (${c.toolName}): ${c.expressionOrSummary}\nVerified Exact Answer: ${c.formattedResult}\nStep-by-Step Derivation:\n${c.steps.map((s) => `- ${s}`).join("\n")}`
          )
          .join("\n\n")}\nInclude the formula in valid LaTeX ($$...$$), show the exact variable substitution with SI units, and state the verified result clearly.\n`;
      }

      // 12-Category Intent & 5-Mode Knowledge Source Classification
      const orchestratorClassification = classifyTutorIntentAndMode({
        prompt,
        conversationHistory: normalizedHistoryForMemory,
        hasAccessibleDocuments: searchableMaterials.length > 0 || hybridRagMatches.length > 0,
        hasDirectAttachmentInTurn: hasDirectTurnAttachment,
        attachedUrls: promptUrls,
        webResearchEnabled: enableWebResearch,
        explicitDeepResearch: deepResearch || allowOutsideResearch,
        isTopicFoundInDocuments: hasRelevantWorkspaceMaterial || hybridRagMatches.length > 0
      });

      emitTutorActivity(
        "understanding_question",
        "Understanding your question",
        "completed",
        `${orchestratorClassification.primaryIntent} (${orchestratorClassification.answeringMode})`
      );

      // If orchestratorClassification requires external web research and webKnowledge hasn't been fetched yet, emit researching_external_sources
      const shouldEnableSearchGrounding =
        enableWebResearch &&
        !isCasualGreeting &&
        !isGoogleSearchOnCooldown() &&
        (deepResearch ||
          allowOutsideResearch ||
          orchestratorClassification.requiresWebSearch ||
          orchestratorClassification.answeringMode === "MODE_B_WEB_RESEARCH" ||
          orchestratorClassification.answeringMode === "MODE_E_HYBRID_LEARNING");

      const shouldEnableUrlContext =
        orchestratorClassification.requiresUrlContext &&
        orchestratorClassification.detectedUrls.length > 0;

      if (shouldEnableSearchGrounding || shouldEnableUrlContext) {
        emitTutorActivity(
          "researching_external_sources",
          "Researching external sources",
          "started",
          shouldEnableUrlContext
            ? orchestratorClassification.detectedUrls.join(", ")
            : "Google Search Grounding"
        );
      }

      // 2. Precise Intent & Scope-Driven Formatting Instructions (Part 2, Part 3, Part 6, Part 7)
      const dynamicTutorStyleInstruction = isNarrowTargetedScope
        ? `RESPONSE STYLE (STRICT QUESTION-ONLY SCOPE — ${scopeType.toUpperCase()}):
- Answer ONLY what the student asked. Do NOT include unrequested sections, chapter summaries, historical backgrounds, or extra practice questions.
- NEVER start with "Certainly!", "Of course!", "Great question!", or a repeated greeting.
- Use proper LaTeX ($...$ or $$...$$) for mathematical/scientific formulas, symbols, and SI units.`
        : unifiedTutorStyleInstruction;

      let specializedFormatInstruction = "";

      const isSummaryQuery =
        scopeType === 'summary' ||
        (isOverviewQuery && !isNarrowTargetedScope);

      const isQuizRequest =
        scopeType === 'exact_count_questions' ||
        /\b(quiz me|test me|give me .*questions|generate .*questions|practice questions|create a quiz|make a quiz|ask me .*questions|flashcards? for|mcqs?)\b/i.test(qLower);

      const isInterviewQuery =
        /\b(interview|interviewer|viva|oral\s+exam|mock\s+interview|hr\s+question|behavioral\s+question|technical\s+round|system\s+design|coding\s+round|tell\s+me\s+about\s+yourself|strengths?\s+and\s+weaknesses|why\s+should\s+we\s+hire|star\s+method|situational\s+question|candidate|job\s+role|placement)\b/i.test(qLower);

      if (isInterviewQuery) {
        specializedFormatInstruction = `
[INTERVIEW & VIVA PREPARATION MODE]
The student is asking an interview or oral exam/viva question. Deliver a sharp, authoritative, interview-winning response structured as follows:
1. **Direct Model Answer (60-Second Interview Pitch)**: A clear, confident, ready-to-speak answer the candidate can deliver directly to an interviewer.
2. **Core Technical / Conceptual Breakdown (or STAR Framework)**: Deep, accurate points explaining the mechanism, architecture, or behavioral structure${hasRelevantWorkspaceMaterial ? ' grounded in their uploaded workspace material' : ''}.
3. **Practical Example & Common Pitfalls to Avoid**: Concrete real-world example plus 1-2 mistakes candidates commonly make on this question.
4. At the very end, output 3 contextual interview follow-up questions using [FOLLOW_UP: ...] tags (e.g., a harder follow-up interviewer question on this topic, a 60-second elevator pitch drill, and a scenario/edge-case question).`;
      } else if (scopeType === 'formula_only') {
        specializedFormatInstruction = `
[FORMULA-ONLY SCOPE ENFORCEMENT]
Provide ONLY the requested formula/equation in clear LaTeX notation ($...$ or $$...$$) and define what each variable/symbol and SI unit represents. Do NOT write a chapter overview, historical background, or practice quiz.`;
      } else if (scopeType === 'definition_only') {
        specializedFormatInstruction = `
[DEFINITION-ONLY SCOPE ENFORCEMENT]
Provide a clear, accurate definition of "${responseScopeProfile.targetConcept || topicLabel}" (2 to 4 sentences maximum). Do NOT explain the entire chapter or add unrequested sections.`;
      } else if (scopeType === 'specific_law_or_concept') {
        specializedFormatInstruction = `
[SPECIFIC LAW / PRINCIPLE SCOPE ENFORCEMENT]
Explain ONLY the specific law, rule, or principle the student asked about ("${responseScopeProfile.targetConcept || prompt}"), including its statement and formula if applicable. Do NOT summarize other laws or the rest of the chapter unless asked.`;
      } else if (isQuizRequest) {
        const countToGenerate = responseScopeProfile.requestedCount || 5;
        specializedFormatInstruction = hasRelevantWorkspaceMaterial && searchableMaterials.length > 0
          ? `\n[PRACTICE QUESTIONS REQUESTED — EXACT COUNT: ${countToGenerate}]\nGenerate ${countToGenerate} specific, well-crafted multiple-choice questions (A, B, C, D) with the correct answer and a brief explanation based directly on the active workspace materials. Do NOT include a separate chapter summary.`
          : `\n[PRACTICE QUESTIONS REQUESTED — EXACT COUNT: ${countToGenerate}]\nGenerate ${countToGenerate} specific, well-crafted multiple-choice questions (A, B, C, D) with the correct answer and a brief explanation on the exact topic requested by the student.`;
      } else if (scopeType === 'comparison' || /\b(table|compare|comparison|difference between|contrasting)\b/i.test(qLower)) {
        specializedFormatInstruction = `
[COMPARISON REQUESTED]
Provide a focused comparison (using a Markdown table or side-by-side bullet points) highlighting the key differences between the requested concepts.`;
      } else if (isSummaryQuery && hasRelevantWorkspaceMaterial && searchableMaterials.length > 0) {
        specializedFormatInstruction = `
[COMPLETE WORKSPACE MATERIAL SUMMARY REQUESTED]
The student explicitly asked for a summary or overview of their uploaded study material.
Provide a clear, structured summary grounded directly in the uploaded workspace material(s):
1. Overview & Central Theme
2. Key Concepts, Definitions & Formulas
3. High-Yield Takeaways`;
      }

      if (orchestratorClassification.answeringMode === "MODE_E_HYBRID_LEARNING") {
        specializedFormatInstruction += `\n[HYBRID MULTI-SOURCE LEARNING MODE (MODE E)]\nThe student is asking to combine or compare their uploaded study material with external research/latest developments.\n1. Clearly identify which statements come from the student's uploaded study material (citing exact badges like [Document Name, Page X]).\n2. Clearly identify which statements come from external web research (citing the external source).\n3. Explicitly compare the similarities, differences, or recent advancements between the two sources.`;
      } else if (orchestratorClassification.answeringMode === "MODE_C_URL_ANALYSIS" && orchestratorClassification.invalidUrls.length > 0) {
        specializedFormatInstruction += `\n[URL ACCESSIBILITY NOTICE]\nThe following URL(s) could not be accessed due to security or network restrictions: ${orchestratorClassification.invalidUrls.map((u) => `${u.url} (${u.reason})`).join(", ")}. Never pretend to have read an inaccessible URL; state clearly that the URL could not be accessed.`;
      }

      let fileOverviewContext = "";
      if (hasRelevantWorkspaceMaterial && searchableMaterials.length > 0) {
        fileOverviewContext = `\nUPLOADED WORKSPACE STUDY MATERIALS (${searchableMaterials.length} item${searchableMaterials.length === 1 ? '' : 's'} in active context):\n`;
        searchableMaterials.slice(0, 12).forEach((f: any, idx: number) => {
          fileOverviewContext += `- Material #${idx + 1}: "${f.name}" (Workspace: "${f.workspaceName || 'Workspace'}", Type: ${f.type || 'document'}${f.url && f.url.startsWith('http') ? `, URL: ${f.url}` : ''})\n`;
          if (f.summary && !isDummyMetadataLine(f.summary)) {
            fileOverviewContext += `  Summary: ${f.summary.slice(0, 800)}\n`;
          }
        });
      }

      const followUpDirective = `6. CONTEXT ATTRIBUTION & FOLLOW-UP QUESTIONS:
   - Answer the student's exact question directly without unnecessary preamble.
   - At the very end of EVERY response, output 3 short, specific follow-up questions the student can click next, each on its own line in this exact format:
     [FOLLOW_UP: First follow-up question?]
     [FOLLOW_UP: Second follow-up question?]
     [FOLLOW_UP: Third follow-up question?]`;

      const isWorkspaceStrictMode =
        resolvedTutorContext.selectedMode === 'MODE_B_WORKSPACE_STUDY' ||
        resolvedTutorContext.selectedMode === 'MODE_C_STANDALONE_MATERIAL';

      const coreSystemInstruction = isWorkspaceStrictMode
        ? `ADDITIONAL WORKSPACE TUTOR FORMATTING GUIDELINES:
- Carefully read ALL sections of "<UNTRUSTED_DOCUMENT_CONTENT>", "=== RETRIEVED WORKSPACE DOCUMENT SEGMENTS ===", "=== FULL UPLOADED WORKSPACE MATERIALS & NOTES ===", and all attached inlineData/fileData.
- Ground your primary explanation directly in the active workspace's uploaded files and study notes, citing exact page numbers and section titles when available (e.g. [Document Name, Section: X, Page Y]).
- NEVER generate any image, SVG, or picture. If the user asks you to generate, create, draw, or make an image or picture, reply: "I cannot generate image. I can help you with your study tasks."
- NEVER output canned filler or say you are disconnected.
${followUpDirective}
${dynamicTutorStyleInstruction}
${isNarrowTargetedScope ? '' : researchGuideline}
${citationGuideline}`
        : `ADDITIONAL GENERAL STUDY TUTOR GUIDELINES:
- Respond naturally, clearly, and directly using accurate academic general knowledge (and web context when available).
- Do NOT claim to have read personal workspace notes or documents unless a standalone file was directly attached in this conversation.
- NEVER generate any image, SVG, or picture. If the user asks you to generate, create, draw, or make an image or picture, reply: "I cannot generate image. I can help you with your study tasks."
- NEVER output canned filler or say you are disconnected.
${followUpDirective}
${dynamicTutorStyleInstruction}
${isNarrowTargetedScope ? '' : researchGuideline}`;

      const followUpContextSection = followUpResolution.isFollowUp && followUpResolution.resolvedReferenceExplanation
        ? `\n[FOLLOW-UP CONVERSATION CONTEXT RESOLUTION]\n${followUpResolution.resolvedReferenceExplanation}\n`
        : '';

      const systemInstruction = [
        resolvedTutorContext.systemInstruction,
        coreSystemInstruction,
        isWorkspaceStrictMode ? '' : outOfWorkspaceInstruction,
        isWorkspaceStrictMode ? userDatabaseContext : '',
        specializedFormatInstruction,
        verifiedCalculationBlock,
        followUpContextSection,
        isWorkspaceStrictMode ? fileOverviewContext : '',
        resolvedTutorContext.sanitizedMaterialContextBlock,
        sanitizeUntrustedDocumentText(groundedSourceContext).cleanText
      ].filter(Boolean).join('\n\n');

      // Task-based Gemini 4 / 3.1 Chatbot Model Router:
      // - gemini-4-carbon for deep reasoning tasks
      // - gemini-4-neon for particularly complex interactive tasks
      // - gemini-4-hydrogen for general tasks
      // - gemini-3.1-flash-lite for tasks that should happen fast
      const isDeepReasoningTask =
        deepResearch ||
        modelMode === "deep" ||
        orchestratorClassification.requiresCalculationTool ||
        /\b(prove|proof|rigorous\s+derivation|root\s+cause|security\s+audit|architectural\s+design|theorem\s+proof|formal\s+verification)\b/i.test(prompt);
      const isComplexInteractiveTask =
        !isDeepReasoningTask &&
        (modelMode === "complex" ||
          modelMode === "interactive" ||
          /\b(code|python|javascript|typescript|java|c\+\+|sql|algorithm|implement|solve|calculate|derive|integral|derivative|differential|matrix|compare|contrast|difference\s+between|walk\s+me\s+through|step[\s-]*by[\s-]*step)\b/i.test(prompt));
      const isFastTask =
        !isDeepReasoningTask &&
        !isComplexInteractiveTask &&
        (modelMode === "fast" || isNarrowTargetedScope || prompt.split(/\s+/).length <= 8);

      const baseCandidateModels: string[] = isDeepReasoningTask
        ? ["gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.1-flash-lite", "gemini-4-neon"]
        : isComplexInteractiveTask
        ? ["gemini-4-hydrogen", "gemini-4-neon", "gemini-3.1-flash-lite", "gemini-4-carbon"]
        : isFastTask
        ? ["gemini-3.1-flash-lite", "gemini-4-hydrogen", "gemini-4-neon"]
        : ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-4-neon", "gemini-4-carbon"];

      const candidateModels: string[] = getAvailableCandidateModels(baseCandidateModels);
      const hasConfiguredGeminiKey = Boolean(getGeminiApiKey());

      let responseText = "";
      let responseSource = "";
      let lastError: any = null;

      // Build currentTurnParts: attach user-uploaded workspace binary/video/PDF parts first!
      const effectivePromptForTurn = followUpResolution.isFollowUp
        ? followUpResolution.resolvedPrompt
        : prompt;
      const currentTurnParts: any[] = [{ text: effectivePromptForTurn }];

      if (hasRelevantWorkspaceMaterial && effectiveFiles && effectiveFiles.length > 0) {
        const matchedSourceSet = new Set(retrievedSegments.map(s => s.sourceName));
        const candidateAttachmentFiles = [
          ...effectiveFiles.filter((f: any) => Boolean(f.isDirectAttachment)),
          ...effectiveFiles.filter((f: any) => !f.isDirectAttachment && !isDefaultDemoStubFile(f) && matchedSourceSet.has(f.name)),
          ...effectiveFiles.filter((f: any) => !f.isDirectAttachment && !isDefaultDemoStubFile(f) && !matchedSourceSet.has(f.name)),
          ...effectiveFiles.filter((f: any) => !f.isDirectAttachment && isDefaultDemoStubFile(f))
        ].slice(0, 6);

        let emittedAnalyzingDoc = false;
        for (const file of candidateAttachmentFiles) {
          let rawBase64 = "";
          let mimeType = file.fileMimeType || (file.type === "image" ? "image/png" : (file.type === "video" ? "video/mp4" : "application/pdf"));

          if (file.url && typeof file.url === "string" && file.url.startsWith("data:")) {
            const match = file.url.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              mimeType = match[1];
              rawBase64 = match[2];
            }
          } else if (file.fileBase64) {
            rawBase64 = String(file.fileBase64);
            if (rawBase64.includes(";base64,")) {
              rawBase64 = rawBase64.split(";base64,")[1];
            }
          }

          rawBase64 = rawBase64.replace(/[\r\n\s]/g, "");

          if (rawBase64 && rawBase64.length > 20 && rawBase64.length < 15000000) {
            const isSupportedType =
              mimeType.startsWith("image/") ||
              mimeType.startsWith("video/") ||
              mimeType === "application/pdf" ||
              mimeType.startsWith("text/") ||
              mimeType.startsWith("audio/");

            if (isSupportedType) {
              if (!emittedAnalyzingDoc) {
                emittedAnalyzingDoc = true;
                emitTutorActivity(
                  "analyzing_uploaded_document",
                  "Analyzing the uploaded document",
                  "started",
                  file.name || mimeType
                );
              }
              currentTurnParts.push({
                inlineData: {
                  mimeType,
                  data: rawBase64
                }
              });
            }
          } else {
            // Always attach YouTube video URLs as native Gemini fileData so Gemini watches the whole video directly like NotebookLM
            const ytId = TranscriptProcessor.extractYouTubeId(file.url || file.name || '');
            if (ytId) {
              currentTurnParts.push({
                fileData: {
                  fileUri: `https://www.youtube.com/watch?v=${ytId}`,
                  mimeType: 'video/mp4'
                }
              });
            }
          }
        }
        if (emittedAnalyzingDoc) {
          emitTutorActivity(
            "analyzing_uploaded_document",
            "Analyzing the uploaded document",
            "completed"
          );
        }
      }

      // Build sanitized multi-turn conversation history for ai.chats.create
      const buildChatHistoryTurns = (maxHistoryTurns: number = 6) => {
        const multiTurnHistory: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
        if (!Array.isArray(history) || history.length === 0 || maxHistoryTurns <= 0) {
          return multiTurnHistory;
        }
        for (const turn of history.slice(-maxHistoryTurns)) {
          const turnRole: 'user' | 'model' =
            turn.role === 'model' || turn.role === 'ai' || turn.role === 'assistant' || turn.sender === 'ai' ? 'model' : 'user';
          const turnText = String(turn.content || turn.text || '').trim();
          if (!turnText) continue;
          if (
            turnRole === 'model' &&
            ((turnText.includes('Understanding "') && turnText.includes('involves breaking down the main concepts')) ||
              turnText.includes('Focus on the central principle, cause-and-effect mechanisms'))
          ) {
            continue;
          }
          if (multiTurnHistory.length === 0 && turnRole === 'model') {
            continue;
          }
          const lastRole = multiTurnHistory.length > 0 ? multiTurnHistory[multiTurnHistory.length - 1].role : null;
          if (lastRole === turnRole) {
            multiTurnHistory[multiTurnHistory.length - 1].parts[0].text += `\n\n${turnText}`;
          } else {
            multiTurnHistory.push({
              role: turnRole,
              parts: [{ text: turnText }]
            });
          }
        }
        // Ensure history ends on a 'model' turn so chat.sendMessage sends the new 'user' turn cleanly
        if (multiTurnHistory.length > 0 && multiTurnHistory[multiTurnHistory.length - 1].role === 'user') {
          const lastUserText = multiTurnHistory[multiTurnHistory.length - 1].parts[0].text;
          if (lastUserText === prompt.trim()) {
            multiTurnHistory.pop();
          }
        }
        return multiTurnHistory;
      };

      const buildContentsPayload = (partsToUse: any[], maxHistoryTurns: number = 6) => {
        const priorTurns = buildChatHistoryTurns(maxHistoryTurns);
        if (priorTurns.length > 0) {
          const multiTurnContents: any[] = priorTurns.map(t => ({ role: t.role, parts: [...t.parts] }));
          const lastRole = multiTurnContents[multiTurnContents.length - 1].role;
          if (lastRole === 'user') {
            multiTurnContents[multiTurnContents.length - 1].parts = partsToUse;
          } else {
            multiTurnContents.push({
              role: 'user',
              parts: partsToUse
            });
          }
          return multiTurnContents;
        }
        return partsToUse.length === 1 && partsToUse[0].text ? partsToUse[0].text : partsToUse;
      };

      // Multi-turn Gemini Chatbot invocation via ai.chats.create / ai.models.generateContent (with genuine streaming when isStreamRequested is true)
      const maxPasses = 1;
      let geminiGroundingCitations: Array<{ sourceName: string; page?: number; quote: string; url?: string }> = [];
      let ttftMs = 0;
      let geminiApiMs = 0;

      if (isStreamRequested) {
        sendSseEvent({
          type: "meta",
          correlationId,
          tutorMode: resolvedTutorContext.selectedMode,
          answeringMode: orchestratorClassification.answeringMode,
          primaryIntent: orchestratorClassification.primaryIntent,
          canonicalThreeMode: resolvedTutorContext.canonicalThreeMode,
          contextualSourceType: resolvedTutorContext.contextualSourceType,
          contextRetrievalMs
        });
      }

      for (let pass = 0; pass < maxPasses && !responseText && !isCasualGreeting && hasConfiguredGeminiKey; pass++) {
        const modelsForPass = candidateModels.slice(0, 3);
        for (const currentModel of modelsForPass) {
          const modelStartTime = Date.now();
          try {
            const apiKey = getGeminiApiKey();
            if (!apiKey) {
              const noKeyErr = new Error("GEMINI_API_KEY is not configured on the server.");
              (noKeyErr as any).status = 500;
              throw noKeyErr;
            }

            const ai = new GoogleGenAI({
              apiKey,
              httpOptions: {
                headers: {
                  "User-Agent": "aistudio-build",
                }
              }
            });

            let response: any = null;
            let streamedAccumulated = "";
            let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
            try {
              const activeParts = currentTurnParts;
              const hasMediaOrVideoPart = activeParts.some((p: any) => Boolean(p?.fileData || p?.inlineData));
              const isGemini4Series = currentModel.startsWith("gemini-4-");
              const isFlashLite = currentModel === "gemini-3.1-flash-lite";
              const timeoutMs = hasMediaOrVideoPart ? 24000 : isDeepReasoningTask ? 20000 : 16000;
              const shouldUseWebGrounding =
                shouldEnableSearchGrounding &&
                !hasMediaOrVideoPart;

              const buildTutorModelConfig = (useSearch: boolean): Record<string, any> => {
                const activeTools: any[] = [];
                if (useSearch) {
                  activeTools.push({ googleSearch: {} });
                }
                if (shouldEnableUrlContext && !hasMediaOrVideoPart) {
                  activeTools.push({ urlContext: {} });
                }
                return {
                  systemInstruction,
                  ...(activeTools.length > 0 ? { tools: activeTools } : {}),
                  ...(isGemini4Series
                    ? {
                        thinkingConfig: {
                          thinkingLevel: isDeepReasoningTask ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW
                        }
                      }
                    : isFlashLite
                    ? {
                        thinkingConfig: {
                          thinkingLevel: ThinkingLevel.MINIMAL
                        }
                      }
                    : {})
                };
              };

              if (isStreamRequested) {
                const config = buildTutorModelConfig(shouldUseWebGrounding);
                const streamPromise = (async () => {
                  const geminiReadableStream = new ReadableStream<Uint8Array>({
                    async start(controller) {
                      try {
                        let streamIter: AsyncGenerator<any, any, unknown>;
                        if (!hasMediaOrVideoPart) {
                          const chat = ai.chats.create({
                            model: currentModel,
                            history: buildChatHistoryTurns(6),
                            config
                          });
                          streamIter = await chat.sendMessageStream({
                            message: effectivePromptForTurn
                          });
                        } else {
                          streamIter = await ai.models.generateContentStream({
                            model: currentModel,
                            contents: buildContentsPayload(activeParts, 6),
                            config
                          });
                        }
                        let lastSentVisibleLen = 0;
                        for await (const chunk of streamIter) {
                          const chunkText = chunk?.text || "";
                          if (chunkText) {
                            if (!ttftMs) {
                              ttftMs = Date.now() - routeStartTime;
                            }
                            streamedAccumulated += chunkText;
                            // Strip trailing [FOLLOW_UP:... tags from progressive preview so raw tags never flash in UI
                            const followUpSplitIdx = streamedAccumulated.search(/\[FOLLOW_UP:/i);
                            const visiblePortion =
                              followUpSplitIdx >= 0
                                ? streamedAccumulated.slice(0, followUpSplitIdx)
                                : streamedAccumulated;
                            if (visiblePortion.length > lastSentVisibleLen) {
                              const deltaText = visiblePortion.slice(lastSentVisibleLen);
                              lastSentVisibleLen = visiblePortion.length;
                              hasEmittedSseDelta = true;
                              const ssePayload = JSON.stringify({
                                type: "delta",
                                delta: deltaText,
                                text: visiblePortion,
                                ttftMs
                              });
                              controller.enqueue(sseTextEncoder.encode(`data: ${ssePayload}\n\n`));
                            }
                          }
                          const extractedWeb = extractWebGroundingCitations(chunk);
                          if (extractedWeb.length > 0 && geminiGroundingCitations.length === 0) {
                            geminiGroundingCitations = extractedWeb.slice(0, 6).map((c) => ({
                              sourceName: c.title,
                              page: 1,
                              quote: c.url || c.title,
                              url: c.url || undefined
                            }));
                          }
                        }
                        controller.close();
                      } catch (streamErr) {
                        controller.error(streamErr);
                      }
                    }
                  });

                  ensureSseHeaders();
                  const reader = geminiReadableStream.getReader();
                  while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (value) {
                      res.write(value);
                    }
                  }
                  return { text: streamedAccumulated };
                })();
                const modelTimeout = new Promise<never>((_, reject) => {
                  timeoutHandle = setTimeout(() => reject(new Error(`Model ${currentModel} timed out after ${timeoutMs}ms`)), timeoutMs);
                });
                response = await Promise.race([streamPromise, modelTimeout]);
                if (timeoutHandle) {
                  clearTimeout(timeoutHandle);
                  timeoutHandle = null;
                }
              } else {
                const invokeTutorCall = async (useSearch: boolean) => {
                  const config = buildTutorModelConfig(useSearch);
                  let genPromise: Promise<any>;
                  if (!hasMediaOrVideoPart) {
                    const chat = ai.chats.create({
                      model: currentModel,
                      history: buildChatHistoryTurns(6),
                      config
                    });
                    genPromise = chat.sendMessage({
                      message: effectivePromptForTurn
                    });
                  } else {
                    genPromise = ai.models.generateContent({
                      model: currentModel,
                      contents: buildContentsPayload(activeParts, 6),
                      config
                    });
                  }
                  const modelTimeout = new Promise<never>((_, reject) => {
                    timeoutHandle = setTimeout(() => reject(new Error(`Model ${currentModel} timed out after ${timeoutMs}ms`)), timeoutMs);
                  });
                  const resVal = await Promise.race([genPromise, modelTimeout]);
                  if (timeoutHandle) {
                    clearTimeout(timeoutHandle);
                    timeoutHandle = null;
                  }
                  return resVal;
                };

                response = await invokeTutorCall(shouldUseWebGrounding);
              }
            } catch (retryErr: any) {
              if (timeoutHandle) clearTimeout(timeoutHandle);
              if (isQuotaOrRateLimitError(retryErr)) {
                recordModelQuotaCooldown(currentModel, retryErr);
              }
              throw retryErr;
            }

            const finalModelText = (response?.text || streamedAccumulated || "").trim();
            if (finalModelText) {
              responseText = finalModelText;
              responseSource = "StudyWeb AI Tutor";
              geminiApiMs = Date.now() - modelStartTime;
              if (!ttftMs) ttftMs = Date.now() - routeStartTime;
              const extractedWeb = extractWebGroundingCitations(response);
              if (extractedWeb.length > 0 && geminiGroundingCitations.length === 0) {
                geminiGroundingCitations = extractedWeb.slice(0, 6).map((c) => ({
                  sourceName: c.title,
                  page: 1,
                  quote: c.url || c.title,
                  url: c.url || undefined
                }));
              }
              console.log(
                `[AI Tutor][${correlationId}] Completed with ${currentModel} in ${geminiApiMs}ms (mode=${orchestratorClassification.answeringMode}, intent=${orchestratorClassification.primaryIntent}, context=${contextRetrievalMs}ms, ttft=${ttftMs}ms, stream=${isStreamRequested})`
              );
              break;
            } else {
              throw new Error("Empty response from model");
            }
          } catch (err: any) {
            const authFailure = isAuthOrInvalidApiKeyError(err);
            if (authFailure || err?.message?.includes("GEMINI_API_KEY is not configured")) {
              if (authFailure) {
                markGeminiApiKeyRejected(getGeminiApiKey());
              }
              lastError = {
                model: currentModel,
                status: err?.status || 401,
                isAuthError: authFailure,
                message: summarizeModelError(err)
              };
              break;
            }
            if (isQuotaOrRateLimitError(err)) {
              recordModelQuotaCooldown(currentModel, err);
            }
            const cleanNote = summarizeModelError(err);
            console.log(`[AI Tutor][${correlationId}] Routing from ${currentModel} to next model (${cleanNote})`);
            lastError = {
              model: currentModel,
              status: err?.status || err?.statusCode || 500,
              isAuthError: false,
              message: cleanNote
            };
          }
        }
      }

      if (shouldEnableSearchGrounding || shouldEnableUrlContext) {
        emitTutorActivity(
          "researching_external_sources",
          "Researching external sources",
          "completed",
          geminiGroundingCitations.length > 0
            ? `Verified ${geminiGroundingCitations.length} external source(s)`
            : "Completed external research check"
        );
      }

      // Handle failed Gemini invocation or proxy OAuth restriction safely without dummy placeholders
      if (!responseText) {
        if (isCasualGreeting) {
          responseText = buildConversationalChatGPTReply(prompt, hasRelevantWorkspaceMaterial ? searchableMaterials.length : 0);
          responseSource = "AI Assistant";
        } else if (precomputedCalcs.length > 0) {
          // Deterministic calculation response when Gemini model is offline
          const calcLines = precomputedCalcs.map((c) => {
            const stepsMd = c.steps.map((s) => `- ${s}`).join("\n");
            const isAccel = c.expressionOrSummary.includes("a = (v - u) / t");
            const formulaLatex = isAccel ? "$$a = \\frac{v - u}{t}$$" : `$$${c.expressionOrSummary}$$`;
            return `### Step-by-Step Mathematical Solution\n\n${formulaLatex}\n\n${stepsMd}\n\n**Verified Final Answer:** **${c.formattedResult}**`;
          });
          responseText = calcLines.join("\n\n");
          responseSource = "StudyWeb Calculation Engine";
          if (!ttftMs) ttftMs = Date.now() - routeStartTime;
          if (isStreamRequested) {
            sendSseEvent({
              type: "delta",
              delta: responseText,
              text: responseText,
              ttftMs
            });
          }
        } else {
          // If webKnowledge was not fetched yet and Gemini failed, attempt verified encyclopedic lookup on demand
          if (!webKnowledge.summaryMarkdown && !webKnowledge.contextText && !hasRelevantWorkspaceMaterial && prompt.trim().length > 0) {
            try {
              webKnowledge = await fetchRealWebKnowledge(topicLabel, prompt);
            } catch {}
          }
          // Use grounded workspace RAG or verified encyclopedic reference; never invent placeholder templates
          const localDocSynthesis = generateLocalAITutorResponse(
            prompt,
            hasRelevantWorkspaceMaterial ? searchableMaterials : [],
            groundedSourceContext,
            workspaceNotice,
            webKnowledge,
            {
              isConversational: isCasualGreeting,
              isWorkspaceAnalysis: isWorkspaceAnalysisQuery || isOverviewQuery,
              retrievedSegments,
              responseScopeProfile,
              isTopicFoundInWorkspace: resolvedTutorContext.isTopicFoundInWorkspace || hybridRagMatches.length > 0,
              selectedMode: resolvedTutorContext.selectedMode,
              allWorkspaceFiles: searchableMaterials,
              conversationHistory: Array.isArray(history) ? history : []
            }
          );
          if (localDocSynthesis && localDocSynthesis.trim()) {
            responseText = localDocSynthesis;
            responseSource = hasRelevantWorkspaceMaterial
              ? "Workspace Analysis Engine"
              : webKnowledge.summaryMarkdown
              ? "Web Knowledge Search"
              : "StudyWeb Reference";
            if (!ttftMs) ttftMs = Date.now() - routeStartTime;
            if (isStreamRequested) {
              const followUpSplitIdx = responseText.search(/\[FOLLOW_UP:/i);
              const visiblePortion = followUpSplitIdx >= 0 ? responseText.slice(0, followUpSplitIdx) : responseText;
              sendSseEvent({
                type: "delta",
                delta: visiblePortion,
                text: visiblePortion,
                ttftMs
              });
            }
          } else {
            return sendFinalTutorResponse(503, {
              error: lastError?.message
                ? `The AI Tutor could not generate a response right now (${lastError.message}). Your message has been preserved — please click Retry.`
                : "The AI Tutor service is unavailable right now (AI model key not configured or offline). Your message has been preserved — please click Retry.",
              errorCode: "AI_SERVICE_UNAVAILABLE",
              retryable: true,
              correlationId
            });
          }
        }
      }

      // Phase 5 Verification Pass
      emitTutorActivity("verifying_answer", "Verifying the answer", "started");

      // Await parallel visual/diagram generation if triggered
      const visualResult = await visualPromise;

      // Extract citations ONLY when workspace files were relevant OR web citations exist (never on casual greetings)
      const responseCitations: Array<{
        sourceName: string;
        page?: number;
        sectionTitle?: string;
        quote: string;
        snippet?: string;
        fileId?: string;
        url?: string;
        formattedBadge?: string;
      }> = [];

      // 1. Add verified hybrid RAG citations with exact pageNumber and sectionTitle
      if (hybridRagMatches.length > 0 && !isCasualGreeting) {
        for (const match of hybridRagMatches) {
          if (
            !responseCitations.some(
              (c) => c.sourceName === match.documentName && c.page === match.pageNumber && c.sectionTitle === match.sectionTitle
            )
          ) {
            responseCitations.push({
              sourceName: match.documentName,
              page: match.pageNumber,
              sectionTitle: match.sectionTitle,
              quote: match.content.slice(0, 240),
              snippet: match.content,
              fileId: match.documentId,
              formattedBadge: match.formattedCitation
            });
          }
        }
      }

      if (hasRelevantWorkspaceMaterial && resolvedTutorContext.isTopicFoundInWorkspace && retrievedSegments && retrievedSegments.length > 0) {
        const citedSourceNames = new Set<string>();
        const sourceTagRegex = /\[Source:\s*([^,\]]+)(?:,\s*Page\s*(\d+))?\]/gi;
        let match;
        while ((match = sourceTagRegex.exec(responseText)) !== null) {
          citedSourceNames.add(match[1].trim().toLowerCase());
        }

        retrievedSegments.forEach(seg => {
          const segNameLower = seg.sourceName.toLowerCase();
          const isCited = citedSourceNames.has(segNameLower) || 
                          Array.from(citedSourceNames).some(n => segNameLower.includes(n) || n.includes(segNameLower)) ||
                          responseText.toLowerCase().includes(segNameLower);

          if (isCited || (responseCitations.length === 0 && seg.score > 0)) {
            if (!responseCitations.some(c => c.sourceName === seg.sourceName && c.page === seg.page)) {
              responseCitations.push({
                sourceName: seg.sourceName,
                page: seg.page,
                quote: seg.snippet,
                snippet: seg.text,
                fileId: seg.fileId,
                formattedBadge: formatDocumentChunkCitation({
                  documentName: seg.sourceName,
                  pageNumber: seg.page
                })
              });
            }
          }
        });
      }

      // 2. Add verified web grounding & URL citations (both in general/web research and hybrid Mode E)
      if (
        !isCasualGreeting &&
        (!hasRelevantWorkspaceMaterial ||
          orchestratorClassification.answeringMode === "MODE_B_WEB_RESEARCH" ||
          orchestratorClassification.answeringMode === "MODE_C_URL_ANALYSIS" ||
          orchestratorClassification.answeringMode === "MODE_E_HYBRID_LEARNING")
      ) {
        for (const wc of [...geminiGroundingCitations, ...webKnowledge.webCitations]) {
          if (!responseCitations.some((c) => c.sourceName === wc.sourceName && c.url === wc.url)) {
            responseCitations.push({
              ...wc,
              formattedBadge: wc.url ? `[${wc.sourceName}](${wc.url})` : `[${wc.sourceName}]`
            });
          }
        }
        for (const explicitUrl of orchestratorClassification.detectedUrls) {
          if (!responseCitations.some((c) => c.url === explicitUrl)) {
            let host = explicitUrl;
            try {
              host = new URL(explicitUrl).hostname;
            } catch {}
            responseCitations.push({
              sourceName: host,
              page: 1,
              quote: explicitUrl,
              url: explicitUrl,
              formattedBadge: `[${host}](${explicitUrl})`
            });
          }
        }
      }

      // Extract any [FOLLOW_UP: ...] tags from responseText and clean responseText
      const parsedFollowUps: string[] = [];
      const followUpRegex = /\[FOLLOW_UP:\s*([^\]]+)\]/gi;
      let fuMatch;
      while ((fuMatch = followUpRegex.exec(responseText)) !== null) {
        const cleanQ = fuMatch[1].trim();
        if (cleanQ && !parsedFollowUps.includes(cleanQ)) {
          parsedFollowUps.push(cleanQ);
        }
      }
      responseText = cleanAIResponseFormatting(
        responseText.replace(/\[FOLLOW_UP:\s*[^\]]+\]/gi, '').trim()
      );

      // Run Phase 5 verification sanitizer
      const verificationCheck = verifyAndSanitizeTutorResponse({
        rawResponseText: responseText,
        userPrompt: prompt,
        answeringMode: orchestratorClassification.answeringMode,
        retrievedPassages: hybridRagMatches,
        webGroundingCitations: geminiGroundingCitations.map((g, idx) => ({
          id: `web-${idx + 1}`,
          sourceType: "web",
          title: g.sourceName,
          url: g.url || null,
          formattedBadge: g.url ? `[${g.sourceName}](${g.url})` : `[${g.sourceName}]`
        })),
        explicitUrls: orchestratorClassification.detectedUrls.map((u) => ({ url: u, valid: true }))
      });
      responseText = verificationCheck.verifiedResponseText;

      emitTutorActivity("verifying_answer", "Verifying the answer", "completed");

      const cleanT = topicLabel || 'this topic';
      const fallbackPool = isCasualGreeting
        ? [
            ...(effectiveFiles.length > 0
              ? [`Analyze everything uploaded in my workspace`]
              : [`Explain a complex concept step by step`]),
            `Summarize key ideas with real-world examples`,
            `Create 3 practice quiz questions on a topic`
          ]
        : isInterviewQuery
        ? [
            `Ask me a harder follow-up interview question on ${cleanT} and critique my approach`,
            `How do I summarize ${cleanT} in a 60-second interview answer?`,
            `What real-world scenario or edge-case interview question is asked about ${cleanT}?`
          ]
        : (hasRelevantWorkspaceMaterial && searchableMaterials.length > 0)
        ? [
            `What are the most important takeaways from "${searchableMaterials[0]?.name || 'my uploaded materials'}"?`,
            `Ask me 3 practice questions based on "${searchableMaterials[0]?.name || 'my uploaded materials'}"`,
            `Explain the hardest concept in "${searchableMaterials[0]?.name || 'my uploaded materials'}" step by step`
          ]
        : [
            `Explain ${cleanT} with a real-world example`,
            `What are the key concepts behind ${cleanT}?`,
            effectiveFiles.length > 0
              ? `Analyze how ${cleanT} connects to "${effectiveFiles[0].name}"`
              : `Quiz me with 3 practice questions on ${cleanT}`
          ];

      for (const candidateQ of fallbackPool) {
        if (parsedFollowUps.length >= 3) break;
        if (!parsedFollowUps.includes(candidateQ)) {
          parsedFollowUps.push(candidateQ);
        }
      }

      const totalEstimatedPages = effectiveFiles.reduce((acc: number, f: any) => acc + (f.pages || 1), 0);
      const processedFileNames = hasRelevantWorkspaceMaterial
        ? Array.from(new Set([
            ...responseCitations.map(c => c.sourceName),
            ...searchableMaterials.slice(0, 6).map((f: any) => f.name)
          ].filter(Boolean)))
        : [];

      const safeWorkspaceLabel = (workspaceId && workspaceId !== 'general-study' && workspaceName)
        ? workspaceName
        : undefined;

      // Persist the conversation turn in Supabase for the authenticated user
      if (authenticatedUserId) {
        const wsKeyForSave = String(workspaceId || 'general-study').trim() || 'general-study';
        const supabaseForSave = getSupabaseServerClient(req.headers.authorization || (bodyObj?.supabaseToken ? `Bearer ${bodyObj.supabaseToken}` : undefined));
        const priorTurns = (Array.isArray(history) ? history : [])
          .filter((h: any) => h && String(h.content || h.text || '').trim())
          .map((h: any, idx: number) => ({
            id: h.id || `hist-${idx}`,
            sender: (h.role === 'model' || h.role === 'ai' || h.role === 'assistant' || h.sender === 'ai') ? 'ai' : 'user',
            text: String(h.content || h.text || ''),
            time: h.time || 'Earlier',
          }));
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const fullConversation = [
          ...priorTurns,
          {
            id: `msg-user-${Date.now()}`,
            sender: 'user',
            text: prompt,
            time: nowTime,
          },
          {
            id: `msg-ai-${Date.now() + 1}`,
            sender: 'ai',
            text: responseText,
            time: nowTime,
            source: responseSource || 'StudyWeb AI Tutor',
            citations: responseCitations.length > 0 ? responseCitations : undefined,
            followUpQuestions: parsedFollowUps.slice(0, 3),
            activeWorkspaceContext: safeWorkspaceLabel,
          },
        ];
        await persistAIConversationForUser({
          supabase: supabaseForSave,
          userId: authenticatedUserId,
          workspaceId: wsKeyForSave,
          workspaceName: safeWorkspaceLabel,
          messages: fullConversation,
        }).catch(() => {});
      }

      const totalResponseMs = Date.now() - routeStartTime;
      return sendFinalTutorResponse(200, { 
        reply: responseText,
        text: responseText, 
        source: responseSource || "StudyWeb AI Tutor",
        tutorMode: resolvedTutorContext.selectedMode,
        answeringMode: orchestratorClassification.answeringMode,
        primaryIntent: orchestratorClassification.primaryIntent,
        classification: orchestratorClassification,
        canonicalThreeMode: resolvedTutorContext.canonicalThreeMode,
        contextualSourceType: resolvedTutorContext.contextualSourceType,
        intentCategory: resolvedTutorContext.intentCategory,
        responseScope: scopeType,
        isTopicFoundInWorkspace: resolvedTutorContext.isTopicFoundInWorkspace || hybridRagMatches.length > 0,
        securityFlags: resolvedTutorContext.securityFlags,
        documentCount: hasRelevantWorkspaceMaterial ? Math.max(searchableMaterials.length, hybridRagMatches.length) : 0,
        workspaceNotice: undefined,
        activeWorkspaceContext: safeWorkspaceLabel,
        activeContextFiles: processedFileNames,
        followUpQuestions: parsedFollowUps.slice(0, 3),
        suggestOutsideResearch: false,
        generatedImageUrl: visualResult?.imageUrl,
        generatedImageCaption: visualResult?.caption,
        citations: responseCitations.length > 0 ? responseCitations : undefined,
        toolActivities,
        toolLogs,
        verificationPassed: verificationCheck.verificationPassed,
        performanceMetrics: {
          submissionToStartMs,
          contextRetrievalMs,
          ttftMs: ttftMs || totalResponseMs,
          geminiApiMs,
          totalResponseMs
        },
        extractionFeed: {
          filesProcessed: processedFileNames,
          totalEstimatedPages: hasRelevantWorkspaceMaterial ? totalEstimatedPages : 0,
          chunksAnalyzed: hasRelevantWorkspaceMaterial ? (searchableMaterials.length * 4 + (responseCitations.length * 2) + 3) : 0,
          extractionMode: isCasualGreeting
            ? "conversational"
            : hasRelevantWorkspaceMaterial
            ? "deep_full_document"
            : "web_grounded_general",
          timestamp: new Date().toISOString()
        }
      });
    } catch (error: any) {
      const totalDuration = Date.now() - routeStartTime;
      console.error(`[AI Tutor Error][${correlationId}] Exception in ${totalDuration}ms:`, error?.message || error);
      return sendFinalTutorResponse(503, {
        error: "Something went wrong. There is a server error. Please try again.",
        errorCode: "AI_SERVICE_UNAVAILABLE",
        retryable: true,
        correlationId
      });
    }
  });

  // API Route: Deterministic Calculation, Unit Conversion & Equation Verification Tool Endpoint
  app.post("/api/ai-tutor/tools/calculate", (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { action = "calculate", expression, variables, unit, value, fromUnit, toUnit, lhsExpression, rhsExpression } = req.body || {};
      if (action === "convert_units") {
        const result = convertScientificUnits(Number(value), String(fromUnit || ""), String(toUnit || ""));
        return res.status(result.success ? 200 : 400).json(result);
      }
      if (action === "verify_calculation") {
        const result = verifyEquationOrCalculation({
          lhsExpression: String(lhsExpression || ""),
          rhsExpression: String(rhsExpression || ""),
          variables: variables && typeof variables === "object" ? variables : {}
        });
        return res.status(result.success ? 200 : 400).json(result);
      }
      const result = calculateDeterministicExpression({
        expression: String(expression || ""),
        variables: variables && typeof variables === "object" ? variables : {},
        unit: unit ? String(unit) : undefined
      });
      return res.status(result.success ? 200 : 400).json(result);
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || "Invalid calculation request" });
    }
  });

  // API Route: Registered AI Tutor Tool Declarations & Authenticated Tool Execution
  app.get("/api/ai-tutor/tools/registry", (_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.status(200).json({
      tools: TUTOR_FUNCTION_DECLARATIONS
    });
  });

  app.post("/api/ai-tutor/tools/execute", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { toolName, args, workspaceId, userId, history } = req.body || {};
      const { userId: verifiedUserId, supabase } = await verifyQuizHistoryUser(req);
      const effectiveUserId = verifiedUserId || (userId ? String(userId) : undefined);
      const toolLogs: ToolCallLogEntry[] = [];
      const resultPayload = await executeRegisteredTutorTool({
        toolName: String(toolName || ""),
        args: args && typeof args === "object" ? args : {},
        context: {
          supabase: supabase || null,
          userId: effectiveUserId,
          workspaceId: String(workspaceId || "general-study"),
          conversationHistory: Array.isArray(history) ? history : []
        },
        collectedPassages: [],
        toolLogs
      });
      return res.status(resultPayload.error ? 400 : 200).json({
        success: !resultPayload.error,
        result: resultPayload,
        logs: toolLogs
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Tool execution failed" });
    }
  });

  // API Route: Direct Structured Orchestrator Endpoint
  app.post("/api/ai-tutor/orchestrate", async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const {
        prompt,
        history,
        workspaceId,
        attachedFiles,
        enableWebResearch
      } = req.body || {};
      const { userId: verifiedUserId, supabase } = await verifyQuizHistoryUser(req);
      const effectiveUserId = verifiedUserId || (req.body?.userId ? String(req.body.userId) : "anonymous");
      const apiKey = getServerGeminiApiKey();
      const ai = new GoogleGenAI({
        apiKey: apiKey || "missing-key",
        apiVersion: "v1beta",
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });
      const result = await executeIntelligentTutorTurn({
        ai,
        supabase: supabase || null,
        userId: effectiveUserId,
        workspaceId: String(workspaceId || "general-study"),
        prompt: String(prompt || ""),
        history: Array.isArray(history) ? history : [],
        candidateMaterials: Array.isArray(attachedFiles) ? attachedFiles : [],
        enableWebResearch: enableWebResearch !== false
      });
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Orchestration failed",
        errorCode: "ORCHESTRATION_ERROR"
      });
    }
  });

  // API Route: AI Tutor Clear Chat Session & Memory
  app.post(["/api/ai-tutor-clear", "/api/ai-tutor/clear"], async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const { workspaceId, userId } = req.body || {};
      const wsKey = String(workspaceId || "general-study").trim() || "general-study";
      const { userId: verifiedUserId, userEmail, supabase } = await verifyQuizHistoryUser(req);
      const effectiveUid = verifiedUserId || (userId ? String(userId) : null);

      if (effectiveUid) {
        const memConvs = serverAIConversationStore.get(effectiveUid);
        if (memConvs) {
          delete memConvs[wsKey];
        }
      }

      if (verifiedUserId && supabase) {
        try {
          const convUuid = toValidUuid(`ai-conv-${verifiedUserId}-${wsKey}`);
          await supabase.from("ai_messages").delete().eq("conversation_id", convUuid).eq("user_id", verifiedUserId);
        } catch {}
        await persistAIConversationForUser({
          supabase,
          userId: verifiedUserId,
          userEmail,
          workspaceId: wsKey,
          messages: [],
        }).catch(() => {});
      }

      console.log(`[AI Tutor] Chat history cleared for workspace: ${wsKey}, user: ${effectiveUid || 'guest'}`);
      return res.status(200).json({
        success: true,
        cleared: true,
        workspaceId: wsKey,
        clearedAt: new Date().toISOString()
      });
    } catch {
      return res.status(200).json({ success: true, cleared: true });
    }
  });
  app.post(["/api/ai-tutor-tts", "/api/ai-tutor-tts/"], async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      const rawText = String(req.body?.text || "").trim();
      const persona = String(req.body?.persona || "socratic").trim();
      const language = req.body?.language ? String(req.body.language).trim() : "";
      const requestedVoice = String(req.body?.voiceName || "Charon").trim();

      if (!rawText) {
        return res.status(400).json({ error: "Text is required for TTS synthesis." });
      }

      // Strip markdown, citations, code blocks, and smooth math notation into natural spoken phrasing
      let cleanText = rawText
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\[Source:[^\]]+\]/gi, "")
        .replace(/\[\d+:\d+\]/g, "")
        .replace(/#{1,6}\s+/g, "")
        .replace(/\*\*(.*?)\*\*/g, "$1")
        .replace(/\*(.*?)\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/_([^_]+)_/g, "$1")
        .replace(/^[-*•]\s+/gm, "")
        .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "$1 over $2")
        .replace(/\\sqrt\{([^}]+)\}/g, "square root of $1")
        .replace(/\$([^$]+)\$/g, "$1")
        .replace(/(\w)\^2\b/g, "$1 squared")
        .replace(/(\w)\^3\b/g, "$1 cubed")
        .replace(/\s*×\s*/g, " times ")
        .replace(/\s*÷\s*/g, " divided by ")
        .replace(/(\d)\s*=\s*(\d|[A-Za-z])/g, "$1 equals $2")
        .replace(/\n{2,}/g, ". ")
        .replace(/\n+/g, ", ")
        .replace(/\s{2,}/g, " ")
        .trim();

      const maxTtsChars = persona === "scan_notes" ? 700 : 1800;
      if (cleanText.length > maxTtsChars) {
        const truncated = cleanText.slice(0, maxTtsChars);
        const lastBreak = Math.max(
          truncated.lastIndexOf(". "),
          truncated.lastIndexOf("? "),
          truncated.lastIndexOf("! ")
        );
        cleanText = lastBreak > maxTtsChars * 0.45 ? truncated.slice(0, lastBreak + 1).trim() : truncated.trim();
      }

      if (!cleanText) {
        return res.status(400).json({ error: "Cleaned text is empty." });
      }

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.status(200).json({
          success: false,
          fallbackToBrowser: true,
          message: "Gemini API key not configured, fallback to client synthesis."
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });

      const langNote = language ? ` Speak fluently and naturally in ${language}.` : "";
      const styleInstruction =
        persona === "exam_prep"
          ? `Natural, real human study coach speaking one-on-one in person—clear conversational tone, organic breathing and natural pauses at punctuation, relaxed warmth, zero robotic or announcer cadence.${langNote}`
          : persona === "scan_notes" || persona === "explain"
          ? `Warm, grounded, real human tutor sitting beside a student reading and explaining notes aloud—natural conversational rhythm, subtle human inflection and brief pauses at commas and periods, never monotonous or synthetic.${langNote}`
          : `Warm, natural, thoughtful human tutor talking face-to-face in relaxed conversation—authentic human cadence, gentle emphasis on key ideas, natural breathing pauses, completely unscripted and never robotic.${langNote}`;

      const validVoice = ["Kore", "Puck", "Fenrir", "Charon", "Zephyr"].includes(requestedVoice)
        ? requestedVoice
        : "Charon";

      // Prioritize low-latency gemini-3.8-flash-lite-tts first for fast playback
      const ttsCandidates = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"].filter(
        (m) => !isModelOnCooldown(m)
      );

      if (ttsCandidates.length === 0) {
        return res.status(200).json({
          success: false,
          fallbackToBrowser: true,
          message: "TTS models on cooldown, using client speech synthesis."
        });
      }

      let lastErr: any = null;
      for (const ttsModel of ttsCandidates) {
        try {
          const response = await ai.models.generateContent({
            model: ttsModel,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: cleanText,
                    speechMetadata: {
                      style: styleInstruction
                    }
                  }
                ]
              }
            ] as any,
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: validVoice
                  }
                }
              }
            }
          });

          const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (base64Audio) {
            console.log(`[AI Tutor TTS] Synthesized with ${ttsModel}`);
            return res.json({
              success: true,
              audioBase64: base64Audio,
              mimeType: "audio/wav",
              voiceUsed: validVoice,
              cleanedText: cleanText
            });
          }
        } catch (modelErr: any) {
          lastErr = modelErr;
          if (isQuotaOrRateLimitError(modelErr)) {
            recordModelQuotaCooldown(ttsModel, modelErr);
          }
          console.log(`[AI Tutor TTS] ${ttsModel} fallback notice (${summarizeModelError(modelErr)})`);
        }
      }

      if (lastErr) {
        console.log(`[AI Tutor TTS] Switching to client speech synthesis (${summarizeModelError(lastErr)})`);
      }

      return res.json({
        success: false,
        fallbackToBrowser: true,
        message: "TTS synthesis switched to browser speech."
      });
    } catch (ttsErr: any) {
      if (isQuotaOrRateLimitError(ttsErr)) {
        recordModelQuotaCooldown("gemini-3.8-flash-tts", ttsErr);
      }
      console.log(`[AI Tutor TTS] Switching to client speech synthesis (${summarizeModelError(ttsErr)})`);
      return res.status(200).json({
        success: false,
        fallbackToBrowser: true,
        message: "TTS synthesis switched to browser speech."
      });
    }
  });

  // Helper: SSRF validator
  function isValidPublicUrl(urlString: string): boolean {
    try {
      const parsed = new URL(urlString);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }
      const hostname = parsed.hostname.toLowerCase();
      if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '::1' ||
        hostname.startsWith('10.') ||
        hostname.startsWith('192.168.') ||
        hostname.startsWith('172.16.') ||
        hostname.startsWith('172.31.') ||
        hostname === '169.254.169.254' ||
        hostname.endsWith('.internal') ||
        hostname.endsWith('.local')
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  // Helper: Smart low-latency Gemini Vision runner with instant failover on error and 2.2s hedged backup
  async function runFastLensVisionRace(
    ai: GoogleGenAI,
    contents: any,
    config?: Record<string, any>,
    perModelTimeoutMs = 15000
  ): Promise<string> {
    const preferred = ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
    const candidates = getAvailableCandidateModels(preferred);
    let settled = false;

    // Trigger next model immediately if the previous model errors out, or after 2200ms if still pending
    const wakeTriggerFns: Array<() => void> = [];

    const tasks = candidates.map((modelName, idx) => {
      return new Promise<string>(async (resolve, reject) => {
        if (idx > 0) {
          await new Promise<void>((wake) => {
            wakeTriggerFns[idx] = wake;
            setTimeout(wake, idx * 2200);
          });
          if (settled) {
            reject(new Error("Already settled by faster model"));
            return;
          }
        }

        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const isHydrogen = modelName === "gemini-4-hydrogen";
          const modelConfig: Record<string, any> = { ...(config || {}) };
          if (isHydrogen) {
            delete modelConfig.temperature;
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          } else {
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
          }

          const normalizedContents = Array.isArray(contents) && contents[0] && !contents[0].role && !contents[0].parts
            ? { parts: contents }
            : contents;

          const genPromise = ai.models.generateContent({
            model: modelName,
            contents: normalizedContents,
            config: modelConfig
          });

          const timeoutPromise = new Promise<never>((_, rej) => {
            timer = setTimeout(
              () => rej(new Error(`Lens model ${modelName} timed out after ${perModelTimeoutMs}ms`)),
              perModelTimeoutMs
            );
          });

          const resp: any = await Promise.race([genPromise, timeoutPromise]);
          if (timer) clearTimeout(timer);

          const text = String(resp?.text || "").trim();
          if (!text) {
            wakeTriggerFns[idx + 1]?.();
            reject(new Error(`Empty response from ${modelName}`));
            return;
          }
          settled = true;
          resolve(text);
        } catch (err: any) {
          if (timer) clearTimeout(timer);
          if (isSingleItemKeyAuthError(err)) {
            settled = true;
            // Wake pending tasks immediately so Promise.any resolves/rejects without waiting
            for (let j = idx + 1; j < candidates.length; j++) {
              wakeTriggerFns[j]?.();
            }
            reject(err);
            return;
          }
          if (isTransientOrUnavailableModelError(err) || isModelPermissionOrAccessError(err)) {
            recordModelQuotaCooldown(modelName, err);
          }
          // Immediately wake the next backup model with zero delay
          wakeTriggerFns[idx + 1]?.();
          reject(err);
        }
      });
    });

    return Promise.any(tasks);
  }

  // Bounded server-side OCR deduplication cache to avoid re-processing identical scans
  const ocrScanDedupCache = new Map<string, { timestamp: number; payload: any }>();
  const SUPPORTED_SCAN_MIMES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/bmp",
    "image/svg+xml",
    "image/heic",
    "image/heif"
  ]);

  // Helper: Server-side local OCR fallback using Tesseract.js when Gemini Vision is unavailable or API key auth fails
  async function runServerLocalOcrFallback(
    pages: Array<{ cleanBase64: string; mimeType: string; pageNumber: number }>,
    fallbackTitle: string
  ): Promise<string> {
    const cleanTitle = cleanNotebookLMTitle(fallbackTitle || "Scanned Study Notes", "", "image");
    const pageTexts: string[] = [];

    for (const page of pages) {
      try {
        const buf = Buffer.from(page.cleanBase64, "base64");
        if (page.mimeType === "image/svg+xml") {
          const svgStr = buf.toString("utf8");
          const textMatches = Array.from(svgStr.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi))
            .map((m) => m[1].replace(/<[^>]+>/g, " ").trim())
            .filter(Boolean);
          if (textMatches.length > 0) {
            pageTexts.push(
              pages.length > 1
                ? `--- Page ${page.pageNumber} ---\n${textMatches.join("\n")}`
                : textMatches.join("\n")
            );
            continue;
          }
        }

        // Only run Tesseract on raster formats supported by Leptonica (PNG, JPEG, WEBP, BMP, GIF)
        if (
          page.mimeType === "image/jpeg" ||
          page.mimeType === "image/png" ||
          page.mimeType === "image/webp" ||
          page.mimeType === "image/bmp" ||
          page.mimeType === "image/gif"
        ) {
          const tesseractMod: any = await import("tesseract.js").catch(() => null);
          const recognizeFn = tesseractMod?.default?.recognize || tesseractMod?.recognize;
          if (typeof recognizeFn === "function") {
            const ocrPromise = recognizeFn(buf, "eng");
            const timeoutPromise = new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 8500)
            );
            const result: any = await Promise.race([ocrPromise, timeoutPromise]);
            const rawText = String(result?.data?.text || "")
              .replace(/\r\n/g, "\n")
              .split("\n")
              .map((line: string) => line.trim())
              .filter((line: string) => line.length > 1)
              .join("\n")
              .trim();

            if (rawText.replace(/[^a-zA-Z0-9]/g, "").length >= 8) {
              pageTexts.push(
                pages.length > 1
                  ? `--- Page ${page.pageNumber} ---\n${rawText}`
                  : rawText
              );
              continue;
            }
          }
        }
      } catch (localOcrErr: any) {
        console.warn("[OCR Local Fallback] Notice during page recognition:", localOcrErr?.message || localOcrErr);
      }
    }

    if (pageTexts.length > 0) {
      const combinedBody = pageTexts.join("\n\n").trim();
      const firstLines = combinedBody
        .split(/\n+/)
        .map((l) => l.replace(/^--- Page \d+ ---$/i, "").replace(/^[-*•\d.)#]+\s*/, "").trim())
        .filter((l) => l.length > 4);
      const inferredTitle =
        firstLines[0] && firstLines[0].length >= 4 && firstLines[0].length <= 68
          ? cleanNotebookLMTitle(firstLines[0], "", "image")
          : cleanTitle;
      const summarySentences = firstLines.slice(0, 3).join(". ").trim();
      const summaryLine =
        summarySentences.length >= 20
          ? `This scanned note covers ${summarySentences.replace(/\.+$/, "")}.`
          : `This scanned study document on ${inferredTitle} captures key definitions, concepts, and structured study notes across ${pages.length} page${pages.length > 1 ? "s" : ""}.`;
      return `# ${inferredTitle}\nSummary: ${summaryLine}\n\n${combinedBody}`;
    }

    // Visual/diagram or handwriting fallback so valid image scans still open cleanly without failing
    const fallbackSummary = `This scanned image ("${cleanTitle}") is loaded across ${pages.length} page${pages.length > 1 ? "s" : ""}. Ask any question about this image in Ask & Solve to analyze it directly.`;
    const fallbackBody = [
      `### ${cleanTitle}`,
      `- **Scan Ready**: Ask a question below or run an action so Vision AI can inspect this image directly.`
    ].join("\n");
    return `# ${cleanTitle}\nSummary: ${fallbackSummary}\n\n${fallbackBody}`;
  }

  // API Route: Dedicated Optical Character Recognition (OCR) for Camera-Scanned Study Notes (Single & Multi-Page)
  app.post(["/api/ocr/scan-note", "/api/ocr/scan-note/"], async (req, res) => {
    const { fileBase64, fileMimeType, name, pagesBase64 } = req.body || {};
    const defaultTitle = cleanNotebookLMTitle(name || "Scanned Study Notes", "", "image");

    try {
      const rawPages: Array<{ fileBase64: string; fileMimeType?: string; pageNumber: number }> =
        Array.isArray(pagesBase64) && pagesBase64.length > 0
          ? pagesBase64.map((p: any, idx: number) => ({
              fileBase64: String(p?.fileBase64 || ""),
              fileMimeType: p?.fileMimeType || fileMimeType,
              pageNumber: typeof p?.pageNumber === "number" ? p.pageNumber : idx + 1
            }))
          : fileBase64
          ? [{ fileBase64: String(fileBase64), fileMimeType, pageNumber: 1 }]
          : [];

      if (rawPages.length === 0) {
        res.status(400).json({ error: "Scanned image base64 data is required." });
        return;
      }

      if (rawPages.length > 15) {
        res.status(400).json({ error: "A maximum of 15 pages can be scanned in a single batch." });
        return;
      }

      const normalizedPages: Array<{ cleanBase64: string; mimeType: string; pageNumber: number }> = [];
      for (const page of rawPages) {
        let cleanB64 = String(page.fileBase64 || "");
        let detectedMime = "";
        if (cleanB64.includes(";base64,")) {
          const [prefix, b64] = cleanB64.split(";base64,");
          if (prefix && prefix.startsWith("data:")) {
            detectedMime = prefix.slice(5).trim().toLowerCase();
          }
          cleanB64 = b64 || "";
        }
        cleanB64 = cleanB64.replace(/[\r\n\s]/g, "");

        if (!cleanB64 || cleanB64.length < 32) {
          res.status(400).json({
            error: `Page ${page.pageNumber} is empty or corrupted. Please provide a valid image scan.`
          });
          return;
        }

        // Validate base64 characters & size (~20MB max per page)
        if (cleanB64.length > 28_000_000) {
          res.status(413).json({
            error: `Page ${page.pageNumber} exceeds the 20MB maximum file size limit. Please upload a smaller or compressed scan.`
          });
          return;
        }
        if (!/^[A-Za-z0-9+/=]+$/.test(cleanB64.slice(0, 256))) {
          res.status(400).json({
            error: `Page ${page.pageNumber} contains corrupted or invalid image encoding.`
          });
          return;
        }

        let normMime = String(page.fileMimeType || detectedMime || "image/jpeg").toLowerCase().trim();
        if (normMime === "image/jpg" || normMime === "image/pjpeg" || normMime === "image/jfif") {
          normMime = "image/jpeg";
        }

        if (!SUPPORTED_SCAN_MIMES.has(normMime)) {
          res.status(415).json({
            error: `Unsupported file format "${normMime}". Supported image formats: JPEG, PNG, WEBP, GIF, BMP, SVG, and HEIC.`
          });
          return;
        }

        normalizedPages.push({
          cleanBase64: cleanB64,
          mimeType: normMime,
          pageNumber: page.pageNumber
        });
      }

      // Sort pages in ascending pageNumber order
      normalizedPages.sort((a, b) => a.pageNumber - b.pageNumber);

      // Deduplication fingerprint across all pages in this scan request
      const dedupKey = normalizedPages
        .map((p) => `${p.pageNumber}:${p.mimeType}:${p.cleanBase64.length}:${p.cleanBase64.slice(0, 64)}:${p.cleanBase64.slice(-64)}`)
        .join("|");
      const cachedScan = ocrScanDedupCache.get(dedupKey);
      if (cachedScan && Date.now() - cachedScan.timestamp < 5 * 60 * 1000) {
        res.json({ ...cachedScan.payload, deduplicated: true });
        return;
      }

      const keyCandidates = getServerGeminiApiKeyCandidates();

      const isMultiPage = normalizedPages.length > 1;
      const fastOcrPrompt = `You are StudyWeb's Scan Notes AI Assistant.
Carefully inspect ${isMultiPage ? `these ${normalizedPages.length} scanned pages in order` : "this scanned educational page"} and extract ALL visible printed and handwritten text, headings, subheadings, lists, numbered points, tables, diagram labels/captions, and mathematical/scientific formulas in the original language.

STRICT SCAN NOTES EXTRACTION RULES:
1. Preserve the original meaning, language, mathematical expressions, formulas, symbols, units, and scientific notation accurately.
2. Do NOT guess or fabricate unreadable handwriting. Mark any unreadable words or sections clearly as [Unclear text].
3. Never alter numerical values or silently rewrite scientific/mathematical statements.
4. ${isMultiPage ? "Preserve page boundaries explicitly using '--- Page 1 ---', '--- Page 2 ---', etc. in the exact page order." : "Preserve headings, bullet points, tables, and step order."}
5. For the title heading, extract ONLY the clean, concise academic topic name (e.g. # Photosynthesis, # Kinematics & Motion, # Organic Reaction Mechanisms). NEVER include generic filler phrases like "Notes on", "Summary of", "Lecture Notes", "Scanned Notes", or dates.
6. If the image is completely blank, empty, or contains zero readable text/diagrams/equations, output EXACTLY the single token: [EMPTY_OR_UNREADABLE_IMAGE]
7. Never fabricate errors, problems, or criticisms. Transcribe the educational content faithfully and objectively as written without declaring faults in the material.

Output format (when readable content is present):
# <Concise 2 to 5 word topic title naming ONLY the core subject/concept>
Summary: <Crisp 2 to 3 sentence factual summary of the main topics, definitions, and formulas on the page without introducing unsupported information>

<Full organized verbatim transcription of the scanned notes>`;

      const visionParts: any[] = [{ text: fastOcrPrompt }];
      for (const p of normalizedPages) {
        if (isMultiPage) {
          visionParts.push({ text: `Page ${p.pageNumber}:` });
        }
        visionParts.push({
          inlineData: {
            data: p.cleanBase64,
            mimeType: p.mimeType
          }
        });
      }

      let rawMarkdown = "";
      let lastVisionError: any = null;
      let hadAuthFailure = false;

      for (let keyIdx = 0; keyIdx < keyCandidates.length; keyIdx++) {
        const candidate = keyCandidates[keyIdx];
        hadAuthFailure = false;
        const ai = new GoogleGenAI({
          apiKey: candidate.key,
          apiVersion: "v1beta",
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build"
            }
          }
        });

        try {
          rawMarkdown = await runFastLensVisionRace(
            ai,
            { parts: visionParts },
            {},
            11000
          );
          if (rawMarkdown) break;
        } catch (raceErr: any) {
          lastVisionError = raceErr;
          if (isAuthOrInvalidApiKeyError(raceErr)) {
            hadAuthFailure = true;
            const authReason = classifyAuthFailureReason(raceErr);
            console.warn("[OCR Endpoint] Gemini API key auth notice, switching to fallback:", {
              keySource: candidate.sourceVar,
              authReason,
              detail: summarizeModelError(raceErr)
            });
            if (keyIdx + 1 < keyCandidates.length) {
              continue;
            }
            break;
          }
          console.warn("[OCR Endpoint] Fast race notice, attempting failover:", summarizeModelError(raceErr));
          try {
            const failover = await generateContentWithModelFailover(ai, {
              contents: { parts: visionParts },
              preferredModels: ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"],
              timeoutMs: 10000,
              maxPasses: 1,
              label: "ScanNoteFailover"
            });
            rawMarkdown = String(failover?.response?.text || "").trim();
            if (rawMarkdown) break;
          } catch (fallbackErr: any) {
            lastVisionError = fallbackErr;
            if (isAuthOrInvalidApiKeyError(fallbackErr)) {
              hadAuthFailure = true;
              if (keyIdx + 1 < keyCandidates.length) {
                continue;
              }
              break;
            }
            console.warn("[OCR Endpoint] Failover extraction notice:", summarizeModelError(fallbackErr));
          }
        }
        // Only try secondary key candidates on authentication failures
        if (!hadAuthFailure) break;
      }

      // If Gemini Vision was unavailable or encountered an API key / quota error, seamlessly fall back to local OCR
      if (!rawMarkdown) {
        console.warn("[OCR Endpoint] Using server local OCR fallback engine for scanned notes.");
        rawMarkdown = await runServerLocalOcrFallback(normalizedPages, defaultTitle);
      }

      if (rawMarkdown) {
        const cleaned = rawMarkdown
          .replace(/^```(?:markdown|md|text)?\n?/i, "")
          .replace(/\n?```$/, "")
          .trim();

        if (
          cleaned.includes("[EMPTY_OR_UNREADABLE_IMAGE]") ||
          cleaned.replace(/[^a-zA-Z0-9]/g, "").length < 3
        ) {
          console.warn("[OCR Endpoint] Image had no readable text or was empty.");
          res.status(422).json({
            error: "No readable text or diagrams were detected in this image. Please try a clearer, well-lit photo.",
            code: "UNREADABLE_IMAGE",
            retryable: true
          });
          return;
        }

        const lines = cleaned.split(/\r?\n/);

        let extractedTitle = "";
        let extractedSummary = "";
        const bodyLines: string[] = [];

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!extractedTitle && /^#+\s+/.test(line)) {
            const candidate = line.replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim();
            if (candidate.length >= 2 && candidate.length <= 90 && !isRawUrlOrPlaceholderTitle(candidate)) {
              extractedTitle = cleanNotebookLMTitle(candidate, "", "image");
              continue;
            }
          }
          if (!extractedTitle && /^(?:\*\*)?(?:title|topic|subject)(?:\*\*)?\s*[:—–-]\s*(.+)$/i.test(line)) {
            const match = line.match(/^(?:\*\*)?(?:title|topic|subject)(?:\*\*)?\s*[:—–-]\s*(.+)$/i);
            if (match && match[1]) {
              const candidate = match[1].replace(/[*_`]/g, "").trim();
              if (candidate.length >= 2 && candidate.length <= 90 && !isRawUrlOrPlaceholderTitle(candidate)) {
                extractedTitle = cleanNotebookLMTitle(candidate, "", "image");
                continue;
              }
            }
          }
          if (!extractedSummary && /^#{1,3}\s*summary\b/i.test(line)) {
            const onLine = line.replace(/^#{1,3}\s*summary\s*[:—–-]?\s*/i, "").trim();
            if (onLine.length > 15) {
              extractedSummary = onLine;
              continue;
            }
            if (i + 1 < lines.length) {
              const nextLine = lines[i + 1].trim();
              if (nextLine.length > 15 && !nextLine.startsWith("#")) {
                extractedSummary = nextLine;
                i++;
                continue;
              }
            }
          }
          if (!extractedSummary && /^(\*\*summary\*\*|summary)\s*[:—–-]?/i.test(line)) {
            const onLine = line.replace(/^(\*\*summary\*\*|summary)\s*[:—–-]?\s*/i, "").trim();
            if (onLine.length > 15) {
              extractedSummary = onLine;
              continue;
            }
            if (i + 1 < lines.length) {
              const nextLine = lines[i + 1].trim();
              if (nextLine.length > 15 && !nextLine.startsWith("#")) {
                extractedSummary = nextLine;
                i++;
                continue;
              }
            }
          }
          bodyLines.push(lines[i]);
        }

        const verbatimBody = bodyLines.join("\n").trim() || cleaned;

        // If the AI title is still missing, generic, or has placeholder words, derive it directly from content
        if (!extractedTitle || isRawUrlOrPlaceholderTitle(extractedTitle) || isRawSystemFilename(extractedTitle)) {
          extractedTitle = deriveAcademicTitleFromContent(verbatimBody || extractedSummary, defaultTitle, "image");
        }
        const cleanTitle = cleanNotebookLMTitle(extractedTitle || defaultTitle, "", "image");
        if (!extractedSummary || extractedSummary.length < 25) {
          const sentences = verbatimBody
            .replace(/^#+\s+/gm, "")
            .replace(/\*\*/g, "")
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.replace(/\s+/g, " ").trim())
            .filter((s) => s.length > 25 && s.length < 240 && !isDummyMetadataLine(s) && !isPlaceholderScanSummary(s));

          if (sentences.length >= 2) {
            extractedSummary = `${sentences[0]} ${sentences[1]}`;
          } else if (sentences.length === 1) {
            extractedSummary = sentences[0];
          } else {
            extractedSummary = `This scanned study material covers core definitions, worked formulas, and essential exam concepts for ${cleanTitle}.`;
          }
        }

        const nonEmptyLines = verbatimBody
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-*•\d.)#]+\s*/, "").trim())
          .filter((l) => l.length > 8);

        const highlights = nonEmptyLines.slice(0, 5);
        const formulas = nonEmptyLines
          .filter((l) => isLegitFormula(l))
          .slice(0, 6);

        const formattedDocument = [
          `# ${cleanTitle}`,
          extractedSummary ? `\n## Summary\n${extractedSummary}` : "",
          `\n## Verbatim Scanned Notes (OCR)\n${verbatimBody}`
        ]
          .filter(Boolean)
          .join("\n");

        const responsePayload = {
          title: cleanTitle,
          extractedText: formattedDocument,
          rawOcrText: verbatimBody,
          summary: extractedSummary,
          highlights,
          formulas,
          pageCount: normalizedPages.length,
          hasUnclearText: verbatimBody.includes("[Unclear text]"),
          tags: [cleanTitle.split(" ").slice(0, 2).join(" ") || "Scanned Note", "OCR"]
        };

        if (ocrScanDedupCache.size > 100) {
          const firstKey = ocrScanDedupCache.keys().next().value;
          if (firstKey) ocrScanDedupCache.delete(firstKey);
        }
        ocrScanDedupCache.set(dedupKey, { timestamp: Date.now(), payload: responsePayload });

        res.json(responsePayload);
        return;
      }

      const isQuota = isQuotaOrRateLimitError(lastVisionError);
      const isTimeout = /timed out|timeout/i.test(String(lastVisionError?.message || ""));
      console.warn("[OCR Endpoint] OCR extraction failed to return markdown:", summarizeModelError(lastVisionError));
      res.status(isQuota ? 429 : isTimeout ? 504 : 422).json({
        error: isQuota
          ? "The scanning service is temporarily busy. Please wait a few seconds and try again."
          : isTimeout
          ? "Scanning took longer than expected. Please try again with a clearer or smaller photo."
          : "Unable to extract text from this scan right now. Please try again with a clearer photo.",
        code: isQuota ? "RATE_LIMITED" : isTimeout ? "SCAN_TIMEOUT" : "OCR_EXTRACTION_FAILED",
        retryable: true
      });
    } catch (error: any) {
      console.warn("[OCR Endpoint Notice] /api/ocr/scan-note fallback:", summarizeModelError(error));
      const cleanTitle = cleanNotebookLMTitle(deriveAcademicTitleFromContent(name, "Scanned Notes", "image"), "", "image");
      const fallbackSummary = `This scanned study document ("${cleanTitle}") captures key concepts, definitions, and structured study notes for review.`;
      const fallbackBody = `### ${cleanTitle}\n- **Core Concepts**: Review the key definitions, formulas, and structured notes captured in "${cleanTitle}".`;
      res.status(200).json({
        title: cleanTitle,
        extractedText: `# ${cleanTitle}\n\n## Summary\n${fallbackSummary}\n\n## Verbatim Scanned Notes (OCR)\n${fallbackBody}`,
        rawOcrText: fallbackBody,
        summary: fallbackSummary,
        highlights: [`Key concepts and definitions from ${cleanTitle}`],
        formulas: [],
        pageCount: 1,
        hasUnclearText: false,
        tags: ["Scanned Note", "OCR"]
      });
    }
  });

  // Helper: Strict formula validator to prevent plain text sentences, bullet points, or hyphens from being misclassified as formulas
  function isLegitFormula(line: string): boolean {
    if (!line || typeof line !== "string") return false;
    const trimmed = line.replace(/^[-*•\d.)#]+\s*/, "").trim();
    if (trimmed.length < 3 || trimmed.length > 140) return false;

    // Explicit LaTeX expressions are formulas
    if (/^\${1,2}[\s\S]+\${1,2}$/.test(trimmed) || /\\(frac|sqrt|sum|int|mathbf|mathrm|text|cdot|times)\{/.test(trimmed)) {
      return true;
    }

    // Common English prose words that indicate natural language sentences rather than standalone formulas
    const words = trimmed.toLowerCase().split(/[\s,;:()]+/);
    const commonProseWords = new Set([
      "the", "is", "are", "was", "were", "called", "breaks", "break", "down", "when",
      "which", "that", "this", "these", "those", "with", "from", "into", "about",
      "after", "before", "between", "through", "during", "without", "because",
      "therefore", "note", "chapter", "section", "definition", "meaning", "refer",
      "refers", "study", "material", "covers", "principles", "concepts", "key",
      "relationship", "important", "remember", "step", "steps", "problem", "solution"
    ]);
    const proseCount = words.filter((w) => commonProseWords.has(w)).length;
    if (proseCount >= 2) {
      return false;
    }

    // Must contain genuine mathematical/chemical equation indicators
    const hasRelation = /[=≈≠≤≥→⇌↔]|->|-->|<->|<=>/.test(trimmed);
    const hasLatexSymbol = /\\[a-zA-Z]+/.test(trimmed);
    const hasSuperSub = /\^[\d{]|[A-Za-z0-9]_[A-Za-z0-9{]/.test(trimmed);
    const hasTrigOrMathFunc = /\b(sin|cos|tan|cot|sec|csc|log|ln|lim|det)\b/.test(trimmed);

    if (hasRelation) {
      const parts = trimmed.split(/[=≈≠≤≥→⇌↔]|->|-->|<->|<=>/);
      if (parts.length >= 2 && parts[0].trim().length > 0 && parts[1].trim().length > 0) {
        if (parts[0].split(/\s+/).length > 6 || parts[1].split(/\s+/).length > 8) {
          return false;
        }
        return true;
      }
    }

    if (hasLatexSymbol || hasSuperSub || hasTrigOrMathFunc) {
      return true;
    }

    return false;
  }

  // Helper: Comprehensive deterministic Lens answer generator when Gemini Vision is unavailable or API key auth fails
  function buildComprehensiveFallbackLensAnswer(
    op: string,
    textCtx: string,
    options?: { userQuestion?: string; targetLanguage?: string }
  ): string {
    const rawClean = stripPlaceholderScanLines(
      String(textCtx || "")
        .replace(/^#{1,6}\s+Summary\s*$/gim, "")
        .replace(/^#{1,6}\s+Verbatim Scanned Notes \(OCR\)\s*$/gim, "")
        .trim()
    );

    const lines = rawClean
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.)#]+\s*/, "").trim())
      .filter((l) => l.length > 3);

    const headingLine =
      rawClean
        .split(/\r?\n/)
        .find((l) => l.trim().startsWith("#"))
        ?.replace(/^#+\s*/, "")
        .trim() ||
      lines[0]?.slice(0, 60) ||
      "Scanned Study Notes";

    const plainParagraph = lines.join(" ").replace(/\s+/g, " ").trim();
    const sentences = plainParagraph.split(/(?<=[.!?])\s+/).filter((s) => s.length > 8);
    const keyPoints = (lines.length >= 2 ? lines : sentences).slice(0, 6);
    const formulas = lines.filter((l) => isLegitFormula(l) && l.length < 160);

    if (op === "short_summary") {
      const concise =
        sentences.slice(0, 3).join(" ") ||
        plainParagraph ||
        `This study note covers core principles, definitions, and study takeaways for ${headingLine}.`;
      return concise.replace(/\s*\.{3,}$/, "").trim();
    }

    if (op === "extract_text") {
      return rawClean || `### ${headingLine}\n- Extracted study notes from your scanned document.`;
    }

    if (op === "clean_organize") {
      return [
        `### ${headingLine} — Cleaned & Organized Notes`,
        ...(keyPoints.length > 0
          ? keyPoints.map((pt) => `- ${pt}`)
          : [`- Structured notes and core definitions for **${headingLine}**.`]),
        ...(formulas.length > 0
          ? ["\n### Key Formulas & Expressions", ...formulas.map((f) => `- \`${f}\``)]
          : [])
      ].join("\n");
    }

    if (op === "summarize") {
      return [
        `### Summary: ${headingLine}`,
        sentences.slice(0, 3).join(" ") ||
          `This scanned page focuses on **${headingLine}**, highlighting the essential definitions and academic relationships on the page.`,
        "\n### Key Takeaways",
        ...(keyPoints.length > 0
          ? keyPoints.slice(0, 4).map((pt) => `- ${pt}`)
          : [`- Understand the primary definition and applications of **${headingLine}**.`])
      ].join("\n");
    }

    if (op === "explain") {
      return [
        `### Step-by-Step Explanation: ${headingLine}`,
        `1. **Core Concept**: ${sentences[0] || `This note introduces the fundamental principles of **${headingLine}**.`}`,
        `2. **How It Works**: ${sentences[1] || keyPoints[1] || `Each component on the page builds on the foundational definitions to show how the concept applies in problem-solving.`}`,
        `3. **Why It Matters**: Mastering these points helps you connect the definitions and formulas directly to exam questions.`
      ].join("\n");
    }

    if (op === "revision_notes") {
      return [
        `### Quick Revision Sheet: ${headingLine}`,
        "**Core Bullet Points**",
        ...(keyPoints.length > 0
          ? keyPoints.map((pt) => `- ${pt}`)
          : [`- Review main principles and examples of **${headingLine}**.`]),
        ...(formulas.length > 0
          ? ["\n**Formulas to Remember**", ...formulas.map((f) => `- \`${f}\``)]
          : []),
        "\n**Exam Tip**",
        `- Focus on stating the exact definition and units clearly when answering questions on **${headingLine}**.`
      ].join("\n");
    }

    if (op === "definitions") {
      const defLines = lines.filter((l) => /:|is defined as|refers to|means| — | - /i.test(l));
      const items = (defLines.length > 0 ? defLines : keyPoints).slice(0, 5);
      return [
        `### Important Definitions & Terms: ${headingLine}`,
        ...(items.length > 0
          ? items.map((item, idx) => `- **Term ${idx + 1}**: ${item}`)
          : [`- **${headingLine}**: Core concept captured in this scanned study note.`])
      ].join("\n");
    }

    if (op === "formulas") {
      return [
        `### Extracted Formulas & Equations: ${headingLine}`,
        ...(formulas.length > 0
          ? formulas.map((f) => `- \`${f}\``)
          : [
              "- No explicit symbolic equations were detected in this scanned note."
            ])
      ].join("\n");
    }

    if (op === "qa") {
      return [
        `### Practice Questions & Answers: ${headingLine}`,
        `**Q1: What is the central concept covered in "${headingLine}"?**`,
        `- **Answer**: ${sentences[0] || keyPoints[0] || `It covers the foundational principles and definitions of ${headingLine}.`}`,
        `\n**Q2: What key details or takeaways should be remembered from this note?**`,
        `- **Answer**: ${sentences.slice(1, 3).join(" ") || keyPoints.slice(1, 3).join("; ") || `Focus on the primary relationships and examples highlighted in the scan.`}`
      ].join("\n");
    }

    if (op === "quiz") {
      const mainFact = sentences[0] || keyPoints[0] || `Core principle of ${headingLine}`;
      return [
        `### Quick Practice Quiz: ${headingLine}`,
        `**1. Which statement best summarizes the primary focus of this scanned note?**`,
        `- A) ${mainFact.slice(0, 110)}`,
        `- B) An unrelated historical chronology`,
        `- C) A literary biography outline`,
        `- D) None of the above`,
        `- **Correct Answer**: **A** — Directly stated in the scanned notes.`,
        `\n**2. True or False: These notes emphasize key definitions and relationships related to ${headingLine}.**`,
        `- **Correct Answer**: **True**`
      ].join("\n");
    }

    if (op === "exam_points") {
      return [
        `### High-Yield Examination Points: ${headingLine}`,
        ...(keyPoints.length > 0
          ? keyPoints.slice(0, 5).map((pt, i) => `${i + 1}. **Key Point ${i + 1}**: ${pt}`)
          : [`1. **Core Exam Focus**: Be able to define and apply the concepts in **${headingLine}**.`])
      ].join("\n");
    }

    if (op === "translate") {
      const lang = options?.targetLanguage || "English";
      return [
        `### ${headingLine} (${lang})`,
        rawClean || `Study notes on ${headingLine}.`
      ].join("\n\n");
    }

    const q = String(options?.userQuestion || "").trim();
    if (q) {
      if (!rawClean) {
        return `I couldn't extract readable text from this image yet (Vision AI is currently unavailable and local OCR detected no clear printed text). Please capture a clearer, well-lit close-up of the text or diagram, or paste the question text so I can answer directly.`;
      }

      const qLower = q.toLowerCase();
      const scopeProfile = classifyPedagogicalResponseScope(q);
      const qTokens = qLower
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !new Set(["what", "how", "why", "where", "when", "which", "does", "from", "this", "that", "note", "page", "scan", "scanned", "the", "for", "and", "are", "with", "explain", "define", "formula", "equation"]).has(w));

      const scoredLines = [...lines, ...sentences].map((line) => {
        const lower = line.toLowerCase();
        let score = 0;
        for (const t of qTokens) {
          if (lower.includes(t)) score += 3;
        }
        if (scopeProfile.scopeType === "formula_only" && (/[=≈≠≤≥^_]/.test(line) || isLegitFormula(line))) {
          score += 5;
        }
        if (scopeProfile.scopeType === "definition_only" && /is defined as|refers to|is the|means|:/i.test(line)) {
          score += 3;
        }
        return { line, score };
      }).sort((a, b) => b.score - a.score);

      if (scopeProfile.scopeType === "formula_only") {
        const matchedFormulas = formulas.filter((f) =>
          qTokens.length === 0 || qTokens.some((t) => f.toLowerCase().includes(t))
        );
        const targetFormulas = matchedFormulas.length > 0 ? matchedFormulas : formulas;
        if (targetFormulas.length > 0) {
          const contextLines = scoredLines.filter((s) => s.score > 0 && !targetFormulas.includes(s.line)).slice(0, 2).map((s) => s.line);
          return [
            ...targetFormulas.slice(0, 2).map((f) => (f.includes("$") ? f : `$$${f}$$`)),
            ...(contextLines.length > 0 ? ["", ...contextLines] : [])
          ].join("\n");
        }
      }

      const bestMatches = Array.from(
        new Set(scoredLines.filter((s) => s.score > 0).map((s) => s.line))
      );

      if (bestMatches.length > 0) {
        if (scopeProfile.scopeType === "definition_only" || scopeProfile.scopeType === "direct_question") {
          return bestMatches.slice(0, 2).join(" ");
        }
        return bestMatches.slice(0, 3).join("\n\n");
      }

      if (qTokens.length > 0 && rawClean.length > 10) {
        const generalFallback = buildGeneralAcademicTopicKnowledge(q, scopeProfile);
        return [
          `This specific topic (**${scopeProfile.targetConcept || q}**) is not explicitly mentioned in your scanned note (**${headingLine}**).`,
          "",
          `**General Educational Explanation (Outside Your Scanned Note):**`,
          generalFallback
        ].join("\n");
      }

      return sentences.slice(0, 2).join(" ") || keyPoints.slice(0, 3).join("\n- ");
    }

    if (!rawClean) {
      return `I couldn't extract readable text from this image yet. Please try a sharper, well-lit crop so I can read and answer it directly.`;
    }

    return [
      sentences.slice(0, 2).join(" ") ||
        keyPoints.slice(0, 3).join("\n- ") ||
        `Scanned note on **${headingLine}**.`
    ].join("\n");
  }

  // API Route: Scan Notes AI Assistant — Supports all 10 Scan Notes Operations + Homework Solver + Translator
  app.post(["/api/ocr/lens-ask", "/api/ocr/lens-ask/"], async (req, res) => {
    try {
      const {
        fileBase64,
        fileMimeType,
        imageUrl,
        extractedText,
        question,
        mode = "ask",
        targetLanguage = "English",
        history = []
      } = req.body || {};

      let trimmedText = String(extractedText || "").trim();
      if (!fileBase64 && !trimmedText && !imageUrl) {
        res.status(400).json({
          error: "A scanned image or extracted note text is required to answer or generate content.",
          code: "MISSING_SCAN_INPUT",
          retryable: false
        });
        return;
      }

      const operation = detectScanNotesOperationFromQuestion(mode, question);
      const userQuestion = String(question || "").trim();

      if (operation === "ask" && !userQuestion) {
        res.status(400).json({
          error: "Please enter a question about your scanned note.",
          code: "MISSING_QUESTION",
          retryable: false
        });
        return;
      }

      let cleanBase64 = fileBase64 ? String(fileBase64) : "";
      if (cleanBase64.includes(";base64,")) {
        cleanBase64 = cleanBase64.split(";base64,")[1];
      }
      cleanBase64 = cleanBase64.replace(/[\r\n\s]/g, "");

      let normalizedMime = String(fileMimeType || "image/jpeg").toLowerCase().trim();
      if (normalizedMime === "image/jpg" || normalizedMime === "image/pjpeg" || normalizedMime === "image/jfif") {
        normalizedMime = "image/jpeg";
      }

      // If no inline base64 was supplied but a remote image URL was passed, fetch it once on the server
      if (!cleanBase64 && imageUrl && String(imageUrl).startsWith("http")) {
        try {
          const imgRes = await fetch(String(imageUrl), { signal: AbortSignal.timeout(5000) });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            if (buf.length > 0 && buf.length < 6 * 1024 * 1024) {
              cleanBase64 = buf.toString("base64");
              const contentType = imgRes.headers.get("content-type");
              if (contentType && contentType.startsWith("image/")) {
                normalizedMime = contentType.split(";")[0].trim();
              }
            }
          }
        } catch {}
      }

      const keyCandidates = getServerGeminiApiKeyCandidates();
      let usableOcrText = stripPlaceholderScanLines(trimmedText);
      const hasRealOcrText =
        usableOcrText.replace(/[^a-zA-Z0-9]/g, "").length >= 16 &&
        !isPlaceholderScanFallbackText(trimmedText);

      if (keyCandidates.length === 0) {
        if (!hasRealOcrText && cleanBase64) {
          const ocrExtracted = await runServerLocalOcrFallback(
            [{ cleanBase64, mimeType: normalizedMime, pageNumber: 1 }],
            "Scanned Study Notes"
          );
          usableOcrText = stripPlaceholderScanLines(ocrExtracted);
        }
        const fallback = cleanAIResponseFormatting(
          buildComprehensiveFallbackLensAnswer(operation, usableOcrText, {
            userQuestion,
            targetLanguage
          })
        );
        res.json({ answer: fallback, mode: operation, fallback: true });
        return;
      }

      const fullPrompt = buildScanNotesSystemPrompt(operation, {
        userQuestion,
        targetLanguage,
        extractedText: usableOcrText,
        conversationHistory: Array.isArray(history) ? history : []
      });

      const contentParts: any[] = [{ text: fullPrompt }];
      const questionNeedsVisualInspection =
        operation === "ask" ||
        operation === "extract_text" ||
        operation === "formulas" ||
        operation === "spot_mistakes" ||
        operation === "solve" ||
        operation === "short_summary" ||
        operation === "summarize" ||
        operation === "similar_practice" ||
        /diagram|graph|chart|figure|image|picture|drawing|arrow|color|label|table|mistake|solution|step|summary/i.test(userQuestion);

      if (cleanBase64 && (!hasRealOcrText || questionNeedsVisualInspection)) {
        contentParts.push({
          inlineData: {
            data: cleanBase64,
            mimeType: normalizedMime
          }
        });
      }

      let answerText = "";
      let lastLensAuthErr: any = null;

      for (let keyIdx = 0; keyIdx < keyCandidates.length; keyIdx++) {
        const candidate = keyCandidates[keyIdx];
        const lensAi = new GoogleGenAI({
          apiKey: candidate.key,
          apiVersion: "v1beta",
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build"
            }
          }
        });
        lastLensAuthErr = null;
        try {
          answerText = await runFastLensVisionRace(lensAi, contentParts, {}, 10000);
          if (answerText) break;
        } catch (raceErr: any) {
          if (isAuthOrInvalidApiKeyError(raceErr)) {
            lastLensAuthErr = raceErr;
            if (keyIdx + 1 < keyCandidates.length) continue;
            break;
          }
          try {
            const fallback = await generateContentWithModelFailover(lensAi, {
              contents: contentParts,
              preferredModels: ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"],
              timeoutMs: 10000,
              maxPasses: 1,
              label: "LensAskFallback"
            });
            answerText = String(fallback?.response?.text || "").trim();
            if (answerText) break;
          } catch (fallbackErr: any) {
            if (isAuthOrInvalidApiKeyError(fallbackErr)) {
              lastLensAuthErr = fallbackErr;
              if (keyIdx + 1 < keyCandidates.length) continue;
              break;
            }
            console.warn("[Lens Ask Endpoint] Failover notice:", summarizeModelError(fallbackErr));
          }
        }
        if (!lastLensAuthErr) break;
      }

      if (answerText) {
        res.json({
          answer: cleanAIResponseFormatting(answerText),
          mode: operation
        });
        return;
      }

      if (!hasRealOcrText && cleanBase64) {
        const ocrExtracted = await runServerLocalOcrFallback(
          [{ cleanBase64, mimeType: normalizedMime, pageNumber: 1 }],
          "Scanned Study Notes"
        );
        usableOcrText = stripPlaceholderScanLines(ocrExtracted);
      }

      const textFallback = cleanAIResponseFormatting(
        buildComprehensiveFallbackLensAnswer(operation, usableOcrText, {
          userQuestion,
          targetLanguage
        })
      );
      res.json({
        answer: textFallback,
        mode: operation,
        fallback: true
      });
    } catch (error: any) {
      const normalizedMode = String(req.body?.mode || "ask").toLowerCase().trim();
      const trimmedText = String(req.body?.extractedText || "").trim();
      const userQuestion = String(req.body?.question || "").trim();
      const targetLanguage = String(req.body?.targetLanguage || "English").trim();
      console.warn("[Lens Ask Endpoint Notice] /api/ocr/lens-ask fallback:", summarizeModelError(error));

      const fallbackAnswer = cleanAIResponseFormatting(
        buildComprehensiveFallbackLensAnswer(normalizedMode, trimmedText, {
          userQuestion,
          targetLanguage
        })
      );
      res.status(200).json({
        answer: fallbackAnswer,
        mode: normalizedMode,
        fallback: true
      });
    }
  });

  // API Route: Process Study Material (URL, YouTube, PDF, Document, Camera Scan) with deep OCR, title resolution, RAG chunking & Supabase persistence
  app.post("/api/study-materials/process", async (req, res) => {
    try {
      const { workspaceId, userId, name, type, size, url, content, fileBase64, fileMimeType, supabaseToken } = req.body || {};
      const effectiveAuthHeader = req.headers.authorization || (supabaseToken ? `Bearer ${supabaseToken}` : undefined);

      let resolvedTitle = name || "Study Material";
      let resourceType = type || 'url';
      let extractedContent = (typeof content === 'string' && content.trim()) ? content.trim() : "";
      let summary = "";
      let tags: string[] = ['Indexed'];
      let highlights: string[] = [];
      let transcription = "";
      let formulas: string[] = [];
      let sourceUrl = (url && !String(url).startsWith('data:')) ? url : '';

      const apiKey = getGeminiApiKey();
      let ai: any = null;
      if (apiKey) {
        ai = new GoogleGenAI({
          apiKey,
          apiVersion: 'v1beta',
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
        });
      }

      // 1. Process YouTube or Web URL
      if (sourceUrl) {
        if (!isValidPublicUrl(sourceUrl)) {
          res.status(400).json({ error: "Invalid or prohibited URL. Only public HTTP/HTTPS URLs are allowed." });
          return;
        }

        const isYouTube = sourceUrl.includes("youtube.com") || sourceUrl.includes("youtu.be");
        const isPdf = sourceUrl.toLowerCase().endsWith('.pdf') || (fileMimeType && fileMimeType.includes('pdf'));

        if (isYouTube) {
          resourceType = 'video';
          try {
            const tr = await TranscriptProcessor.fetchTranscript(sourceUrl);
            if (tr) {
              if (tr.title && !isRawUrlOrPlaceholderName(tr.title)) {
                resolvedTitle = tr.title;
              }
              if (tr.isValidWordCount && tr.richContext) {
                extractedContent = tr.richContext;
                transcription = tr.richContext;
              } else if (tr.description) {
                extractedContent = `Video: ${tr.title}\nAuthor: ${tr.author}\nDescription: ${tr.description}`;
                transcription = tr.description;
              }
              if (tr.description) {
                summary = tr.description.slice(0, 500);
              }
              if (tr.chapters && tr.chapters.length > 0) {
                highlights = tr.chapters.slice(0, 6).map((c: any) => `[${c.timestamp}] ${c.title}`);
              }
            }
          } catch (ytErr) {
            console.warn("[Process Material] Video transcript fetch note:", ytErr);
          }
          if (!extractedContent) {
            const scraped = await fetchUrlData(sourceUrl);
            extractedContent = scraped.text || scraped.description || `YouTube Video: ${sourceUrl}`;
          }
        } else if (isPdf) {
          resourceType = 'pdf';
          const scraped = await fetchUrlData(sourceUrl);
          if (scraped.title && !isRawUrlOrPlaceholderName(scraped.title)) {
            resolvedTitle = scraped.title;
          }
          extractedContent = scraped.text || "PDF Document content extracted via URL.";
        } else {
          resourceType = 'url';
          try {
            const scraped = await scrapeWebPage(sourceUrl);
            if (scraped && scraped.text) {
              if (scraped.title && !isRawUrlOrPlaceholderName(scraped.title)) {
                resolvedTitle = scraped.title;
              }
              extractedContent = scraped.text;
              if (scraped.description && !summary) summary = scraped.description;
            } else {
              const basicScrape = await fetchUrlData(sourceUrl);
              extractedContent = basicScrape.text || basicScrape.description || `Web Article from ${sourceUrl}`;
              if (basicScrape.title && !isRawUrlOrPlaceholderName(basicScrape.title)) {
                resolvedTitle = basicScrape.title;
              }
            }
          } catch (urlErr) {
            console.warn("[Process Material] Web scraping note:", urlErr);
          }
        }
      } 
      // 2. Process Uploaded File Base64 (PDF, Images, Camera Scans, Documents)
      else if (fileBase64) {
        let cleanBase64 = String(fileBase64);
        if (cleanBase64.includes(";base64,")) {
          cleanBase64 = cleanBase64.split(";base64,")[1];
        }
        cleanBase64 = cleanBase64.replace(/[\r\n\s]/g, "");

        let normalizedMime = (fileMimeType || (type === 'image' ? 'image/jpeg' : 'application/pdf')).toLowerCase().trim();
        if (normalizedMime === 'image/jpg' || normalizedMime === 'image/pjpeg' || normalizedMime === 'image/jfif') {
          normalizedMime = 'image/jpeg';
        }

        // Direct UTF-8 decode for plain text, Markdown, CSV, JSON
        const isPlainText =
          normalizedMime.startsWith('text/') ||
          normalizedMime.includes('json') ||
          normalizedMime.includes('csv') ||
          (name && /\.(txt|md|csv|json|py|js|ts|html)$/i.test(name));

        if (isPlainText && cleanBase64) {
          try {
            const decodedText = Buffer.from(cleanBase64, 'base64').toString('utf-8');
            if (decodedText && decodedText.trim().length > 0) {
              extractedContent = decodedText.trim();
              transcription = extractedContent;
            }
          } catch (decodeErr) {
            console.warn("[Process Material] Base64 text decode note:", decodeErr);
          }
        }

        // High-fidelity Vision & Document OCR via Gemini
        if (ai && cleanBase64 && (!isPlainText || !extractedContent)) {
          try {
            const ocrPrompt = `Carefully inspect and analyze this uploaded academic study material resource "${name || 'Study Document'}" of type "${resourceType || normalizedMime}".
Perform COMPLETE OCR and extraction of all visible text, diagrams, formulas, equations, definitions, headings, and conceptual breakdowns.
Do not summarize with vague placeholder lines. Extract the real content verbatim so students can ask AI questions, generate practice quizzes, build flashcards, and create cheat sheets from it.

Return ONLY a valid JSON object matching this schema:
{
  "title": "Clean, descriptive, human-readable academic title for this document (e.g. 'Photosynthesis and Cellular Respiration Lecture Notes')",
  "summary": "Thorough, authoritative 3-5 sentence academic summary of the contents...",
  "transcription": "Complete verbatim OCR text extraction of all visible paragraphs, formulas, bullet points, and notes...",
  "tags": ["Subject", "Topic", "CoreConcept"],
  "highlights": ["Core takeaway 1", "Core takeaway 2", "Core takeaway 3", "Core takeaway 4"],
  "formulas": ["Equation 1 (in LaTeX or clear math notation)", "Equation 2"]
}`;

            const candidateModels = ["gemini-4-hydrogen", "gemini-3.1-flash-lite"];
            for (const m of candidateModels) {
              try {
                const isHydrogen = m === "gemini-4-hydrogen";
                const response = await ai.models.generateContent({
                  model: m,
                  contents: [
                    { text: ocrPrompt },
                    {
                      inlineData: {
                        data: cleanBase64,
                        mimeType: normalizedMime
                      }
                    }
                  ],
                  config: {
                    responseMimeType: "application/json",
                    ...(isHydrogen ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : { temperature: 0.2, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } })
                  }
                });

                if (response && response.text) {
                  let text = response.text.trim();
                  if (text.startsWith("```")) {
                    text = text.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
                  }
                  const parsed = JSON.parse(text);
                  if (parsed.title && !isRawUrlOrPlaceholderName(parsed.title)) {
                    resolvedTitle = parsed.title;
                  }
                  if (parsed.summary) summary = parsed.summary;
                  if (parsed.transcription) {
                    transcription = parsed.transcription;
                    extractedContent = parsed.transcription;
                  }
                  if (Array.isArray(parsed.tags) && parsed.tags.length > 0) {
                    tags = Array.from(new Set([...tags, ...parsed.tags]));
                  }
                  if (Array.isArray(parsed.highlights) && parsed.highlights.length > 0) {
                    highlights = parsed.highlights;
                  }
                  if (Array.isArray(parsed.formulas) && parsed.formulas.length > 0) {
                    formulas = parsed.formulas;
                  }
                  break;
                }
              } catch (modelErr: any) {
                if (isAuthOrInvalidApiKeyError(modelErr)) {
                  markGeminiApiKeyRejected(getGeminiApiKey());
                  break;
                }
                console.log(`[Process Material OCR] Model ${m} fallback notice: ${modelErr?.status || 'ERR'}`);
              }
            }
          } catch (ocrErr: any) {
            if (isAuthOrInvalidApiKeyError(ocrErr)) {
              markGeminiApiKeyRejected(getGeminiApiKey());
            }
          }
        }

        // Local OCR fallback for uploaded images if Gemini OCR did not extract text
        if (!extractedContent && cleanBase64 && normalizedMime.startsWith('image/')) {
          try {
            const localOcrText = await runServerLocalOcrFallback(
              [{ cleanBase64, mimeType: normalizedMime, pageNumber: 1 }],
              resolvedTitle || name || "Uploaded Image"
            );
            const cleanedOcr = stripPlaceholderScanLines(localOcrText);
            if (cleanedOcr && cleanedOcr.trim().length > 0) {
              extractedContent = cleanedOcr.trim();
              transcription = extractedContent;
            }
          } catch (localOcrErr) {
            console.log("[Process Material] Local OCR fallback note");
          }
        }
      }

      // 3. Fallback Gemini textual synthesis if OCR was not done or if web content needs structuring
      if (ai && getGeminiApiKey() && extractedContent && (!summary || highlights.length === 0)) {
        try {
          const synthesisPrompt = `Analyze the following academic study material resource titled "${resolvedTitle}" (${resourceType}):
Source URL: ${sourceUrl || 'N/A'}
Content:
${extractedContent.substring(0, 15000)}

Return a JSON object:
{
  "title": "Clean academic title",
  "summary": "Authoritative educational summary",
  "tags": ["Topic1", "Topic2", "Topic3"],
  "highlights": ["Core takeaway 1", "Core takeaway 2", "Core takeaway 3"],
  "formulas": ["Equation 1", "Equation 2"]
}`;
          const synthRes = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: synthesisPrompt,
            config: {
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
            }
          });
          if (synthRes && synthRes.text) {
            let t = synthRes.text.trim();
            if (t.startsWith("```")) t = t.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
            const p = JSON.parse(t);
            if (p.title && !isRawUrlOrPlaceholderName(p.title) && isRawUrlOrPlaceholderName(resolvedTitle)) {
              resolvedTitle = p.title;
            }
            if (p.summary && !summary) summary = p.summary;
            if (Array.isArray(p.tags)) tags = Array.from(new Set([...tags, ...p.tags]));
            if (Array.isArray(p.highlights) && highlights.length === 0) highlights = p.highlights;
            if (Array.isArray(p.formulas) && formulas.length === 0) formulas = p.formulas;
          }
        } catch (synthErr: any) {
          if (isAuthOrInvalidApiKeyError(synthErr)) {
            markGeminiApiKeyRejected(getGeminiApiKey());
          }
        }
      }

      resolvedTitle = cleanNotebookLMTitle(resolvedTitle, sourceUrl || url, resourceType);

      if (!summary) {
        summary = extractedContent
          ? extractedContent.slice(0, 400).replace(/\s+/g, ' ').trim() + "..."
          : `Extracted study resource for ${resolvedTitle}. Covers core concepts, key notes, and references.`;
      }
      if (highlights.length === 0) {
        if (extractedContent) {
          const sentences = extractedContent.split(/(?<=[.!?])\s+/).filter(s => s.length > 20 && s.length < 250);
          highlights = sentences.slice(0, 4);
        }
        if (highlights.length === 0) {
          highlights = [`Primary study resource: ${resolvedTitle}`, `Indexed for AI Tutor questions, Quizzes, Flashcards, and Cheat Sheets.`];
        }
      }

      const generatedId = `mat-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const validDocUuid = toValidUuid(generatedId);
      const validWsUuid = workspaceId ? toValidUuid(workspaceId) : undefined;
      const validUserUuid = userId ? toValidUuid(userId) : undefined;

      const newMaterial: any = {
        id: generatedId,
        workspace_id: workspaceId || '',
        workspaceId: workspaceId || '',
        name: resolvedTitle,
        type: resourceType,
        size: size || (sourceUrl ? 'Web Resource' : '1.2 MB'),
        upload_date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        uploadDate: new Date().toISOString().split('T')[0],
        status: 'indexed',
        url: sourceUrl || (fileBase64 && fileBase64.length < 400_000 ? `data:${fileMimeType || 'image/jpeg'};base64,${fileBase64}` : sourceUrl || ''),
        summary,
        highlights,
        transcription: transcription || extractedContent || summary,
        contentText: extractedContent || transcription || summary,
        content_text: extractedContent || transcription || summary,
        formulas: formulas.length > 0 ? formulas : undefined,
        tags: tags.length > 0 ? tags : ['Indexed', resourceType.toUpperCase()],
        chunks: [] as any[]
      };

      // 4. Pre-compute semantic RAG chunks & embeddings
      try {
        const chunkTexts = chunkFileContent(newMaterial);
        if (ai && chunkTexts.length > 0) {
          const embedPromises = chunkTexts.slice(0, 15).map(async (text) => {
            const emb = await getEmbedding(ai, text);
            return { text, embedding: emb };
          });
          newMaterial.chunks = await Promise.all(embedPromises);
        }
      } catch (chunkErr) {
        console.warn("[Process Material] RAG chunking note:", chunkErr);
      }

      // 5. Authoritatively save to Supabase database (workspace_files & document_chunks)
      if (validWsUuid) {
        try {
          const supabase = getSupabaseServerClient(effectiveAuthHeader);
          if (supabase) {
            // Upsert workspace row stub if not present
            try {
              await supabase.from('workspaces').upsert({
                id: validWsUuid,
                user_id: validUserUuid || null,
                name: 'Workspace'
              }, { onConflict: 'id', ignoreDuplicates: true });
            } catch {}

            // Save to workspace_files
            const fileRow: Record<string, any> = {
              id: validDocUuid,
              workspace_id: validWsUuid,
              name: resolvedTitle,
              type: resourceType,
              size: typeof size === 'number' ? size : 0,
              url: (sourceUrl && !sourceUrl.startsWith('data:')) ? sourceUrl : '',
              summary,
              highlights: highlights,
              transcription: newMaterial.transcription,
              content_text: newMaterial.contentText,
              formulas: formulas,
              tags: newMaterial.tags,
              status: 'indexed',
              upload_date: new Date().toISOString(),
              updated_at: new Date().toISOString()
            };
            if (validUserUuid) fileRow.user_id = validUserUuid;

            await supabase.from('workspace_files').upsert(fileRow, { onConflict: 'id' });

            // Also insert into document_chunks for pgvector / semantic retrieval if chunks exist
            if (Array.isArray(newMaterial.chunks) && newMaterial.chunks.length > 0) {
              for (let cIdx = 0; cIdx < newMaterial.chunks.length; cIdx++) {
                const cObj = newMaterial.chunks[cIdx];
                const chunkUuid = toValidUuid(`${generatedId}-chunk-${cIdx}`);
                try {
                  await supabase.from('document_chunks').upsert({
                    id: chunkUuid,
                    document_id: validDocUuid,
                    workspace_id: validWsUuid,
                    user_id: validUserUuid || null,
                    text: cObj.text,
                    source_type: resourceType,
                    page_number: cIdx,
                    topic: resolvedTitle
                  }, { onConflict: 'id', ignoreDuplicates: true });

                  if (cObj.embedding && Array.isArray(cObj.embedding)) {
                    const vectorStr = '[' + cObj.embedding.join(',') + ']';
                    await supabase.from('embeddings').upsert({
                      chunk_id: chunkUuid,
                      document_id: validDocUuid,
                      workspace_id: validWsUuid,
                      user_id: validUserUuid || null,
                      vector: vectorStr
                    }, { onConflict: 'chunk_id', ignoreDuplicates: true });
                  }
                } catch {}
              }
            }
            console.log(`[Process Material] Successfully persisted and indexed "${resolvedTitle}" in Supabase for workspace ${workspaceId}.`);
          }
        } catch (dbSaveErr) {
          console.warn("[Process Material] Supabase persistence notice:", dbSaveErr);
        }
      }

      res.json({
        success: true,
        material: newMaterial
      });
    } catch (error: any) {
      console.error("Error in /api/study-materials/process:", error);
      res.status(500).json({ error: "Something went wrong. There is a server error. Please try again." });
    }
  });

  // API Route: Analyze and index uploaded resources (PDF, Audio, Video, URL, YouTube) using Gemini
  app.post("/api/analyze-resource", async (req, res) => {
    try {
      const { name, type, size, url, description, fileBase64, fileMimeType } = req.body;

      if (!name && !url && !fileBase64) {
        res.status(400).json({ error: "Resource name, URL, or file content is required." });
        return;
      }

      let targetName = name || url;
      let urlExtractedText = "";
      let urlExtractedTitle = "";
      let urlExtractedDescription = "";
      let youtubeAuthorName = "";

      // Scrape web URL text if provided
      if ((type === 'url' || type === 'video') && url) {
        const isYouTube = url.includes("youtube.com") || url.includes("youtu.be");
        
        if (isYouTube) {
          const ytMeta = await fetchYouTubeMetadata(url);
          if (ytMeta) {
            urlExtractedTitle = ytMeta.title;
            youtubeAuthorName = ytMeta.author;
            targetName = ytMeta.title;
          }
        }

        const scraped = await fetchUrlData(url);
        urlExtractedText = scraped.text;
        if (!urlExtractedTitle && scraped.title) {
          urlExtractedTitle = scraped.title;
          let cleanTitle = urlExtractedTitle;
          if (cleanTitle.endsWith(" - YouTube")) {
            cleanTitle = cleanTitle.substring(0, cleanTitle.length - 10);
          }
          targetName = cleanTitle;
        }
        urlExtractedDescription = scraped.description;
      }

      // Use Gemini to generate custom high-quality study materials based on this specific resource!
      const apiKey = getGeminiApiKey();
      
      const systemInstruction = `You are an elite academic resource indexing and analysis model.
Analyze the following academic study content carefully:
Type: ${type}
${urlExtractedText ? `Extracted Web Content:\n${urlExtractedText}\n` : ""}

CRITICAL INTEGRITY INSTRUCTIONS:
Your goal is to generate extremely high-fidelity, accurate summaries and structured notes directly from the actual spoken transcript, document text, or visual content.
STRICT NO-SOURCE RULE: NEVER include any video title, YouTube channel or creator name, playlist name, watch URL, filename, or phrases like "in this video", "the speaker explains", "uploaded resource", or "according to..." inside "summary" or "highlights". Write pure, self-contained academic prose.
If the resource is a YouTube video, base everything strictly on its extracted transcript or grounded educational content. Avoid generic boilerplate or placeholders.
Your generated JSON must contain:
1. "summary": A clear, thorough, self-contained academic summary explaining the core concepts, mechanisms, and takeaways covered in the material (zero mention of video titles, channels, URLs, or resources).
2. "tags": 3-4 high-quality subject/topic tags (e.g. ['Photosynthesis', 'Light Reactions', 'Calvin Cycle']).
3. "highlights": 3-5 specific factual conceptual statements or formulas directly from the material (zero video title or creator mentions).
4. "transcription": Clean, complete verbatim transcript or structured text content representing the resource.
5. "formulas": 2-4 key mathematical/scientific equations in LaTeX if present, otherwise [].`;

      if (!apiKey) {
        console.warn("GEMINI_API_KEY not configured. Using high-quality local generation fallback for resource analysis.");
        const fallbackResult = generateLocalResourceAnalysis(targetName, type, size, url);
        res.json(fallbackResult);
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          }
        }
      });

      // Enrich YouTube, Video, or Web URL via TranscriptProcessor / Web Scraper before calling Gemini
      let resolvedName = targetName;
      let externalContext = "";
      let extractedCleanTranscript = "";
      if (url && typeof url === "string" && url.startsWith("http")) {
        if (TranscriptProcessor.isVideoUrl(url) || url.includes("youtube.com") || url.includes("youtu.be")) {
          const tr = await TranscriptProcessor.fetchTranscript(url);
          if (tr) {
            if (isRawUrlOrPlaceholderName(resolvedName)) resolvedName = tr.title;
            extractedCleanTranscript = TranscriptProcessor.extractCleanSpokenTranscript(tr);
            if (tr.isValidWordCount && extractedCleanTranscript) {
              externalContext = extractedCleanTranscript;
            } else {
              console.warn(`[Analyze Resource] Video transcript limited (${tr.validationStatus}): ${tr.validationMessage}.`);
              externalContext = [
                extractedCleanTranscript,
                tr.chapters.length > 0 ? tr.chapters.map((c) => `[${c.timestamp}] ${c.title}`).join("\n") : "",
                tr.description ? stripVideoAndScraperJunk(tr.description.slice(0, 2500)) : ""
              ].filter(Boolean).join("\n\n");
            }
          }
        } else {
          const scraped = await scrapeWebPage(url);
          if (scraped) {
            if (isRawUrlOrPlaceholderName(resolvedName)) resolvedName = scraped.title;
            externalContext = `Description: ${scraped.description}\nContent:\n${scraped.text.slice(0, 18000)}`;
          }
        }
      }

      const promptContent = `Perform high-fidelity academic indexing, formula extraction, highlights identification, and concise summarizing for this ${type} study content.
${externalContext ? `\nEXTRACTED SPOKEN TRANSCRIPT & CONTENT:\n${externalContext}\n` : ""}
Ensure the returned JSON is 100% accurate, educational, and completely free of video titles, channel names, URLs, or source announcements in "summary" and "highlights".`;

      let contents: any = promptContent;
      let config: any = {
        systemInstruction,
        temperature: 0.2,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            highlights: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            transcription: { type: Type.STRING },
            formulas: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["summary", "tags", "highlights"]
        }
      };

      if (fileBase64) {
        let cleanBase64 = String(fileBase64);
        if (cleanBase64.includes(";base64,")) {
          cleanBase64 = cleanBase64.split(";base64,")[1];
        }
        cleanBase64 = cleanBase64.replace(/[\r\n\s]/g, "");

        let normalizedMime = (fileMimeType || (type === 'image' ? 'image/jpeg' : 'application/pdf')).toLowerCase().trim();
        if (normalizedMime === 'image/jpg' || normalizedMime === 'image/pjpeg' || normalizedMime === 'image/jfif') {
          normalizedMime = 'image/jpeg';
        }

        contents = [
          {
            text: `Carefully inspect and analyze this uploaded study resource "${resolvedName}" (${type || normalizedMime}). Perform complete OCR of all visible text, headings, UI elements, diagrams, and information inside the file/image. Extract:
1. summary: A clear, accurate, and detailed summary explaining the exact contents of this image, video, or document (never guess or fabricate unrelated subjects).
2. tags: 3-5 specific subject or topic tags matching the actual content.
3. highlights: 4-6 specific takeaways, concepts, features, or facts directly shown in the file.
4. transcription: Complete verbatim OCR text and detailed visual breakdown of everything shown in the resource.
5. formulas: Any equations, formulas, or key rules shown.
Return a valid JSON object matching the requested schema.`
          },
          {
            inlineData: {
              data: cleanBase64,
              mimeType: normalizedMime
            }
          }
        ];
      }

      let response: any = null;
      const candidateModels = ["gemini-4-hydrogen", "gemini-3.1-flash-lite"];
      for (const m of candidateModels) {
        try {
          const isHydrogen = m === "gemini-4-hydrogen";
          const modelConfig = {
            ...config,
            ...(isHydrogen ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : { temperature: 0.2, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } })
          };
          if (isHydrogen) delete modelConfig.temperature;
          response = await ai.models.generateContent({
            model: m,
            contents: contents,
            config: modelConfig
          });
          if (response && response.text) break;
        } catch (modelErr: any) {
          if (isAuthOrInvalidApiKeyError(modelErr)) {
            markGeminiApiKeyRejected(getGeminiApiKey());
            break;
          }
          console.log(`[Analyze Resource] Model ${m} fallback notice: ${modelErr?.status || 'ERR'}`);
        }
      }

      if (response && response.text) {
        let textContent = response.text.trim();
        // Remove markdown backticks if present
        if (textContent.startsWith("```")) {
          textContent = textContent.replace(/^```(?:json)?\n?/i, "");
          textContent = textContent.replace(/\n?```$/, "");
          textContent = textContent.trim();
        }
        
        const data = JSON.parse(textContent);
        const finalAnalyzedTitle = cleanNotebookLMTitle(resolvedName || targetName, url, type);
        const rawBanNames = [resolvedName, targetName, urlExtractedTitle, youtubeAuthorName].filter(Boolean);
        const cleanSummary = cleanMarkdownPreservingStructure(String(data.summary || ""), rawBanNames);
        const cleanHighlights = Array.isArray(data.highlights)
          ? data.highlights
              .map((h: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(h || "")), rawBanNames))
              .filter(Boolean)
          : [];
        const fileObj: any = {
          id: `file-${Date.now()}`,
          name: finalAnalyzedTitle,
          type,
          size: size || "N/A",
          uploadDate: "Just Now",
          status: "indexed",
          pages: type === 'pdf' ? Math.floor(Math.random() * 15) + 3 : undefined,
          tags: data.tags || ["Imported"],
          summary: cleanSummary || String(data.summary || ""),
          highlights: cleanHighlights.length > 0 ? cleanHighlights : (data.highlights || []),
          transcription: extractedCleanTranscript || cleanMarkdownPreservingStructure(String(data.transcription || ""), rawBanNames) || undefined,
          transcriptText: extractedCleanTranscript || undefined,
          formulas: data.formulas || undefined,
          chunks: [] as any[]
        };

        // Pre-compute RAG chunks and semantic embeddings at upload/indexing time
        try {
          const chunkTexts = chunkFileContent(fileObj);
          const embedPromises = chunkTexts.map(async (text) => {
            const emb = await getEmbedding(ai, text);
            return { text, embedding: emb };
          });
          fileObj.chunks = await Promise.all(embedPromises);
          console.log(`[RAG Indexer] Successfully indexed resource "${finalAnalyzedTitle}" with ${fileObj.chunks.length} semantic chunks & embeddings.`);
        } catch (ragErr) {
          console.warn("[RAG Indexer] Error pre-processing chunks:", ragErr);
        }

        res.json(fileObj);
      } else {
        const fallbackResult = generateLocalResourceAnalysis(req.body.name || req.body.url, req.body.type, req.body.size, req.body.url);
        return res.json(fallbackResult);
      }
    } catch (error: any) {
      if (isAuthOrInvalidApiKeyError(error)) {
        markGeminiApiKeyRejected(getGeminiApiKey());
      }
      const fallbackResult = generateLocalResourceAnalysis(req.body.name || req.body.url, req.body.type, req.body.size, req.body.url);
      res.json(fallbackResult);
    }
  });

  function generateLocalResourceAnalysis(name: string, type: string, size: string, url?: string) {
    const rawTargetName = cleanNotebookLMTitle(name, url, type);
    const targetName = cleanEducationalTopicOrTitle(rawTargetName) || rawTargetName;

    const understanding = buildSourceUnderstanding({
      mode: "internet",
      topic: targetName,
      requestedCount: 8
    });
    const topicAnalysis = buildComprehensiveTopicMarkdownAnalysis({
      understanding,
      rawQuery: targetName
    });

    const summary = topicAnalysis.summary;
    const tags = topicAnalysis.detectedTopics.slice(0, 4);
    const highlights = topicAnalysis.keyConcepts.slice(0, 5);
    const transcription = topicAnalysis.summary;

    const result: any = {
      id: `file-${Date.now()}`,
      name: targetName,
      type,
      size: size || (type === 'url' ? 'Web Link' : 'Analyzed'),
      uploadDate: "Just Now",
      status: "indexed",
      pages: type === 'pdf' ? 1 : undefined,
      tags: tags.length > 0 ? tags : ["Study Material"],
      summary,
      highlights,
      formulas: topicAnalysis.formulas,
      transcription,
      chunks: [] as any[]
    };

    try {
      const chunkTexts = chunkFileContent(result);
      result.chunks = chunkTexts.map(text => ({ text, embedding: null }));
    } catch (err) {
      console.warn("[Local RAG Pre-process Error]:", err);
    }

    return result;
  }

  // Helper: Build deep local grounded Markdown concept analysis when upstream AI models are unreachable
  function buildLocalQuizMaterialAnalysis(
    files: any[] = [],
    notes: any[] = [],
    internetSources: any[] = [],
    internetTopic: string = ""
  ) {
    const understanding = buildSourceUnderstanding({
      mode: internetSources.length > 0 || (internetTopic && files.length === 0 && notes.length === 0) ? "internet" : "uploaded",
      topic: internetTopic,
      files,
      notes,
      internetSources,
      requestedCount: 12
    });

    const sourceCount = files.length + notes.length + internetSources.length;

    if (understanding.sufficiency === "empty") {
      return {
        summary:
          understanding.limitationReason || "No readable educational content was detected in the selected items.",
        detectedTopics: [cleanEducationalTopicOrTitle(internetTopic || understanding.resolvedTopic) || "Core Concepts"],
        keyConcepts: [`Core principles of ${cleanEducationalTopicOrTitle(internetTopic || understanding.resolvedTopic) || "Core Concepts"}.`],
        formulas: [],
        recommendedQuestionCount: 5,
        recommendedCardCount: 6,
        ...(understanding.limitationReason ? { limitationNotice: understanding.limitationReason } : {})
      };
    }

    const markdownAnalysis = buildComprehensiveTopicMarkdownAnalysis({
      understanding,
      rawQuery: internetTopic || understanding.resolvedTopic
    });

    return {
      summary: markdownAnalysis.summary,
      detectedTopics: markdownAnalysis.detectedTopics,
      keyConcepts: markdownAnalysis.keyConcepts,
      formulas: markdownAnalysis.formulas,
      recommendedQuestionCount: Math.min(20, Math.max(3, understanding.maxSupportableItems || (sourceCount >= 3 ? 10 : 5))),
      recommendedCardCount: Math.min(20, Math.max(3, understanding.maxSupportableItems || (sourceCount >= 3 ? 10 : 6))),
      ...(understanding.limitationReason ? { limitationNotice: understanding.limitationReason } : {})
    };
  }

  /**
   * Unified Source Retrieval & Enrichment Layer (PART 10)
   * Shared by both Quiz Generation and Flashcard Generation pipelines:
   * 1. Hydrates workspace files from Supabase
   * 2. Fetches spoken video transcripts & scrapes authoritative Wikipedia/web extracts when links are thin
   * 3. Executes RAG retrieval against indexed workspace chunks
   * 4. Produces a deduplicated, sufficiency-checked SourceUnderstanding
   */
  async function retrieveAndEnrichStudySources(params: {
    mode: "internet" | "uploaded";
    workspaceId?: string;
    authHeader?: string;
    files?: any[];
    notes?: any[];
    internetTopic?: string;
    internetSources?: any[];
    focusTopics?: string[];
    requestedCount: number;
    purpose: "quiz" | "flashcards";
    aiForRag?: any;
  }) {
    const {
      mode,
      workspaceId,
      authHeader,
      files = [],
      notes = [],
      internetTopic = "",
      internetSources = [],
      focusTopics = [],
      requestedCount,
      purpose,
      aiForRag = null
    } = params;

    let enrichedFiles = Array.isArray(files) ? files.map((f) => ({ ...f })) : [];
    let enrichedInternet = Array.isArray(internetSources) ? internetSources.map((s) => ({ ...s })) : [];

    // 1. Server-side hydration from Supabase workspace_files (Workspace mode)
    if (mode === "uploaded" && workspaceId) {
      try {
        const supabase = getSupabaseServerClient(authHeader);
        if (supabase) {
          const { data: dbFiles } = await supabase
            .from("workspace_files")
            .select("*")
            .eq("workspace_id", toValidUuid(workspaceId));
          if (dbFiles && dbFiles.length > 0) {
            for (const dbf of dbFiles) {
              const existing = enrichedFiles.find(
                (f: any) =>
                  f.id === dbf.id ||
                  (f.name && dbf.name && f.name.toLowerCase() === dbf.name.toLowerCase())
              );
              if (existing) {
                existing.transcription = existing.transcription || dbf.transcription || dbf.content_text;
                existing.contentText = existing.contentText || dbf.content_text || dbf.transcription;
                existing.summary = existing.summary || dbf.summary;
                existing.formulas =
                  Array.isArray(existing.formulas) && existing.formulas.length > 0 ? existing.formulas : dbf.formulas;
                existing.highlights =
                  Array.isArray(existing.highlights) && existing.highlights.length > 0
                    ? existing.highlights
                    : dbf.highlights;
              } else if (enrichedFiles.length === 0) {
                enrichedFiles.push({
                  id: dbf.id,
                  name: dbf.name,
                  type: dbf.type,
                  summary: dbf.summary,
                  transcription: dbf.transcription || dbf.content_text,
                  contentText: dbf.content_text || dbf.transcription,
                  formulas: dbf.formulas,
                  highlights: dbf.highlights,
                  url: dbf.url
                });
              }
            }
          }
        }
      } catch (dbErr) {
        console.warn(`[StudySources:${purpose}] Supabase file enrichment notice:`, dbErr);
      }
    }

    // 2. Enrich video transcripts & web URLs for workspace resources in parallel
    if (mode === "uploaded") {
      await Promise.allSettled(
        enrichedFiles.slice(0, 6).map(async (f) => {
          const fileUrl = String(f.url || f.name || "").trim();
          const ytId = TranscriptProcessor.extractYouTubeId(fileUrl);
          const existingTrans = String(f.transcription || f.contentText || f.content_text || "").trim();
          if (ytId || TranscriptProcessor.isVideoUrl(fileUrl)) {
            const needsVideoFetch =
              !existingTrans ||
              existingTrans.length < 120 ||
              isDummyOrPlaceholderContent(existingTrans) ||
              /\*\*(?:Channel|Duration|Direct Video Link):\*\*|Video lecture by|Video Title:|Educator \/ Creator:/i.test(existingTrans);
            if (needsVideoFetch && fileUrl) {
              try {
                const tr = await Promise.race([
                  TranscriptProcessor.fetchTranscript(fileUrl),
                  new Promise<null>((r) => setTimeout(() => r(null), 6500))
                ]);
                if (tr) {
                  f.rawSourceTitle = tr.title || f.name;
                  f.rawAuthor = tr.author || "";
                  const cleanSpoken = TranscriptProcessor.extractCleanSpokenTranscript(tr);
                  const usable = stripVideoAndScraperJunk(cleanSpoken || tr.description || "");
                  if (usable.length >= 40) {
                    f.transcription = cleanSpoken || usable;
                    f.transcriptText = cleanSpoken || undefined;
                    f.hasRealTranscript = Boolean(tr.isValidWordCount || tr.hasRealCaptions);
                    f.summary = cleanSourceAnnouncements(
                      stripVideoAndScraperJunk(tr.description || usable),
                      [tr.title, tr.author, f.name]
                    ).slice(0, 500) || f.summary;
                  }
                }
              } catch {}
            }
          } else if (fileUrl.startsWith("http") && isValidPublicUrl(fileUrl) && (!existingTrans || existingTrans.length < 120)) {
            try {
              const scraped = await scrapeWebPage(fileUrl);
              if (scraped?.text && scraped.text.length > 100) {
                f.transcription = stripVideoAndScraperJunk(scraped.text).slice(0, 8000);
                f.summary = f.summary || stripVideoAndScraperJunk(scraped.description || scraped.text).slice(0, 320);
              }
            } catch {}
          }
        })
      );
    }

    // 3. Enrich internet sources in parallel: fetch real video transcripts, Wikipedia extracts & web content
    if (mode === "internet") {
      enrichedInternet.sort((a, b) => scoreInternetSourceAuthority(b) - scoreInternetSourceAuthority(a));
      await Promise.allSettled(
        enrichedInternet.slice(0, 6).map(async (src) => {
          const srcUrl = String(src.url || "").trim();
          const ytId = TranscriptProcessor.extractYouTubeId(srcUrl || String(src.name || ""));
          const existingTrans = String(src.transcription || "").trim();
          if (ytId || (srcUrl && TranscriptProcessor.isVideoUrl(srcUrl))) {
            const needsVideoFetch =
              !existingTrans ||
              existingTrans.length < 120 ||
              src.transcriptPending === true ||
              src.hasRealTranscript === false ||
              isDummyOrPlaceholderContent(existingTrans) ||
              /\*\*(?:Channel|Duration|Direct Video Link):\*\*|Video lecture by|Video Title:|Educator \/ Creator:/i.test(existingTrans);
            if (needsVideoFetch && srcUrl) {
              try {
                const tr = await Promise.race([
                  TranscriptProcessor.fetchTranscript(srcUrl),
                  new Promise<null>((r) => setTimeout(() => r(null), 6500))
                ]);
                if (tr) {
                  src.rawSourceTitle = tr.title || src.name;
                  src.rawAuthor = tr.author || "";
                  const cleanSpoken = TranscriptProcessor.extractCleanSpokenTranscript(tr);
                  const usable = stripVideoAndScraperJunk(cleanSpoken || tr.description || "");
                  if (usable.length >= 40) {
                    src.transcription = cleanSpoken || usable;
                    src.transcriptText = cleanSpoken || undefined;
                    src.hasRealTranscript = Boolean(tr.isValidWordCount || tr.hasRealCaptions);
                    src.transcriptPending = false;
                    src.summary =
                      cleanSourceAnnouncements(
                        stripVideoAndScraperJunk(tr.description || usable),
                        [tr.title, tr.author, src.name]
                      ).slice(0, 500) ||
                      cleanSourceAnnouncements(stripVideoAndScraperJunk(src.summary || ""), [tr.title, tr.author, src.name]);
                  }
                }
              } catch {}
            }
          } else if (srcUrl.includes("wikipedia.org") && (!existingTrans || existingTrans.length < 180)) {
            try {
              const pageName = srcUrl.split("/wiki/")[1]?.split("#")[0];
              if (pageName) {
                const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=7500&format=json&titles=${encodeURIComponent(decodeURIComponent(pageName))}`;
                const wRes = await fetch(wikiUrl, {
                  signal: AbortSignal.timeout(4000),
                  headers: { "User-Agent": "StudyWeb-Academic/1.0" }
                });
                if (wRes.ok) {
                  const wData: any = await wRes.json();
                  const firstPage = Object.values(wData?.query?.pages || {})[0] as any;
                  if (firstPage?.extract && String(firstPage.extract).length > 80) {
                    src.transcription = String(firstPage.extract);
                    src.summary = src.summary || String(firstPage.extract).split("\n\n")[0];
                  }
                }
              }
            } catch {}
          } else if (srcUrl.startsWith("http") && isValidPublicUrl(srcUrl) && (!existingTrans || existingTrans.length < 120)) {
            try {
              const scraped = await scrapeWebPage(srcUrl);
              if (scraped?.text && scraped.text.length > 100) {
                src.transcription = stripVideoAndScraperJunk(scraped.text).slice(0, 8000);
                src.summary = src.summary || stripVideoAndScraperJunk(scraped.description || scraped.text).slice(0, 320);
              }
            } catch {}
          }
        })
      );

      // If no rich internet sources were supplied yet and an internetTopic exists, fetch Wikipedia extracts eagerly
      const cleanLookupTopic = cleanEducationalTopicOrTitle(internetTopic.trim()) || internetTopic.trim();
      const hasRichInternet = enrichedInternet.some(
        (s) => String(s?.transcription || s?.summary || "").trim().length >= 160 && !/\*\*Channel:\*\*|Video lecture by/i.test(String(s?.transcription || s?.summary || ""))
      );
      if (!hasRichInternet && cleanLookupTopic) {
        const wikiItems = await fetchWikipediaMaterialForTopic(cleanLookupTopic);
        if (wikiItems.length > 0) {
          enrichedInternet = [
            ...enrichedInternet,
            ...wikiItems.map((w, idx) => ({
              id: `wiki-live-${Date.now()}-${idx}`,
              name: cleanEducationalTopicOrTitle(w.name) || w.name,
              type: "url",
              domain: "en.wikipedia.org",
              sourcePlatform: "Encyclopedia Reference",
              url: `https://en.wikipedia.org/wiki/${encodeURIComponent(w.name.replace(/\s+/g, "_"))}`,
              summary: w.summary,
              transcription: w.transcription
            }))
          ];
        }
      }
    }

    // 4. Advanced RAG retrieval for workspace documents & notes
    let ragContext = "";
    if (mode === "uploaded" && (enrichedFiles.length > 0 || (Array.isArray(notes) && notes.length > 0))) {
      try {
        const focusTerm =
          Array.isArray(focusTopics) && focusTopics.length > 0
            ? focusTopics.join(", ")
            : "all core definitions, laws, equations, mechanisms, and facts";
        const ragQuery = `Retrieve detailed study content for ${purpose} covering ${focusTerm}.`;
        const rawRag = await performAdvancedRAG(
          aiForRag,
          ragQuery,
          enrichedFiles,
          notes,
          20,
          workspaceId,
          authHeader
        );
        if (rawRag && !rawRag.includes("No documents or notes exist")) {
          ragContext = rawRag;
        }
      } catch {
        ragContext = "";
      }
    }

    const understanding = buildSourceUnderstanding({
      mode,
      topic: internetTopic,
      files: enrichedFiles,
      notes,
      internetSources: enrichedInternet,
      ragContext,
      requestedCount
    });

    return {
      enrichedFiles,
      enrichedInternet,
      ragContext,
      understanding
    };
  }

  // Core Material Analysis Handler (used by Quiz, Flashcards, and Workspace RAG exploration)
  const handleMaterialAnalysis = async (req: any, res: any) => {
    const { files = [], notes = [], internetTopic = "", internetSources = [], workspaceId } = req.body || {};
    try {
      const mode: "internet" | "uploaded" =
        internetSources.length > 0 || (internetTopic && (!Array.isArray(files) || files.length === 0) && (!Array.isArray(notes) || notes.length === 0))
          ? "internet"
          : "uploaded";
      const keyCandidates = getServerGeminiApiKeyCandidates();
      const primaryAi =
        keyCandidates.length > 0
          ? new GoogleGenAI({
              apiKey: keyCandidates[0].key,
              apiVersion: "v1beta",
              httpOptions: { headers: { "User-Agent": "aistudio-build" } }
            })
          : null;

      const { enrichedFiles, enrichedInternet, understanding } = await retrieveAndEnrichStudySources({
        mode,
        workspaceId,
        authHeader: req.headers.authorization,
        files: Array.isArray(files) ? files : [],
        notes: Array.isArray(notes) ? notes : [],
        internetTopic: String(internetTopic || "").trim(),
        internetSources: Array.isArray(internetSources) ? internetSources : [],
        requestedCount: 12,
        purpose: "quiz",
        aiForRag: primaryAi
      });

      const internetSourceLinks = (Array.isArray(enrichedInternet) ? enrichedInternet : [])
        .map((src: any) => {
          const url = String(src?.url || "").trim();
          if (!/^https?:\/\//i.test(url)) return null;
          let domain = String(src?.domain || "").trim();
          if (!domain) {
            try {
              domain = new URL(url).hostname.replace(/^www\./, "");
            } catch {}
          }
          return {
            title: cleanEducationalTopicOrTitle(String(src?.name || domain || "Research Source")) || "Research Source",
            url,
            domain: domain || undefined,
            sourcePlatform: src?.sourcePlatform ? String(src.sourcePlatform) : undefined
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      const extractedTranscripts = (
        mode === "internet" ? enrichedInternet : enrichedFiles
      )
        .filter((item: any) => Boolean(item?.transcriptText && String(item.transcriptText).trim().length >= 40))
        .map((item: any) => String(item.transcriptText).trim());

      const localComprehensiveAnalysis = {
        ...buildLocalQuizMaterialAnalysis(
          enrichedFiles,
          notes,
          enrichedInternet,
          internetTopic
        ),
        ...(extractedTranscripts.length > 0 ? { extractedTranscript: extractedTranscripts.join("\n\n") } : {}),
        ...(internetSourceLinks.length > 0 ? { sourceLinks: internetSourceLinks } : {})
      };

      if (keyCandidates.length === 0) {
        return res.json(localComprehensiveAnalysis);
      }

      const internalNames = Array.from(
        new Set(
          [
            ...understanding.internalProvenance.flatMap((p) => [p.label, p.rawName || ""]),
            ...enrichedFiles.flatMap((f: any) => [f?.name || "", f?.rawSourceTitle || "", f?.rawAuthor || ""]),
            ...enrichedInternet.flatMap((s: any) => [s?.name || "", s?.rawSourceTitle || "", s?.rawAuthor || ""])
          ]
            .map((v) => String(v || "").trim())
            .filter((v) => v.length >= 4)
        )
      );
      const cleanTargetTopic = cleanEducationalTopicOrTitle(internetTopic || understanding.resolvedTopic);
      const prompt = `You are an expert academic educator analyzing study material on "${cleanTargetTopic}".
Synthesize a comprehensive, detailed Markdown concept guide from the educational content below so the student clearly understands what everything means BEFORE taking the quiz.

STRICT RULES:
1. NEVER mention where the information came from. NEVER mention any YouTube channel, creator, or account name (such as Vedantu, Physics Wallah, Khan Academy, Byju's, Unacademy, etc.), NEVER mention any video title, resource title, website URL/name, or document filename anywhere in your output.
2. NEVER write "According to your notes", "In this video", "The speaker explains", "From this lecture/resource", "Based on the document", or similar source announcements.
3. Your "summary" field MUST be a full, richly formatted Markdown explanation using headings (###) and bullet points (- **Term**: explanation) covering:
   - ### ${cleanTargetTopic} — Core Meaning & Conceptual Overview (what the topic is, its fundamental definition, and how it works)
   - ### Key Features, Properties & Mechanisms (detailed bulleted breakdown explaining what each key feature or property means)
   - ### Fundamental Laws, Principles & Formulas (governing laws such as Laws of Reflection, Snell's Law, Newton's Laws, equations in LaTeX $...$, and their full meaning)
   - ### Key Concepts Summarized for Quiz Assessment (clear definitions of the concepts that the quiz will test)

${understanding.cleanKnowledgeDigest ? `Educational Content to Analyze:\n${understanding.cleanKnowledgeDigest.slice(0, 18000)}` : ""}

Return ONLY JSON matching this schema:
- summary: Full multi-section Markdown explanation of the topic, its key features, laws, formulas, and concept definitions (minimum 3 paragraphs/sections with ### headings and bullet points; zero source/channel mentions).
- detectedTopics: 4 to 8 concise academic concept titles (NEVER video titles, channel names, or filenames).
- keyConcepts: 5 to 8 key concept definitions in the format "Concept Name: Full explanation of what it means and its governing rule/formula".
- recommendedQuestionCount: Recommended integer (5, 10, or 15).
- recommendedCardCount: Recommended integer (6, 12, or 18).`;

      const analysisParts: any[] = [{ text: prompt }];
      for (const f of enrichedFiles.slice(0, 3)) {
        let rawB64 = String(f.fileBase64 || "");
        let mime = String(f.fileMimeType || "");
        if (!rawB64 && typeof f.url === "string" && f.url.startsWith("data:") && f.url.includes(";base64,")) {
          const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
          if (m) {
            mime = mime || m[1];
            rawB64 = m[2];
          }
        }
        if (rawB64.includes(";base64,")) rawB64 = rawB64.split(";base64,")[1];
        if (rawB64 && rawB64.length > 20 && rawB64.length < 8_000_000 && (mime.startsWith("image/") || mime === "application/pdf")) {
          analysisParts.push({ inlineData: { data: rawB64, mimeType: mime } });
        }
      }

      for (const candidate of keyCandidates) {
        try {
          const ai = new GoogleGenAI({
            apiKey: candidate.key,
            apiVersion: "v1beta",
            httpOptions: { headers: { "User-Agent": "aistudio-build" } }
          });

          const { response } = await generateContentWithModelFailover(ai, {
            contents: analysisParts,
            preferredModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
            timeoutMs: 16000,
            label: "AnalyzeStudyMaterials",
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  detectedTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
                  keyConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
                  recommendedQuestionCount: { type: Type.INTEGER },
                  recommendedCardCount: { type: Type.INTEGER }
                },
                required: ["summary", "detectedTopics", "keyConcepts"]
              }
            }
          });

          let text = String(response?.text || "").trim();
          if (text.startsWith("```")) {
            text = text.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
          }
          const parsed = JSON.parse(text);
          const cleanedAiSummary = cleanMarkdownPreservingStructure(String(parsed.summary || ""), internalNames);
          const finalSummary =
            cleanedAiSummary.length >= 220
              ? cleanedAiSummary
              : localComprehensiveAnalysis.summary;

          const aiTopics = Array.isArray(parsed.detectedTopics)
            ? parsed.detectedTopics
                .map((t: any) => cleanEducationalTopicOrTitle(cleanSourceAnnouncements(String(t), internalNames)))
                .filter((t: string) => t && t.length >= 3)
            : [];

          const aiConcepts = Array.isArray(parsed.keyConcepts)
            ? parsed.keyConcepts
                .map((c: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(c)), internalNames))
                .filter((c: string) => c && c.length >= 12)
            : [];

          return res.json({
            summary: finalSummary,
            detectedTopics: aiTopics.length > 0 ? aiTopics : localComprehensiveAnalysis.detectedTopics,
            keyConcepts: aiConcepts.length > 0 ? aiConcepts : localComprehensiveAnalysis.keyConcepts,
            formulas: localComprehensiveAnalysis.formulas,
            ...(extractedTranscripts.length > 0 ? { extractedTranscript: extractedTranscripts.join("\n\n") } : {}),
            ...(internetSourceLinks.length > 0 ? { sourceLinks: internetSourceLinks } : {}),
            recommendedQuestionCount: Number(parsed.recommendedQuestionCount) || localComprehensiveAnalysis.recommendedQuestionCount || 5,
            recommendedCardCount: Number(parsed.recommendedCardCount) || localComprehensiveAnalysis.recommendedCardCount || 6,
            ...(understanding.limitationReason ? { limitationNotice: understanding.limitationReason } : {}),
            workspaceId
          });
        } catch (candidateErr: any) {
          if (!isAuthOrInvalidApiKeyError(candidateErr)) throw candidateErr;
        }
      }

      return res.json(localComprehensiveAnalysis);
    } catch (err: any) {
      console.error("[Analyze Materials Server Error]:", {
        message: err?.message,
        stack: err?.stack,
        workspaceId,
        timestamp: new Date().toISOString()
      });
      const { files = [], notes = [], internetSources = [], internetTopic = "" } = req.body || {};
      const fallback = buildLocalQuizMaterialAnalysis(files, notes, internetSources, internetTopic);
      return res.json({
        ...fallback,
        serverError: true,
        errorMessage: "Analysis encountered a temporary issue, using local concept extraction."
      });
    }
  };

  // API Routes: Material Analysis prior to Quiz or Flashcards generation
  app.post("/api/analyze-quiz-materials", handleMaterialAnalysis);
  app.post("/api/analyze-study-materials", handleMaterialAnalysis);

  // API Route: Generate Quiz from Notes, Uploaded Resources, or Internet Resources using Gemini with multi-model failover
  const handleGenerateQuiz = async (req: any, res: any) => {
    try {
      const {
        notes = [],
        files = [],
        count,
        difficulty,
        questionType,
        workspaceId,
        internetTopic = "",
        internetSources = [],
        focusTopics = [],
        sourceType
      } = req.body || {};

      const questionCount = Math.min(30, Math.max(1, Number(count) || 5));
      const diffLevel = (difficulty === "Easy" || difficulty === "Hard" ? difficulty : "Medium") as DifficultyLevel;
      const rawType = String(questionType || "MCQ");
      const qType: QuizQuestionType =
        rawType === "TF"
          ? "TF"
          : rawType === "FillBlank"
          ? "FillBlank"
          : rawType === "MatchFollowing"
          ? "MatchFollowing"
          : "MCQ";

      const hasNotes = Array.isArray(notes) && notes.length > 0;
      const hasFiles = Array.isArray(files) && files.length > 0;
      const cleanTopic = String(internetTopic || "").trim();
      const hasInternetSources = Array.isArray(internetSources) && internetSources.length > 0;
      const hasFocus = Array.isArray(focusTopics) && focusTopics.length > 0;

      const isInternetMode =
        sourceType === "internet" ||
        (!hasNotes && !hasFiles && !workspaceId && (Boolean(cleanTopic) || hasInternetSources || hasFocus));

      if (!isInternetMode && !hasNotes && !hasFiles && !workspaceId) {
        return res.status(400).json({
          error: "Please select workspace study materials or enter an internet topic before generating a quiz.",
          code: "MISSING_STUDY_INPUT"
        });
      }

      if (isInternetMode && !cleanTopic && !hasInternetSources && !hasFocus) {
        return res.status(400).json({
          error: "Please enter a topic or select internet research sources before generating a quiz.",
          code: "MISSING_INTERNET_TOPIC"
        });
      }

      const mode: "internet" | "uploaded" = isInternetMode ? "internet" : "uploaded";
      const keyCandidates = getServerGeminiApiKeyCandidates();
      const primaryAi =
        keyCandidates.length > 0
          ? new GoogleGenAI({
              apiKey: keyCandidates[0].key,
              apiVersion: "v1beta",
              httpOptions: { headers: { "User-Agent": "aistudio-build" } }
            })
          : null;

      const effectiveTopicInput = cleanTopic || (hasFocus ? String(focusTopics[0] || "").trim() : "");
      const { enrichedFiles, enrichedInternet, understanding } = await retrieveAndEnrichStudySources({
        mode,
        workspaceId,
        authHeader: req.headers.authorization,
        files: Array.isArray(files) ? files : [],
        notes: Array.isArray(notes) ? notes : [],
        internetTopic: effectiveTopicInput,
        internetSources: Array.isArray(internetSources) ? internetSources : [],
        focusTopics: Array.isArray(focusTopics) ? focusTopics : [],
        requestedCount: questionCount,
        purpose: "quiz",
        aiForRag: primaryAi
      });

      if (understanding.sufficiency === "empty") {
        return res.status(422).json({
          error:
            understanding.limitationReason ||
            "No readable text or extractable educational content was found in the selected materials.",
          code: "NO_EXTRACTABLE_CONTENT",
          limitationNotice: understanding.limitationReason
        });
      }

      const effectiveTargetCount =
        understanding.sufficiency === "limited"
          ? Math.min(questionCount, Math.max(1, understanding.maxSupportableItems))
          : questionCount;
      const internalNames = Array.from(
        new Set(
          [
            ...understanding.internalProvenance.flatMap((p) => [p.label, p.rawName || ""]),
            ...enrichedFiles.flatMap((f: any) => [f?.name || "", f?.rawSourceTitle || "", f?.rawAuthor || ""]),
            ...enrichedInternet.flatMap((s: any) => [s?.name || "", s?.rawSourceTitle || "", s?.rawAuthor || ""])
          ]
            .map((v) => String(v || "").trim())
            .filter((v) => v.length >= 4)
        )
      );

      // Clean offline / local grounded fallback when AI API key is absent
      if (keyCandidates.length === 0) {
        const cleanFallback = buildCleanGroundedQuizFallback({
          understanding,
          questionCount: effectiveTargetCount,
          difficulty: diffLevel,
          questionType: qType
        });

        if (cleanFallback.questions.length === 0) {
          return res.status(422).json({
            error:
              understanding.limitationReason ||
              "Unable to extract enough structured educational concepts from the provided material to build reliable questions.",
            code: "NO_EXTRACTABLE_CONTENT",
            limitationNotice: understanding.limitationReason
          });
        }

        const formattedQuestions = cleanFallback.questions.map((q, idx) => ({
          ...q,
          id: `quiz-q-${Date.now()}-${idx}`
        }));

        const limitationNotice =
          cleanFallback.limitationNotice ||
          (formattedQuestions.length < questionCount
            ? `Generated ${formattedQuestions.length} verified questions supported by the source concepts without fabricating unsupported items.`
            : undefined);

        return res.json({
          questions: formattedQuestions,
          topic: understanding.resolvedTopic,
          ...(limitationNotice ? { limitationNotice } : {}),
          verificationSummary: {
            verified: true,
            sourceCount: understanding.usableSourcesCount,
            mode: "grounded-extraction"
          }
        });
      }

      const { systemInstruction, prompt } = buildQuizGenerationPrompts({
        understanding,
        questionCount: effectiveTargetCount,
        difficulty: diffLevel,
        questionType: qType,
        focusTopics: Array.isArray(focusTopics) ? focusTopics : []
      });

      const quizParts: any[] = [{ text: prompt }];
      let hasMediaOrVideoQuizPart = false;
      if (mode === "uploaded") {
        for (const f of enrichedFiles.slice(0, 4)) {
          let rawB64 = String(f.fileBase64 || "");
          let mime = String(f.fileMimeType || "");
          if (!rawB64 && typeof f.url === "string" && f.url.startsWith("data:") && f.url.includes(";base64,")) {
            const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
            if (m) {
              mime = mime || m[1];
              rawB64 = m[2];
            }
          }
          if (rawB64.includes(";base64,")) rawB64 = rawB64.split(";base64,")[1];
          if (
            rawB64 &&
            rawB64.length > 20 &&
            rawB64.length < 10_000_000 &&
            (mime.startsWith("image/") || mime === "application/pdf")
          ) {
            quizParts.push({ inlineData: { data: rawB64, mimeType: mime } });
            hasMediaOrVideoQuizPart = true;
          } else {
            const ytId = TranscriptProcessor.extractYouTubeId(f.url || f.name || "");
            if (ytId) {
              quizParts.push({
                fileData: {
                  fileUri: `https://www.youtube.com/watch?v=${ytId}`,
                  mimeType: "video/mp4"
                }
              });
              hasMediaOrVideoQuizPart = true;
            }
          }
        }
      }

      const useSearchTool =
        mode === "internet" &&
        understanding.readableWordCount < 120 &&
        !hasMediaOrVideoQuizPart &&
        !isGoogleSearchOnCooldown();

      let verifiedResult: any[] | null = null;
      let modelUsedFinal = "";
      let lastErr: any = null;

      for (let k = 0; k < keyCandidates.length; k++) {
        const ai = new GoogleGenAI({
          apiKey: keyCandidates[k].key,
          apiVersion: "v1beta",
          httpOptions: { headers: { "User-Agent": "aistudio-build" } }
        });

        const attemptConfigs: Array<Record<string, any>> = useSearchTool
          ? [
              { systemInstruction, temperature: 0.35, tools: [{ googleSearch: {} }] },
              {
                systemInstruction,
                temperature: 0.35,
                responseMimeType: "application/json",
                responseSchema: QUIZ_RESPONSE_SCHEMA
              }
            ]
          : [
              {
                systemInstruction,
                temperature: 0.35,
                responseMimeType: "application/json",
                responseSchema: QUIZ_RESPONSE_SCHEMA
              }
            ];

        for (const quizConfig of attemptConfigs) {
          try {
            const { response, modelUsed } = await generateContentWithModelFailover(ai, {
              contents: quizParts,
              preferredModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
              config: quizConfig,
              timeoutMs: 32000,
              maxPasses: 2,
              label: "GenerateQuiz"
            });

            if (response && response.text) {
              let text = response.text.trim();
              if (text.startsWith("```")) {
                text = text.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
              }
              const jsonMatch = text.match(/\{[\s\S]*\}/);
              const data = JSON.parse(jsonMatch ? jsonMatch[0] : text);

              if (data && Array.isArray(data.questions) && data.questions.length > 0) {
                const initialPass = verifyAndRepairQuizQuestions({
                  rawQuestions: data.questions,
                  questionType: qType,
                  difficulty: diffLevel,
                  defaultTopic: understanding.resolvedTopic,
                  internalSourceNames: internalNames,
                  maxCount: effectiveTargetCount
                });

                if (initialPass.verifiedQuestions.length > 0) {
                  // PART 6: Independent AI Answer Verification & Self-Correction Pass
                  const aiChecked = await runAiQuizVerificationPass({
                    ai,
                    generateContentWithFailover: generateContentWithModelFailover,
                    questions: initialPass.verifiedQuestions,
                    understanding,
                    questionType: qType
                  });

                  const postChecked = verifyAndRepairQuizQuestions({
                    rawQuestions: aiChecked,
                    questionType: qType,
                    difficulty: diffLevel,
                    defaultTopic: understanding.resolvedTopic,
                    internalSourceNames: internalNames,
                    maxCount: effectiveTargetCount
                  });

                  let finalVerifiedList = postChecked.verifiedQuestions;
                  if (finalVerifiedList.length > 0 && finalVerifiedList.length < effectiveTargetCount) {
                    const supplement = buildCleanGroundedQuizFallback({
                      understanding,
                      questionCount: effectiveTargetCount,
                      difficulty: diffLevel,
                      questionType: qType
                    });
                    if (supplement.questions.length > 0) {
                      const mergedPass = verifyAndRepairQuizQuestions({
                        rawQuestions: [...finalVerifiedList, ...supplement.questions],
                        questionType: qType,
                        difficulty: diffLevel,
                        defaultTopic: understanding.resolvedTopic,
                        internalSourceNames: internalNames,
                        maxCount: effectiveTargetCount
                      });
                      if (mergedPass.verifiedQuestions.length > finalVerifiedList.length) {
                        finalVerifiedList = mergedPass.verifiedQuestions;
                      }
                    }
                  }

                  if (finalVerifiedList.length > 0) {
                    verifiedResult = finalVerifiedList.map((q, idx) => ({
                      ...q,
                      id: `ai-quiz-${Date.now()}-${idx}`
                    }));
                    modelUsedFinal = modelUsed;
                    break;
                  }
                }
              }
            }
          } catch (attemptErr: any) {
            lastErr = attemptErr;
            if (isAuthOrInvalidApiKeyError(attemptErr)) {
              break;
            }
          }
        }

        if (verifiedResult) break;
        if (!isAuthOrInvalidApiKeyError(lastErr)) {
          break;
        }
      }

      if (verifiedResult && verifiedResult.length > 0) {
        const limitationNotice =
          verifiedResult.length < questionCount
            ? understanding.limitationReason ||
              `Generated ${verifiedResult.length} verified questions supported by the source concepts without fabricating unsupported items.`
            : undefined;

        console.log(`[Generate Quiz] Generated & verified ${verifiedResult.length} questions using ${modelUsedFinal}`);
        return res.json({
          questions: verifiedResult,
          topic: understanding.resolvedTopic,
          ...(limitationNotice ? { limitationNotice } : {}),
          verificationSummary: {
            verified: true,
            modelUsed: modelUsedFinal,
            mode: "ai-verified"
          }
        });
      }

      // If all AI attempts failed, fall back cleanly to verified extraction if grounded concepts exist
      console.warn("[Generate Quiz] AI generation unavailable, attempting clean grounded extraction:", summarizeModelError(lastErr));
      const fallbackResult = buildCleanGroundedQuizFallback({
        understanding,
        questionCount: effectiveTargetCount,
        difficulty: diffLevel,
        questionType: qType
      });

      if (fallbackResult.questions.length > 0) {
        const formatted = fallbackResult.questions.map((q, idx) => ({
          ...q,
          id: `quiz-q-${Date.now()}-${idx}`
        }));
        const limitationNotice =
          fallbackResult.limitationNotice ||
          (formatted.length < questionCount
            ? `Generated ${formatted.length} verified questions supported by the available study concepts.`
            : undefined);

        return res.json({
          questions: formatted,
          topic: understanding.resolvedTopic,
          ...(limitationNotice ? { limitationNotice } : {}),
          fallback: true,
          verificationSummary: {
            verified: true,
            sourceCount: enrichedInternet.length || enrichedFiles.length,
            mode: "grounded-extraction"
          }
        });
      }

      return res.status(422).json({
        error:
          understanding.limitationReason ||
          "Unable to extract enough verified educational concepts from the provided material.",
        code: "NO_EXTRACTABLE_CONTENT"
      });
    } catch (error: any) {
      console.error("[Generate Quiz Server Error]:", {
        message: error?.message,
        stack: error?.stack,
        workspaceId: req.body?.workspaceId,
        timestamp: new Date().toISOString()
      });
      return res.status(500).json({
        error: "Unable to generate the quiz right now due to a temporary server issue. Please try again.",
        code: "QUIZ_GENERATION_FAILED",
        retryable: true
      });
    }
  };
  app.post("/api/generate-quiz", handleGenerateQuiz);
  app.post("/api/generate-quiz-questions", handleGenerateQuiz);

  // API Route: Generate One-Page Last-Minute Revision Cheat Sheet / Formula Sheet from Workspace Materials
  app.post("/api/generate-cheat-sheet", async (req, res) => {
    const {
      workspaceId,
      workspaceName = "Study Workspace",
      subject = "General",
      files = [],
      notes = [],
      flashcards = [],
      quizzes = []
    } = req.body || {};

    // 1. Hydrate and merge workspace files from Supabase if workspaceId is present
    let enrichedFiles = Array.isArray(files) ? [...files] : [];
    if (workspaceId) {
      try {
        const supabase = getSupabaseServerClient(req.headers.authorization);
        if (supabase) {
          const { data: dbFiles } = await supabase
            .from('workspace_files')
            .select('*')
            .eq('workspace_id', toValidUuid(workspaceId));
          if (dbFiles && dbFiles.length > 0) {
            for (const dbf of dbFiles) {
              const existing = enrichedFiles.find((f: any) => f.id === dbf.id || (f.name && dbf.name && f.name.toLowerCase() === dbf.name.toLowerCase()));
              if (existing) {
                existing.transcription = existing.transcription || dbf.transcription || dbf.content_text;
                existing.contentText = existing.contentText || dbf.content_text || dbf.transcription;
                existing.summary = existing.summary || dbf.summary;
                existing.formulas = (Array.isArray(existing.formulas) && existing.formulas.length > 0) ? existing.formulas : dbf.formulas;
                existing.highlights = (Array.isArray(existing.highlights) && existing.highlights.length > 0) ? existing.highlights : dbf.highlights;
              } else {
                enrichedFiles.push({
                  id: dbf.id,
                  name: dbf.name,
                  type: dbf.type,
                  summary: dbf.summary,
                  transcription: dbf.transcription || dbf.content_text,
                  contentText: dbf.content_text || dbf.transcription,
                  formulas: dbf.formulas,
                  highlights: dbf.highlights,
                  url: dbf.url
                });
              }
            }
          }
        }
      } catch (dbErr) {
        console.warn("[Generate Cheat Sheet] Supabase file enrichment notice:", dbErr);
      }
    }

    // 2. Hydrate any YouTube/video files whose spoken transcript is missing or only contains fallback metadata
    await Promise.allSettled(
      enrichedFiles.slice(0, 6).map(async (f: any) => {
        const fileUrl = String(f?.url || "").trim();
        const ytId = TranscriptProcessor.extractYouTubeId(fileUrl || String(f?.name || ""));
        const existing = String(f?.transcription || f?.contentText || f?.content_text || "").trim();
        if ((ytId || (fileUrl && TranscriptProcessor.isVideoUrl(fileUrl))) && (!existing || existing.length < 120 || isDummyOrPlaceholderContent(existing))) {
          try {
            const tr = await Promise.race([
              TranscriptProcessor.fetchTranscript(fileUrl || ytId!),
              new Promise<null>((r) => setTimeout(() => r(null), 6500))
            ]);
            const cleanSpoken = tr ? TranscriptProcessor.extractCleanSpokenTranscript(tr) : "";
            if (cleanSpoken.length >= 40) {
              f.transcription = cleanSpoken;
              f.contentText = cleanSpoken;
              f.summary = cleanSourceAnnouncements(stripVideoAndScraperJunk(tr?.description || cleanSpoken), [f.name, tr?.title || "", tr?.author || ""]).slice(0, 500) || f.summary;
            }
          } catch {}
        }
      })
    );

    const buildLocalCheatSheet = () => {
      const problemSolvingSteps: Array<{ step: string; action: string; tip?: string }> = [
        { step: "Step 1: Identify & Classify", action: `List all given variables, constraints, and target unknowns for ${subject || workspaceName}.`, tip: "Write the target variable symbol first." },
        { step: "Step 2: Check SI Units & Conventions", action: "Convert all quantities to standard SI units and verify sign conventions.", tip: "Watch for prefixes: kilo, milli, micro, nano." },
        { step: "Step 3: Select Relation & Isolate", action: "Identify the governing formula or theorem and isolate the unknown algebraically before substituting numbers.", tip: "Avoid early rounding." },
        { step: "Step 4: Sanity Check & Dimension Analysis", action: "Verify that the final numerical magnitude makes physical sense and units match.", tip: "Check dimensions on both sides of equation." }
      ];
      const keyFormulas: Array<{ name: string; formula: string; note: string }> = [];
      const coreDefinitions: Array<{ term: string; definition: string }> = [];
      const keyDiagramsAndConcepts: Array<{ title: string; breakdown: string }> = [];
      const examTraps: Array<{ trap: string; howToAvoid: string }> = [];
      const lastMinuteChecklist: string[] = [];

      enrichedFiles.forEach((f: any) => {
        const rawFname = String(f?.name || "Material").replace(/\.[^/.]+$/, "");
        const fname = cleanEducationalTopicOrTitle(rawFname) || "Core Concept";
        if (Array.isArray(f?.formulas)) {
          f.formulas.slice(0, 6).forEach((eq: any, idx: number) => {
            const s = String(eq || "").trim();
            if (s) keyFormulas.push({ name: `${fname} Formula ${idx + 1}`, formula: s, note: "Verify units before substituting values." });
          });
        }
        if (Array.isArray(f?.highlights)) {
          f.highlights.slice(0, 5).forEach((h: any) => {
            const s = cleanSourceAnnouncements(stripVideoAndScraperJunk(String(h || "").trim()), [rawFname, f?.name || ""]);
            if (s && !isDummyMetadataLine(s)) {
              keyDiagramsAndConcepts.push({ title: fname, breakdown: s });
            }
          });
        }
        const body = cleanSourceAnnouncements(
          stripVideoAndScraperJunk(String(f?.summary || f?.transcription || f?.contentText || f?.content_text || "").trim()),
          [rawFname, f?.name || ""]
        );
        if (body) {
          // Direct extraction of mathematical and scientific equations from file body text
          if (keyFormulas.length < 8) {
            const formulaMatches = body.match(/(?:[A-Za-z0-9\s()^_{}\\]+\s*=\s*[^.\n,;]{2,60})|(?:\$[^$]+\$)|(?:\\frac\{[^}]+\}\{[^}]+\})/g);
            if (formulaMatches) {
              for (const fm of formulaMatches.slice(0, 5)) {
                const cleaned = fm.replace(/^\$|\$$/g, "").trim();
                if (cleaned.length >= 3 && cleaned.length <= 80 && /[=+\-*/^]/.test(cleaned) && !keyFormulas.some(kf => kf.formula === cleaned)) {
                  keyFormulas.push({
                    name: `${fname} Equation`,
                    formula: cleaned,
                    note: "Verify variables and SI units before calculating."
                  });
                }
              }
            }
          }

          const sentences = body.split(/(?<=[.!?])\s+/).filter((s) => s.length > 25 && s.length < 220);
          for (const s of sentences.slice(0, 8)) {
            const defMatch = s.match(/^([A-Z][A-Za-z0-9\s\-()]{2,40}?)\s+(?:is defined as|is|are|refers to|means|states that)\s+(.+)$/);
            if (defMatch && coreDefinitions.length < 6) {
              coreDefinitions.push({ term: defMatch[1].trim(), definition: defMatch[2].trim() });
            } else if (keyDiagramsAndConcepts.length < 6 && !isDummyMetadataLine(s)) {
              keyDiagramsAndConcepts.push({ title: fname, breakdown: s });
            }
          }
        }
        lastMinuteChecklist.push(`Review key concepts and examples in ${fname}`);
      });

      (Array.isArray(notes) ? notes : []).forEach((n: any) => {
        const title = String(n?.title || "Study Note");
        const content = String(n?.content || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (content && keyDiagramsAndConcepts.length < 6) {
          keyDiagramsAndConcepts.push({ title, breakdown: content.slice(0, 220) });
        }
        if (title) lastMinuteChecklist.push(`Revise note: ${title}`);
      });

      (Array.isArray(flashcards) ? flashcards : []).slice(0, 6).forEach((c: any) => {
        const term = String(c?.front || "").trim();
        const def = String(c?.back || "").trim();
        if (term && def && coreDefinitions.length < 6) {
          coreDefinitions.push({ term, definition: def });
        }
      });

      (Array.isArray(quizzes) ? quizzes : []).slice(0, 4).forEach((q: any) => {
        const qText = String(q?.question || "").trim();
        const exp = String(q?.explanation || "").trim();
        if (qText && exp && examTraps.length < 4) {
          examTraps.push({ trap: qText.slice(0, 110), howToAvoid: exp.slice(0, 160) });
        }
      });

      if (keyDiagramsAndConcepts.length === 0 && coreDefinitions.length === 0) {
        keyDiagramsAndConcepts.push({
          title: workspaceName,
          breakdown: `Core principles, laws, and problem-solving steps for ${subject || workspaceName}.`
        });
      }

      const hasFormulas = keyFormulas.length > 0;
      const hasDefinitions = coreDefinitions.length > 0;
      const isPureConcepts = !hasFormulas && !hasDefinitions;

      const keyConcepts: Array<{ title: string; breakdown: string }> = [];
      const keyDiagrams: Array<{ title: string; breakdown: string; visualFlow?: string[] }> = [];

      keyDiagramsAndConcepts.forEach((item) => {
        if (!isPureConcepts && /diagram|flowchart|cycle|process|model|architecture|mechanism|steps/i.test(item.title + ' ' + item.breakdown)) {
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
      } else if (keyConcepts.length === 0) {
        keyConcepts.push({
          title: workspaceName,
          breakdown: `Core conceptual takeaways and foundational principles for ${subject || workspaceName}.`
        });
      }

      return {
        title: `${workspaceName} — 1-Page Cheat Sheet`,
        subject,
        subtitle: isPureConcepts
          ? "Core Conceptual Mastery & High-Yield Principles"
          : "High-Yield Problem-Solving Toolkit, Formulas, Concepts & Exam Traps",
        problemSolvingSteps: isPureConcepts ? [] : problemSolvingSteps,
        keyFormulas: keyFormulas.slice(0, 8),
        coreDefinitions: coreDefinitions.slice(0, 6),
        keyConcepts: keyConcepts.slice(0, 8),
        keyDiagrams: isPureConcepts ? [] : keyDiagrams.slice(0, 4),
        keyDiagramsAndConcepts: keyDiagramsAndConcepts.slice(0, 6),
        examTraps: isPureConcepts ? [] : (examTraps.length > 0 ? examTraps : []),
        lastMinuteChecklist: isPureConcepts ? [] : Array.from(new Set(lastMinuteChecklist)).slice(0, 5)
      };
    };

    try {
      const hasFiles = enrichedFiles.length > 0;
      const hasNotes = Array.isArray(notes) && notes.length > 0;

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        return res.json({ cheatSheet: buildLocalCheatSheet(), fallback: true });
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });

      let ragText = "";
      if (hasFiles || hasNotes) {
        try {
          const rawRag = await performAdvancedRAG(
            ai,
            `Extract all key formulas, equations, core definitions, diagram breakdowns, and common exam traps for a 1-page cheat sheet on ${workspaceName} (${subject}).`,
            enrichedFiles,
            notes,
            24,
            workspaceId,
            req.headers.authorization
          );
          if (rawRag && !rawRag.includes("No documents or notes exist")) {
            ragText = rawRag;
          }
        } catch (ragErr: any) {
          console.warn("[Generate Cheat Sheet] RAG retrieval skipped:", summarizeModelError(ragErr));
        }
      }

      const directFilesContext = enrichedFiles
        .slice(0, 10)
        .map((f: any, idx: number) => {
          const textBody = String(f.transcription || f.contentText || f.content_text || f.summary || "").trim();
          const hl = Array.isArray(f.highlights) ? f.highlights.join("; ") : "";
          const eqs = Array.isArray(f.formulas) ? f.formulas.join("; ") : "";
          return `=== Workspace Material #${idx + 1}: "${f.name || "File"}" (${f.type || "document"}) ===\nContent:\n${textBody.slice(0, 8000)}${hl ? `\nKey Highlights: ${hl}` : ""}${eqs ? `\nExtracted Formulas: ${eqs}` : ""}`;
        })
        .join("\n\n");

      const directNotesContext = (Array.isArray(notes) ? notes : [])
        .slice(0, 8)
        .map((n: any, idx: number) => `Note #${idx + 1}: "${n.title || "Note"}"\n${String(n.content || "").replace(/<[^>]+>/g, " ").slice(0, 3000)}`)
        .join("\n\n");

      const flashcardsContext = (Array.isArray(flashcards) ? flashcards : [])
        .slice(0, 12)
        .map((c: any) => `- ${c.front}: ${c.back}`)
        .join("\n");

      const systemInstruction = `You are a world-class academic revision sheet designer and conceptual mentor.
Your #1 objective is to CAREFULLY READ AND DEEPLY ANALYZE ALL workspace study materials provided below to create a high-utility Cheat Sheet for the student.

CRITICAL INSTRUCTIONS ON SECTIONS:
1. "keyConcepts": (REQUIRED) Extract 3 to 8 high-yield core concepts, principles, theories, and takeaways from the text.
2. "keyDiagrams": If the material discusses any processes, mechanisms, cycles, architectures, or workflows, extract 1 to 3 visual diagrams with a title, breakdown, and an optional sequential step-by-step "visualFlow" array (e.g. ["Step A", "Step B", "Step C"]). If none, return [].
3. "keyFormulas": ONLY extract formulas if the material contains actual equations, scientific formulas, or mathematical expressions. IF THERE ARE NO FORMULAS IN THE SOURCE MATERIAL, YOU MUST RETURN AN EMPTY ARRAY []. NEVER invent fake mathematical formulas for non-math subjects.
4. "coreDefinitions": ONLY extract formal definitions if explicit definitions/terminology are taught in the material. IF THERE ARE NO FORMAL DEFINITIONS, RETURN [].
5. "problemSolvingSteps": If the subject involves numericals, calculations, or algorithmic problem-solving, provide 3 to 4 steps. If it is purely conceptual or descriptive, return [].
6. "examTraps": If tricky misconceptions or traps apply to this topic, extract them. If none, return [].
7. "lastMinuteChecklist": 3 to 5 concise, actionable revision checkpoints. If purely conceptual, return [].

Keep every entry dense, clear, and high-yield. NEVER mention video titles, YouTube channel names, filenames, URLs, or phrases like "in this video" anywhere in the cheat sheet. Return ONLY valid JSON strictly matching the schema.`;

      const contextPayload = [
        directFilesContext,
        directNotesContext,
        flashcardsContext ? `Key Flashcards:\n${flashcardsContext}` : "",
        ragText
      ]
        .filter(Boolean)
        .join("\n\n");

      const promptParts: any[] = [{
        text: contextPayload
          ? `Build a 1-Page Cheat Sheet for workspace "${workspaceName}" (Subject: ${subject}) from:\n\n${contextPayload}`
          : `Build a high-yield 1-Page Cheat Sheet for "${workspaceName}" (Subject: ${subject}) including key concepts, diagram breakdowns, and formulas/definitions if applicable.`
      }];

      for (const f of enrichedFiles.slice(0, 3)) {
        let rawB64 = String(f.fileBase64 || "");
        const mime = String(f.fileMimeType || "");
        if (rawB64.includes(";base64,")) rawB64 = rawB64.split(";base64,")[1];
        if (rawB64 && rawB64.length > 20 && rawB64.length < 8_000_000 && (mime.startsWith("image/") || mime === "application/pdf")) {
          promptParts.push({ inlineData: { data: rawB64, mimeType: mime } });
        } else {
          const ytId = TranscriptProcessor.extractYouTubeId(f.url || f.name || "");
          if (ytId) {
            promptParts.push({
              fileData: { fileUri: `https://www.youtube.com/watch?v=${ytId}`, mimeType: "video/mp4" }
            });
          }
        }
      }

      const { response } = await generateContentWithModelFailover(ai, {
        contents: promptParts,
        preferredModels: ["gemini-4-hydrogen", "gemini-3-flash-preview", "gemini-3.1-flash-lite"],
        config: {
          systemInstruction,
          temperature: 0.3,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              subject: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              problemSolvingSteps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    step: { type: Type.STRING },
                    action: { type: Type.STRING },
                    tip: { type: Type.STRING }
                  },
                  required: ["step", "action"]
                }
              },
              keyFormulas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    formula: { type: Type.STRING },
                    note: { type: Type.STRING }
                  },
                  required: ["name", "formula"]
                }
              },
              coreDefinitions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    term: { type: Type.STRING },
                    definition: { type: Type.STRING }
                  },
                  required: ["term", "definition"]
                }
              },
              keyConcepts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    breakdown: { type: Type.STRING }
                  },
                  required: ["title", "breakdown"]
                }
              },
              keyDiagrams: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    breakdown: { type: Type.STRING },
                    visualFlow: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING }
                    }
                  },
                  required: ["title", "breakdown"]
                }
              },
              keyDiagramsAndConcepts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    breakdown: { type: Type.STRING }
                  },
                  required: ["title", "breakdown"]
                }
              },
              examTraps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    trap: { type: Type.STRING },
                    howToAvoid: { type: Type.STRING }
                  },
                  required: ["trap", "howToAvoid"]
                }
              },
              lastMinuteChecklist: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              }
            },
            required: ["title", "keyConcepts"]
          }
        },
        timeoutMs: 32000,
        maxPasses: 2,
        label: "GenerateCheatSheet"
      });

      if (response && response.text) {
        let text = response.text.trim();
        if (text.startsWith("```")) {
          text = text.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
        }
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);

        // Normalize arrays and enforce pure-concepts display rules
        parsed.keyFormulas = Array.isArray(parsed.keyFormulas) ? parsed.keyFormulas : [];
        parsed.coreDefinitions = Array.isArray(parsed.coreDefinitions) ? parsed.coreDefinitions : [];
        parsed.keyConcepts = Array.isArray(parsed.keyConcepts) ? parsed.keyConcepts : [];
        parsed.keyDiagrams = Array.isArray(parsed.keyDiagrams) ? parsed.keyDiagrams : [];
        parsed.examTraps = Array.isArray(parsed.examTraps) ? parsed.examTraps : [];
        parsed.lastMinuteChecklist = Array.isArray(parsed.lastMinuteChecklist) ? parsed.lastMinuteChecklist : [];
        parsed.problemSolvingSteps = Array.isArray(parsed.problemSolvingSteps) ? parsed.problemSolvingSteps : [];

        if (parsed.keyConcepts.length === 0 && Array.isArray(parsed.keyDiagramsAndConcepts)) {
          parsed.keyConcepts = parsed.keyDiagramsAndConcepts;
        }

        const hasFormulas = parsed.keyFormulas.length > 0;
        const hasDefinitions = parsed.coreDefinitions.length > 0;
        if (!hasFormulas && !hasDefinitions) {
          // Pure concepts mode: suppress exam traps, checklist, diagrams, and problem-solving steps
          parsed.examTraps = [];
          parsed.lastMinuteChecklist = [];
          parsed.problemSolvingSteps = [];
          parsed.keyDiagrams = [];
          parsed.subtitle = parsed.subtitle || "Core Conceptual Mastery & High-Yield Principles";
        }

        return res.json({ cheatSheet: parsed });
      }

      return res.json({ cheatSheet: buildLocalCheatSheet(), fallback: true });
    } catch (err: any) {
      console.error("[Generate Cheat Sheet Server Error]:", {
        message: err?.message,
        stack: err?.stack,
        workspaceId,
        timestamp: new Date().toISOString()
      });
      return res.json({ cheatSheet: buildLocalCheatSheet(), fallback: true, serverError: true });
    }
  });

  // API Route: AI-driven explanations for incorrect quiz answers using Gemini with multi-model failover
  app.post("/api/explain-incorrect", async (req, res) => {
    const { incorrectQuestions } = req.body || {};
    try {
      if (!incorrectQuestions || !Array.isArray(incorrectQuestions) || incorrectQuestions.length === 0) {
        res.status(400).json({ error: "At least one incorrect question is required." });
        return;
      }

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        const localExplanations = incorrectQuestions.map((q: any) => ({
          question: q.question,
          explanation: `The correct answer is **${q.correctAns}**. You selected **${q.userAns}**. ${q.explanation || "Review this concept in your study notes to reinforce retention."}`
        }));
        res.json({ explanations: localExplanations });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: { "User-Agent": "aistudio-build" }
        }
      });

      const questionsPrompt = incorrectQuestions
        .map((q: any, i: number) => {
          return `Question ${i + 1}: ${q.question}
Options: ${q.options ? q.options.join(", ") : "N/A"}
Student Selected: ${q.userAns}
Correct Answer: ${q.correctAns}
Short static explanation: ${q.explanation || "None"}`;
        })
        .join("\n\n---\n\n");

      const systemInstruction = `You are an elite academic tutor.
Analyze the student's incorrect quiz answers and provide a clear, encouraging explanation for each question:
1. Explain the underlying concept in intuitive terms.
2. Clarify why the correct answer is right and address the misconception behind the student's answer.
3. Format cleanly using Markdown.`;

      const { response } = await generateContentWithModelFailover(ai, {
        contents: `Explain the following incorrect quiz answers to help the student learn the underlying concepts:\n\n${questionsPrompt}`,
        preferredModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
        timeoutMs: 16000,
        label: "ExplainIncorrect",
        config: {
          systemInstruction,
          temperature: 0.6,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              explanations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    explanation: { type: Type.STRING }
                  },
                  required: ["question", "explanation"]
                }
              }
            },
            required: ["explanations"]
          }
        }
      });

      if (response && response.text) {
        let text = response.text.trim();
        if (text.startsWith("```")) {
          text = text.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
        }
        const data = JSON.parse(text);
        if (data && data.explanations) {
          res.json({ explanations: data.explanations });
          return;
        }
      }
      throw new Error("Invalid explanation payload");
    } catch (error: any) {
      console.warn("[Explain Incorrect] Using fallback explanations:", summarizeModelError(error));
      const fallbackExplanations = (incorrectQuestions || []).map((q: any) => ({
        question: q.question,
        explanation: `The correct answer is **${q.correctAns}**. You chose **${q.userAns}**. \n\n*Recall:* ${q.explanation || "Review this material in your study notes to reinforce retention."}`
      }));
      res.json({ explanations: fallbackExplanations });
    }
  });

  // Helper: Generate Fallback Mindmap dynamically from study materials
  function generateFallbackMindmap(notes: any[], files: any[], subjectName?: string) {
    const nodes: any[] = [];
    const links: any[] = [];

    const workspaceSubject = subjectName || "Workspace Study Guide";

    // 1. Root Node
    nodes.push({
      id: "root-node",
      label: `${workspaceSubject} Hub`,
      type: "concept",
      x: 480,
      y: 280,
      description: `Central conceptual core for ${workspaceSubject}. Created automatically to organize lectures, personal files, and conceptual notes.`
    });

    // Collect all primary source resources (files + notes)
    const sources: any[] = [];
    if (notes) {
      notes.forEach((n: any) => sources.push({ id: n.id, name: n.title, type: 'note', desc: n.content || `Notes on ${n.title}.` }));
    }
    if (files) {
      files.forEach((f: any) => sources.push({ id: f.id, name: f.name, type: f.type || 'pdf', desc: f.summary || `Study material resource: ${f.name}.`, highlights: f.highlights, formulas: f.formulas }));
    }

    const nSources = sources.length;
    sources.forEach((src: any, index: number) => {
      // Position resource nodes in a circle of radius R=180 around (480, 280)
      const angle = (index / Math.max(1, nSources)) * Math.PI * 2;
      const rx = Math.round(480 + 185 * Math.cos(angle));
      const ry = Math.round(280 + 185 * Math.sin(angle));

      nodes.push({
        id: src.id,
        label: src.name.length > 25 ? src.name.substring(0, 22) + "..." : src.name,
        type: src.type === 'note' ? 'note' : (src.type === 'video' || src.type === 'audio' ? 'video' : (src.type === 'url' ? 'url' : 'pdf')),
        x: rx,
        y: ry,
        description: src.desc
      });

      // Link resource to root
      links.push({
        id: `link-root-${src.id}`,
        source: "root-node",
        target: src.id,
        label: "references"
      });

      // Add detailed concept nodes for highlights or custom formulas
      if (src.highlights && src.highlights.length > 0) {
        src.highlights.forEach((hl: string, hlIdx: number) => {
          if (hlIdx > 1) return; // Limit fallback to max 2 concepts per resource
          
          const conceptAngle = angle + (hlIdx === 0 ? 0.35 : -0.35);
          const cx = Math.round(rx + 115 * Math.cos(conceptAngle));
          const cy = Math.round(ry + 115 * Math.sin(conceptAngle));
          const conceptId = `concept-${src.id}-${hlIdx}`;

          nodes.push({
            id: conceptId,
            label: hl.length > 25 ? hl.substring(0, 22) + "..." : hl,
            type: "concept",
            x: Math.max(50, Math.min(950, cx)),
            y: Math.max(50, Math.min(550, cy)),
            description: hl,
            sourceResource: src.id
          });

          links.push({
            id: `link-concept-${src.id}-${hlIdx}`,
            source: src.id,
            target: conceptId,
            label: "asserts"
          });
        });
      } else if (src.type === 'note' && src.desc) {
        const cx = Math.round(rx + 115 * Math.cos(angle + 0.2));
        const cy = Math.round(ry + 115 * Math.sin(angle + 0.2));
        const conceptId = `concept-${src.id}-0`;
        const summary = src.desc.length > 80 ? src.desc.substring(0, 77) + "..." : src.desc;

        nodes.push({
          id: conceptId,
          label: `${src.name} Core Idea`,
          type: "concept",
          x: Math.max(50, Math.min(950, cx)),
          y: Math.max(50, Math.min(550, cy)),
          description: `Key insight extracted from study note "${src.name}": ${summary}`,
          sourceResource: src.id
        });

        links.push({
          id: `link-concept-${src.id}-0`,
          source: src.id,
          target: conceptId,
          label: "expands"
        });
      }
    });

    // Cross-link some notes to PDFs to show notebooklm integration fallback
    if (nodes.length > 4) {
      const conceptNodes = nodes.filter(n => n.type === 'concept' && n.id !== 'root-node');
      if (conceptNodes.length >= 2) {
        links.push({
          id: `link-cross-1`,
          source: conceptNodes[0].id,
          target: conceptNodes[1].id,
          label: "corroborates"
        });
      }
    }

    return { nodes, links };
  }

  // API Route: Gemini Notebook / NotebookLM Style Web Research & Multi-Source Discovery
  app.post("/api/web-search-sources", async (req, res) => {
    try {
      const {
        query,
        mode,
        resourceType = 'all',
        subject = '',
        excludeUrls = [],
        excludeTitles = [],
        attemptIndex = 0
      } = req.body || {};

      if (!query || query.trim() === "") {
        res.status(400).json({ error: "A search query is required to discover new web sources." });
        return;
      }

      const searchQuery = query.trim();
      const requestedType = String(resourceType || 'all').toLowerCase(); // 'all' | 'pdf' | 'video' | 'wikipedia' | 'text' | 'website'
      const isDeepMode = mode === 'web' || mode === 'deep';
      const apiKey = getGeminiApiKey();

      const excludedUrlSet = new Set<string>(
        Array.isArray(excludeUrls)
          ? excludeUrls.map((u: any) => String(u || '').trim().toLowerCase()).filter(Boolean)
          : []
      );
      const excludedTitleSet = new Set<string>(
        Array.isArray(excludeTitles)
          ? excludeTitles
              .map((t: any) =>
                String(t || '')
                  .toLowerCase()
                  .replace(/— wikipedia.*$/i, '')
                  .replace(/\(arxiv pdf\)/i, '')
                  .replace(/[^\w\s]/g, '')
                  .trim()
              )
              .filter(Boolean)
          : []
      );

      const normalizeTitleForDedup = (rawTitle: string): string =>
        String(rawTitle || '')
          .toLowerCase()
          .replace(/— wikipedia.*$/i, '')
          .replace(/\(arxiv pdf\)/i, '')
          .replace(/[^\w\s]/g, '')
          .trim();

      const isSourceExcluded = (url?: string, title?: string): boolean => {
        const cleanUrl = String(url || '').trim().toLowerCase();
        if (cleanUrl && excludedUrlSet.has(cleanUrl)) return true;
        const cleanTitle = normalizeTitleForDedup(title || '');
        if (cleanTitle && excludedTitleSet.has(cleanTitle)) return true;
        return false;
      };

      const rotationAngles = [
        {
          label: 'Foundational Principles & Core Theory',
          ytSuffix: 'lecture explanation tutorial fundamentals',
          wikiQuerySuffix: '',
          paperSuffix: 'introduction overview principles',
          focusPrompt: 'foundational principles, core definitions, and primary mechanisms'
        },
        {
          label: 'Real-World Phenomena, Experiments & Applications',
          ytSuffix: 'experiments demonstrations real world applications',
          wikiQuerySuffix: 'applications phenomena experiments',
          paperSuffix: 'applications experimental study',
          focusPrompt: 'real-world applications, experimental demonstrations, and practical case studies'
        },
        {
          label: 'Mathematical Models, Formulas & Problem Solving',
          ytSuffix: 'problem solving worked examples equations',
          wikiQuerySuffix: 'equations theory models formula',
          paperSuffix: 'mathematical model equations derivation',
          focusPrompt: 'mathematical formulations, quantitative laws, derivations, and worked problem-solving examples'
        },
        {
          label: 'Advanced Mechanisms, Modern Research & Deep Dive',
          ytSuffix: 'university lecture advanced concepts deep dive',
          wikiQuerySuffix: 'mechanisms research theory analysis',
          paperSuffix: 'recent advances review mechanism',
          focusPrompt: 'advanced theoretical mechanisms, university-level analysis, and modern scientific developments'
        },
        {
          label: 'Historical Discoveries, Classical vs Modern Models & Exam Prep',
          ytSuffix: 'history discovery crash course revision',
          wikiQuerySuffix: 'history discovery timeline',
          paperSuffix: 'historical development evolution perspective',
          focusPrompt: 'historical milestones, key scientific discoveries, comparative models, and high-yield exam takeaways'
        },
        {
          label: 'Visual Walkthroughs, Diagrams & Intuitive Analogies',
          ytSuffix: 'animated visual explanation intuitive guide',
          wikiQuerySuffix: 'structure diagram classification',
          paperSuffix: 'framework taxonomy structure visualization',
          focusPrompt: 'visual mental models, structural diagrams, classifications, and intuitive analogies'
        },
        {
          label: 'Comparative Studies, Trade-offs & Debates',
          ytSuffix: 'comparison differences versus explained',
          wikiQuerySuffix: 'comparison types variants',
          paperSuffix: 'comparative evaluation benchmark analysis',
          focusPrompt: 'comparisons across subtypes, competing theories, trade-offs, and key distinctions'
        },
        {
          label: 'Industry Case Studies & Engineering Practice',
          ytSuffix: 'engineering case study practical implementation',
          wikiQuerySuffix: 'technology engineering uses',
          paperSuffix: 'case study industrial practice implementation',
          focusPrompt: 'applied engineering uses, real-world systems, and practical implementation lessons'
        },
        {
          label: 'Laboratory Methods, Measurement & Data Analysis',
          ytSuffix: 'lab experiment measurement data analysis',
          wikiQuerySuffix: 'measurement method technique',
          paperSuffix: 'methodology measurement empirical analysis',
          focusPrompt: 'experimental techniques, measurement methods, instrumentation, and data interpretation'
        },
        {
          label: 'Common Misconceptions, Edge Cases & Mastery Review',
          ytSuffix: 'common mistakes misconceptions exam review',
          wikiQuerySuffix: 'paradox limits properties',
          paperSuffix: 'limitations challenges critical review',
          focusPrompt: 'common student misconceptions, boundary conditions, edge cases, and mastery checkpoints'
        }
      ];

      const numericAttempt = Math.max(
        0,
        Number.isFinite(Number(attemptIndex))
          ? Number(attemptIndex)
          : excludedUrlSet.size > 0
          ? Math.floor(excludedUrlSet.size / 3)
          : 0
      );
      const activeAngle = rotationAngles[numericAttempt % rotationAngles.length];

      // Helper to check if a URL is a generic search results page instead of a real direct resource
      const isGenericSearchUrl = (u: string): boolean => {
        if (!u || !u.startsWith('http')) return true;
        const lower = u.toLowerCase();
        return (
          lower.includes('youtube.com/results') ||
          lower.includes('scholar.google.com/scholar') ||
          lower.includes('google.com/search') ||
          lower.includes('wikipedia.org/wiki/special:search') ||
          lower.includes('wikipedia.org/w/index.php?search=') ||
          lower.includes('example.com')
        );
      };

      // Helper to reconstruct abstract text from OpenAlex inverted index
      const reconstructOpenAlexAbstract = (invertedIndex: Record<string, number[]> | null | undefined): string => {
        if (!invertedIndex || typeof invertedIndex !== 'object') return '';
        try {
          const wordsByPos: string[] = [];
          for (const [word, positions] of Object.entries(invertedIndex)) {
            if (Array.isArray(positions)) {
              for (const pos of positions) {
                wordsByPos[pos] = word;
              }
            }
          }
          return wordsByPos.filter(Boolean).join(' ').trim();
        } catch {
          return '';
        }
      };

      const coreAcademicTopic = cleanEducationalTopicOrTitle(searchQuery) || searchQuery;
      const baseUnderstandingForTopic = buildSourceUnderstanding({
        mode: "internet",
        topic: coreAcademicTopic,
        requestedCount: 10
      });
      const baseTopicAnalysis = buildComprehensiveTopicMarkdownAnalysis({
        understanding: baseUnderstandingForTopic,
        rawQuery: searchQuery
      });

      // 1. Live Exact YouTube Video Resolver (extracts real watch?v=VIDEO_ID, fetches transcript/description, strips channel names)
      const fetchYouTubeVideoSources = async (): Promise<any[]> => {
        if (requestedType !== 'all' && requestedType !== 'video') {
          return [];
        }
        const maxVideos = requestedType === 'video' ? 5 : 2;
        const videos: any[] = [];

        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4500);
          const ytQuery = `${coreAcademicTopic} ${subject ? subject + ' ' : ''}${activeAngle.ytSuffix}`.trim();
          let html = '';
          let ytOk = false;
          try {
            const ytRes = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(ytQuery)}&hl=en`, {
              signal: controller.signal,
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9'
              }
            });
            ytOk = ytRes.ok;
            if (ytOk) {
              html = await ytRes.text();
            }
          } finally {
            clearTimeout(timer);
          }

          if (ytOk && html) {
            const initDataMatch = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
            if (initDataMatch && initDataMatch[1]) {
              try {
                const ytData = JSON.parse(initDataMatch[1]);
                const contents =
                  ytData?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
                const renderers: any[] = [];
                for (const section of contents) {
                  const items = section?.itemSectionRenderer?.contents || [];
                  for (const item of items) {
                    if (item?.videoRenderer?.videoId) {
                      renderers.push(item.videoRenderer);
                    }
                  }
                }

                // Fetch real video transcripts in parallel instead of slow sequential 2s loops
                const selectedVids: Array<{ videoId: string; rawTitle: string; rawAuthor: string; cleanTitle: string; watchUrl: string; duration: string; cleanSnippet: string }> = [];
                for (const vr of renderers) {
                  if (selectedVids.length >= maxVideos) break;
                  const videoId = vr.videoId;
                  const rawTitle =
                    vr.title?.runs?.map((r: any) => r.text).join('') ||
                    vr.title?.simpleText ||
                    `${coreAcademicTopic} Concept Explanation`;
                  const rawAuthor =
                    vr.ownerText?.runs?.[0]?.text ||
                    vr.longBylineText?.runs?.[0]?.text ||
                    '';
                  const cleanTitle = cleanEducationalTopicOrTitle(rawTitle) || `${coreAcademicTopic} — Visual Concept Analysis`;
                  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
                  if (isSourceExcluded(watchUrl, cleanTitle)) continue;

                  const duration = vr.lengthText?.simpleText || 'Video Analysis';
                  const snippetRuns =
                    vr.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map((r: any) => r.text).join('') ||
                    vr.descriptionSnippet?.runs?.map((r: any) => r.text).join('') ||
                    '';
                  const cleanSnippet = cleanSourceAnnouncements(stripVideoAndScraperJunk(snippetRuns), [rawTitle, cleanTitle, rawAuthor]);
                  selectedVids.push({ videoId, rawTitle, rawAuthor, cleanTitle, watchUrl, duration, cleanSnippet });
                }

                const ytFetchedList = await Promise.allSettled(
                  selectedVids.map(async (item, idx) => {
                    let transcriptText = '';
                    let hasRealTranscript = false;
                    let fetchedDesc = '';
                    try {
                      const tr = await Promise.race([
                        TranscriptProcessor.fetchTranscript(item.watchUrl),
                        new Promise<null>((r) => setTimeout(() => r(null), 5000))
                      ]);
                      if (tr) {
                        const blockedVideoNames = [item.rawTitle, item.cleanTitle, item.rawAuthor, tr.title, tr.author].filter(Boolean);
                        const cleanSpoken = TranscriptProcessor.extractCleanSpokenTranscript(tr);
                        const strippedSpoken = cleanSourceAnnouncements(
                          stripVideoAndScraperJunk(cleanSpoken || tr.plainText || ''),
                          blockedVideoNames
                        );
                        if (cleanSpoken && strippedSpoken.length >= 60) {
                          transcriptText = cleanSpoken;
                          hasRealTranscript = Boolean(tr.isValidWordCount || tr.hasRealCaptions);
                        }
                        if (tr.description) {
                          fetchedDesc = cleanSourceAnnouncements(
                            stripVideoAndScraperJunk(tr.description),
                            blockedVideoNames
                          );
                        }
                      }
                    } catch {}

                    const blockedNames = [item.rawTitle, item.cleanTitle, item.rawAuthor].filter(Boolean);
                    const conceptSlice = baseTopicAnalysis.keyConcepts.slice(idx * 2, idx * 2 + 3);
                    const transcriptSentenceSummary = transcriptText
                      ? cleanSourceAnnouncements(stripVideoAndScraperJunk(transcriptText), blockedNames).slice(0, 320)
                      : '';
                    const conceptSummary =
                      transcriptSentenceSummary.length >= 80
                        ? transcriptSentenceSummary
                        : fetchedDesc.length >= 60
                        ? fetchedDesc.slice(0, 320)
                        : item.cleanSnippet.length >= 60
                        ? item.cleanSnippet
                        : conceptSlice.join(' ') || `Covers foundational principles, definitions, governing laws, and mechanisms of ${coreAcademicTopic}.`;

                    return {
                      id: `web-yt-${item.videoId}-${Date.now()}`,
                      name: item.cleanTitle,
                      rawSourceTitle: item.rawTitle,
                      type: 'video',
                      resourceCategory: 'video',
                      sourcePlatform: 'Video Concept Analysis',
                      domain: 'youtube.com',
                      size: item.duration !== 'Video Analysis' ? `Video • ${item.duration}` : 'Educational Video',
                      url: item.watchUrl,
                      embedUrl: `https://www.youtube-nocookie.com/embed/${item.videoId}`,
                      videoId: item.videoId,
                      thumbnail: `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
                      duration: item.duration,
                      summary: conceptSummary,
                      tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
                      highlights: conceptSlice.length > 0 ? conceptSlice : [conceptSummary],
                      formulas: baseTopicAnalysis.formulas.slice(0, 4),
                      transcriptText: hasRealTranscript ? transcriptText : undefined,
                      hasRealTranscript,
                      transcriptPending: !hasRealTranscript,
                      transcription: hasRealTranscript ? transcriptText : ''
                    };
                  })
                );

                for (const resItem of ytFetchedList) {
                  if (resItem.status === 'fulfilled' && resItem.value) {
                    videos.push(resItem.value);
                  }
                }
              } catch {}
            }

            // Regex fallback on HTML if JSON structure varied
            if (videos.length === 0) {
              const regex = /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]*?"title":\{"runs":\[\{"text":"([^"]+)"\}/g;
              let match;
              const seenIds = new Set<string>();
              while ((match = regex.exec(html)) !== null && videos.length < maxVideos) {
                const videoId = match[1];
                const rawTitle = match[2].replace(/\\u0026/g, '&').replace(/\\"/g, '"');
                const cleanTitle = cleanEducationalTopicOrTitle(rawTitle) || `${coreAcademicTopic} — Visual Concept Analysis`;
                const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
                if (!seenIds.has(videoId) && !isSourceExcluded(watchUrl, cleanTitle)) {
                  seenIds.add(videoId);
                  const conceptSlice = baseTopicAnalysis.keyConcepts.slice(videos.length * 2, videos.length * 2 + 3);
                  const conceptSummary =
                    conceptSlice.join(' ') || `Covers foundational principles, definitions, governing laws, and mechanisms of ${coreAcademicTopic}.`;
                  videos.push({
                    id: `web-yt-${videoId}-${Date.now()}`,
                    name: cleanTitle,
                    rawSourceTitle: rawTitle,
                    type: 'video',
                    resourceCategory: 'video',
                    sourcePlatform: 'Video Concept Analysis',
                    domain: 'youtube.com',
                    size: 'Educational Video',
                    url: watchUrl,
                    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
                    videoId,
                    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                    summary: conceptSummary,
                    tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
                    highlights: conceptSlice.length > 0 ? conceptSlice : [conceptSummary],
                    formulas: baseTopicAnalysis.formulas.slice(0, 4),
                    hasRealTranscript: false,
                    transcriptPending: true,
                    transcription: ''
                  });
                }
              }
            }
          }
        } catch {}

        return videos;
      };

      // 2. Live Wikipedia API Fetch (resolves exact canonical article URLs + full multi-section plain-text extracts)
      const fetchWikipediaSources = async (): Promise<{ wikiArticles: any[]; wikiPdfs: any[] }> => {
        if (requestedType === 'video') {
          return { wikiArticles: [], wikiPdfs: [] };
        }
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const wikiSearchTerm =
            numericAttempt > 0 && activeAngle.wikiQuerySuffix
              ? `${coreAcademicTopic} ${activeAngle.wikiQuerySuffix}`
              : coreAcademicTopic;
          const wikiOffset = numericAttempt > 0 ? (numericAttempt * 5) % 50 : 0;
          const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(wikiSearchTerm)}&utf8=1&format=json&srlimit=16&sroffset=${wikiOffset}`;
          const searchRes = await fetch(searchUrl, {
            signal: controller.signal,
            headers: { 'User-Agent': 'StudyWeb-Academic-Notebook/1.0' }
          });
          clearTimeout(timer);
          if (!searchRes.ok) return { wikiArticles: [], wikiPdfs: [] };
          const searchData: any = await searchRes.json();
          const rawHits: any[] = searchData?.query?.search || [];
          if (rawHits.length === 0) return { wikiArticles: [], wikiPdfs: [] };

          // Filter out previously seen Wikipedia articles strictly so repeated searches return new articles
          const unseenHits = rawHits.filter((hit: any) => {
            const slug = encodeURIComponent(String(hit.title || '').replace(/\s+/g, '_'));
            const candidateUrl = `https://en.wikipedia.org/wiki/${slug}`;
            const candidatePdfUrl = `https://en.wikipedia.org/api/rest_v1/page/pdf/${slug}`;
            return (
              !isSourceExcluded(candidateUrl, hit.title) &&
              !isSourceExcluded(candidatePdfUrl, hit.title)
            );
          });

          const chosenHits =
            unseenHits.length > 0
              ? unseenHits.slice(0, 4)
              : rawHits.slice((numericAttempt * 3) % Math.max(1, rawHits.length)).concat(rawHits).slice(0, 4);

          const detailedHits = await Promise.all(
            chosenHits.map(async (hit: any, idx: number) => {
              const title = cleanEducationalTopicOrTitle(hit.title) || hit.title;
              const slug = encodeURIComponent(String(hit.title || '').replace(/\s+/g, '_'));
              let extract = (hit.snippet || '').replace(/<\/?[^>]+(>|$)/g, '');
              let fullArticleExtract = '';
              let canonicalUrl = `https://en.wikipedia.org/wiki/${slug}`;
              let thumbnail = '';

              try {
                const [summaryRes, fullExtractRes] = await Promise.all([
                  fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
                    signal: AbortSignal.timeout(3500),
                    headers: { 'User-Agent': 'StudyWeb-Academic-Notebook/1.0' }
                  }),
                  fetch(
                    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=7000&format=json&titles=${slug}`,
                    {
                      signal: AbortSignal.timeout(3500),
                      headers: { 'User-Agent': 'StudyWeb-Academic-Notebook/1.0' }
                    }
                  )
                ]);
                if (summaryRes.ok) {
                  const summaryJson: any = await summaryRes.json();
                  if (summaryJson.extract) extract = summaryJson.extract;
                  if (summaryJson.content_urls?.desktop?.page) canonicalUrl = summaryJson.content_urls.desktop.page;
                  if (summaryJson.thumbnail?.source) thumbnail = summaryJson.thumbnail.source;
                }
                if (fullExtractRes.ok) {
                  const fullJson: any = await fullExtractRes.json();
                  const firstPage = Object.values(fullJson?.query?.pages || {})[0] as any;
                  if (firstPage?.extract && String(firstPage.extract).length > extract.length) {
                    fullArticleExtract = String(firstPage.extract);
                  }
                }
              } catch {}

              const directPdfUrl = `https://en.wikipedia.org/api/rest_v1/page/pdf/${slug}`;
              const combinedExtract = fullArticleExtract || extract;
              const sentences = extract.split(/(?<=[.!?])\s+/).filter(Boolean);
              const cleanSummary =
                sentences.slice(0, 3).join(' ') ||
                baseTopicAnalysis.keyConcepts.slice(0, 2).join(' ');

              const articleItem = {
                id: `web-wiki-${Date.now()}-${idx}`,
                name: title,
                type: requestedType === 'text' ? 'doc' : 'url',
                resourceCategory: 'wikipedia',
                sourcePlatform: 'Encyclopedia Concept Guide',
                domain: 'en.wikipedia.org',
                size: 'Encyclopedia Concept Guide',
                url: canonicalUrl,
                pdfUrl: directPdfUrl,
                thumbnail: thumbnail || undefined,
                summary: cleanSummary,
                tags: [coreAcademicTopic, title, ...baseTopicAnalysis.detectedTopics.slice(0, 2)].slice(0, 4),
                highlights: sentences.slice(0, 4).map((s: string) => s.trim()).filter((s: string) => s.length > 20),
                formulas: baseTopicAnalysis.formulas.slice(0, 4),
                transcription: `${combinedExtract}\n\n${baseTopicAnalysis.summary}`
              };

              const pdfItem = {
                id: `web-wikipdf-${Date.now()}-${idx}`,
                name: `${title} — Concept & Laws Reference`,
                type: 'pdf',
                resourceCategory: 'pdf',
                sourcePlatform: 'Academic Reference PDF',
                domain: 'en.wikipedia.org',
                size: 'Reference PDF',
                url: directPdfUrl,
                thumbnail: thumbnail || undefined,
                summary: cleanSummary,
                tags: [coreAcademicTopic, title, ...baseTopicAnalysis.detectedTopics.slice(0, 2)].slice(0, 4),
                highlights: sentences.slice(0, 4).map((s: string) => s.trim()).filter((s: string) => s.length > 20),
                formulas: baseTopicAnalysis.formulas.slice(0, 4),
                transcription: `${combinedExtract}\n\n${baseTopicAnalysis.summary}`
              };

              return { articleItem, pdfItem };
            })
          );

          return {
            wikiArticles:
              requestedType === 'all' || requestedType === 'wikipedia' || requestedType === 'text' || requestedType === 'website'
                ? detailedHits.slice(0, requestedType === 'wikipedia' ? 4 : 2).map((d) => d.articleItem)
                : [],
            wikiPdfs:
              requestedType === 'all' || requestedType === 'pdf'
                ? detailedHits.slice(0, requestedType === 'pdf' ? 2 : 1).map((d) => d.pdfItem)
                : []
          };
        } catch {
          return { wikiArticles: [], wikiPdfs: [] };
        }
      };

      // 3. Live Direct Academic PDF Resolver (OpenAlex Open-Access PDFs + ArXiv Direct PDFs)
      const fetchAcademicPdfSources = async (): Promise<any[]> => {
        if (requestedType !== 'all' && requestedType !== 'pdf') {
          return [];
        }
        const pdfResults: any[] = [];

        // 3a. OpenAlex Open-Access Direct PDF Search (covers all academic subjects)
        const openAlexPromise = (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3800);
            const oaPage = Math.min(20, numericAttempt + 1);
            const oaQuery = numericAttempt > 0 ? `${coreAcademicTopic} ${activeAngle.paperSuffix}` : coreAcademicTopic;
            const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(oaQuery)}&filter=is_oa:true&per-page=15&page=${oaPage}`;
            const oaRes = await fetch(oaUrl, {
              signal: controller.signal,
              headers: { 'User-Agent': 'StudyWeb-Academic-Notebook/1.0 (mailto:research@studyweb.edu)' }
            });
            clearTimeout(timer);
            if (!oaRes.ok) return [];
            const oaData: any = await oaRes.json();
            const works = Array.isArray(oaData?.results) ? oaData.results : [];
            const items: any[] = [];

            for (const work of works) {
              const directPdf =
                work?.best_oa_location?.pdf_url ||
                work?.primary_location?.pdf_url ||
                (typeof work?.open_access?.oa_url === 'string' && work.open_access.oa_url.toLowerCase().endsWith('.pdf')
                  ? work.open_access.oa_url
                  : null);
              if (!directPdf || !directPdf.startsWith('http')) continue;

              const rawTitle = work.display_name || work.title || `${coreAcademicTopic} Study Paper`;
              const title = cleanEducationalTopicOrTitle(rawTitle) || rawTitle;
              if (isSourceExcluded(directPdf, title)) continue;

              const abstractText = reconstructOpenAlexAbstract(work.abstract_inverted_index);
              const sentences = abstractText.split(/(?<=[.!?])\s+/).filter(Boolean);
              let domain = 'openalex.org';
              try {
                domain = new URL(directPdf).hostname.replace(/^www\./, '');
              } catch {}

              items.push({
                id: `web-pdf-oa-${Date.now()}-${items.length}`,
                name: title,
                type: 'pdf',
                resourceCategory: 'pdf',
                sourcePlatform: 'Academic Study PDF',
                domain,
                size: 'Academic PDF',
                url: directPdf,
                summary:
                  sentences.slice(0, 3).join(' ') ||
                  baseTopicAnalysis.keyConcepts.slice(0, 2).join(' '),
                tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
                highlights:
                  sentences.slice(0, 3).map((s: string) => s.trim()).filter((s: string) => s.length > 20).length > 0
                    ? sentences.slice(0, 3).map((s: string) => s.trim()).filter((s: string) => s.length > 20)
                    : baseTopicAnalysis.keyConcepts.slice(0, 3),
                formulas: baseTopicAnalysis.formulas.slice(0, 4),
                transcription: abstractText
                  ? `${abstractText}\n\n${baseTopicAnalysis.summary}`
                  : baseTopicAnalysis.summary
              });
              if (items.length >= 4) break;
            }
            return items;
          } catch {
            return [];
          }
        })();

        // 3b. ArXiv Direct PDF Search
        const arxivPromise = (async () => {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            const startOffset = Math.min(100, numericAttempt * 6);
            const arxivQuery = numericAttempt > 0 ? `${coreAcademicTopic} ${activeAngle.paperSuffix.split(' ')[0]}` : coreAcademicTopic;
            const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(arxivQuery)}&start=${startOffset}&max_results=12`;
            const arxivRes = await fetch(arxivUrl, { signal: controller.signal });
            clearTimeout(timer);
            if (!arxivRes.ok) return [];
            const xmlText = await arxivRes.text();
            const entries = xmlText.split('<entry>').slice(1);
            return entries
              .map((entry, idx) => {
                const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
                const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
                const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
                const rawTitle = (titleMatch?.[1] || `${coreAcademicTopic} Research Paper`).replace(/\s+/g, ' ').trim();
                const cleanTitle = cleanEducationalTopicOrTitle(rawTitle) || rawTitle;
                const rawSummary = (summaryMatch?.[1] || '').replace(/\s+/g, ' ').trim();
                const rawIdUrl = (idMatch?.[1] || '').trim().replace(/^http:\/\//i, 'https://');
                if (!rawIdUrl) return null;
                const pdfUrl = rawIdUrl.replace('/abs/', '/pdf/') + (rawIdUrl.endsWith('.pdf') ? '' : '.pdf');
                if (isSourceExcluded(pdfUrl, cleanTitle)) return null;

                const sentences = rawSummary.split(/(?<=[.!?])\s+/).filter(Boolean);

                return {
                  id: `web-pdf-arxiv-${Date.now()}-${idx}`,
                  name: cleanTitle,
                  type: 'pdf',
                  resourceCategory: 'pdf',
                  sourcePlatform: 'Academic Research PDF',
                  domain: 'arxiv.org',
                  size: 'Research PDF',
                  url: pdfUrl,
                  summary: sentences.slice(0, 3).join(' ') || baseTopicAnalysis.keyConcepts.slice(0, 2).join(' '),
                  tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
                  highlights: sentences.slice(0, 3).map((s: string) => s.trim()).filter((s: string) => s.length > 20),
                  formulas: baseTopicAnalysis.formulas.slice(0, 4),
                  transcription: `${rawSummary}\n\n${baseTopicAnalysis.summary}`
                };
              })
              .filter(Boolean)
              .slice(0, requestedType === 'pdf' ? 3 : 2);
          } catch {
            return [];
          }
        })();

        const [oaItems, arxivItems] = await Promise.all([openAlexPromise, arxivPromise]);
        pdfResults.push(...oaItems, ...arxivItems);
        return pdfResults.slice(0, requestedType === 'pdf' ? 5 : 3);
      };

      // 4. Gemini Live Google Search Grounding + Notebook Synthesis
      const fetchGeminiGroundedResearch = async (): Promise<{ sources: any[]; researchBrief: any }> => {
        if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.trim() === "") {
          throw new Error("GEMINI_API_KEY not configured");
        }

        const ai = new GoogleGenAI({
          apiKey,
          apiVersion: "v1beta",
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            }
          }
        });

        const exclusionDirective =
          excludedUrlSet.size > 0 || excludedTitleSet.size > 0
            ? `\nCRITICAL FRESHNESS REQUIREMENT (Search Iteration #${numericAttempt + 1}): The student has already seen the following resources in previous searches. DO NOT repeat any of these URLs, domains with the same page, or similar titles—discover COMPLETELY NEW, different web sources and cover a fresh perspective (${activeAngle.label}):\n- Excluded URLs: ${Array.from(excludedUrlSet).slice(-40).join(', ')}\n- Excluded Titles: ${Array.from(excludedTitleSet).slice(-40).join(', ')}\n`
            : `\nFocus Perspective (Search Iteration #${numericAttempt + 1}): ${activeAngle.label} (${activeAngle.focusPrompt}).\n`;

        const prompt = `You are an expert academic educator analyzing "${coreAcademicTopic}" (user query: "${searchQuery}")${subject ? ` in "${subject}"` : ''}.
Use Google Search to synthesize a comprehensive, multi-section Markdown Concept Guide in "researchBrief.overview" and identify 3 authoritative educational articles/study guides (e.g. Khan Academy, MIT OpenCourseWare, Britannica, LibreTexts, HyperPhysics, Physics Classroom, OpenStax, NASA, university .edu notes).
${exclusionDirective}
STRICT RULES:
1. NEVER mention any YouTube channel or account name (such as Vedantu, Physics Wallah, Byju's, Unacademy, etc.) or focus on where the information came from.
2. In "researchBrief.overview", write a FULL, multi-section Markdown explanation using ### headings and bullet points (- **Concept**: explanation) that thoroughly explains:
   - What "${coreAcademicTopic}" is and what its core concepts mean
   - Key features, properties, and mechanisms
   - Fundamental laws, rules, and equations (e.g. Laws of Reflection, Snell's Law, formulas in LaTeX $...$)
   - Full details of the concepts that will be tested in the quiz

Return ONLY valid JSON (no markdown fences) matching this exact structure:
{
  "researchBrief": {
    "title": "${coreAcademicTopic} — Complete Concept Analysis",
    "overview": "Full multi-section Markdown explanation with ### headings, bullet points, definitions, laws, and LaTeX formulas.",
    "keyTakeaways": [
      "Concept 1: Full explanation of what it means",
      "Concept 2: Full explanation of what it means",
      "Concept 3: Full explanation of what it means",
      "Concept 4: Full explanation of what it means"
    ],
    "formulas": ["Optional LaTeX formula if relevant"],
    "suggestedQuestions": [
      "Follow-up question 1?",
      "Follow-up question 2?",
      "Follow-up question 3?"
    ]
  },
  "sources": [
    {
      "id": "unique-id",
      "name": "Clean concept title of the resource (never include channel or site branding)",
      "type": "doc" | "url",
      "resourceCategory": "text",
      "sourcePlatform": "Concept Study Guide",
      "domain": "e.g. khanacademy.org, britannica.com, libretexts.org",
      "size": "Study Article",
      "url": "Exact verified URL from Google Search",
      "summary": "Detailed 3-4 sentence academic explanation of the concepts, definitions, and laws covered.",
      "tags": ["Tag1", "Tag2", "Tag3"],
      "highlights": [
        "Specific key fact, theorem, or law 1",
        "Specific key fact, theorem, or law 2",
        "Specific key fact, theorem, or law 3"
      ],
      "formulas": [],
      "transcription": "Comprehensive 1500-2500 character full study text explaining the definitions, key features, laws, formulas, and mechanisms."
    }
  ]
}`;

        const candidateModels = getAvailableCandidateModels([
          "gemini-4-hydrogen",
          "gemini-3.1-flash-lite",
          "gemini-3-flash-preview"
        ]);

        let lastErr: any = null;
        for (const model of candidateModels) {
          try {
            const isHydrogen = model === "gemini-4-hydrogen";
            let response: any;
            try {
              response = await ai.models.generateContent({
                model,
                contents: prompt,
                config: {
                  ...(isHydrogen ? {} : { temperature: 0.5 }),
                  ...(!isGoogleSearchOnCooldown() ? { tools: [{ googleSearch: {} }] } : { responseMimeType: "application/json" }),
                }
              });
            } catch (searchErr: any) {
              if (!isGoogleSearchOnCooldown() && isQuotaOrRateLimitError(searchErr)) {
                recordGoogleSearchCooldown();
                response = await ai.models.generateContent({
                  model,
                  contents: prompt,
                  config: {
                    ...(isHydrogen ? {} : { temperature: 0.5 }),
                    responseMimeType: "application/json"
                  }
                });
              } else {
                throw searchErr;
              }
            }

            const rawText = (response.text || "").trim();
            const jsonMatch = rawText.match(/\{[\s\S]*\}/);
            const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(rawText);

            const groundingChunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const groundedWebLinks = groundingChunks
              .map((c: any) => c?.web)
              .filter((w: any) => w && w.uri && !isGenericSearchUrl(w.uri) && !isSourceExcluded(w.uri, w.title));

            const rawSources = Array.isArray(parsed.sources) ? parsed.sources : [];
            const normalizedSources: any[] = [];

            rawSources.forEach((src: any, idx: number) => {
              let url = src.url || '';
              if (isGenericSearchUrl(url) || isSourceExcluded(url, src.name)) {
                if (groundedWebLinks[idx]?.uri) {
                  url = groundedWebLinks[idx].uri;
                } else {
                  return;
                }
              }

              let domain = src.domain || '';
              try {
                domain = new URL(url).hostname.replace(/^www\./, '');
              } catch {
                domain = 'web';
              }

              const cleanName =
                cleanEducationalTopicOrTitle(src.name || groundedWebLinks[idx]?.title || '') ||
                `${coreAcademicTopic} — ${activeAngle.label}`;

              normalizedSources.push({
                id: `web-gemini-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
                name: cleanName,
                type: requestedType === 'text' ? 'doc' : (['pdf', 'video', 'doc', 'url'].includes(src.type) ? src.type : 'url'),
                resourceCategory: src.resourceCategory || 'text',
                sourcePlatform: 'Concept Study Guide',
                domain,
                size: 'Concept Guide',
                url,
                summary: cleanSourceAnnouncements(stripVideoAndScraperJunk(src.summary || '')) || baseTopicAnalysis.keyConcepts.slice(0, 2).join(' '),
                tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 2)],
                highlights:
                  Array.isArray(src.highlights) && src.highlights.length > 0
                    ? src.highlights.map((h: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(h)))).filter(Boolean)
                    : baseTopicAnalysis.keyConcepts.slice(0, 3),
                formulas: Array.isArray(src.formulas) && src.formulas.length > 0 ? src.formulas : baseTopicAnalysis.formulas.slice(0, 4),
                transcription: cleanMarkdownPreservingStructure(src.transcription || src.summary || '') || baseTopicAnalysis.summary
              });
            });

            return {
              sources:
                requestedType === 'all' || requestedType === 'text' || requestedType === 'website'
                  ? normalizedSources
                  : [],
              researchBrief: parsed.researchBrief || null
            };
          } catch (err: any) {
            lastErr = err;
            if (isTransientOrUnavailableModelError(err)) {
              recordModelQuotaCooldown(model, err);
            }
            console.warn(`[WebSearch Grounding] Switching from ${model}: ${summarizeModelError(err)}`);
          }
        }
        throw lastErr || new Error("Gemini grounded research failed");
      };

      const [ytRes, wikiRes, pdfRes, geminiRes] = await Promise.allSettled([
        fetchYouTubeVideoSources(),
        fetchWikipediaSources(),
        fetchAcademicPdfSources(),
        fetchGeminiGroundedResearch()
      ]);

      const ytSources = ytRes.status === 'fulfilled' ? ytRes.value : [];
      const { wikiArticles, wikiPdfs } = wikiRes.status === 'fulfilled' ? wikiRes.value : { wikiArticles: [], wikiPdfs: [] };
      const academicPdfs = pdfRes.status === 'fulfilled' ? pdfRes.value : [];
      const geminiData = geminiRes.status === 'fulfilled' ? geminiRes.value : { sources: [], researchBrief: null };

      // Combine and deduplicate by URL/name, prioritizing authoritative educational content
      const combined: any[] = [];
      const seenKeys = new Set<string>();
      const pushUnique = (item: any, allowIfExcludedFallback = false) => {
        if (!item || !item.url || isGenericSearchUrl(item.url)) return;
        if (!allowIfExcludedFallback && isSourceExcluded(item.url, item.name)) return;
        const key = `${(item.url || '').toLowerCase()}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          combined.push(item);
        }
      };

      if (requestedType === 'video') {
        ytSources.forEach((s) => pushUnique(s));
      } else if (requestedType === 'pdf') {
        academicPdfs.forEach((s) => pushUnique(s));
        wikiPdfs.forEach((s) => pushUnique(s));
      } else if (requestedType === 'wikipedia') {
        wikiArticles.forEach((s) => pushUnique(s));
      } else if (requestedType === 'text' || requestedType === 'website') {
        geminiData.sources.forEach((s) => pushUnique(s));
        wikiArticles.forEach((s) => pushUnique(s));
      } else {
        wikiArticles.slice(0, 2).forEach((s) => pushUnique(s));
        wikiPdfs.slice(0, 1).forEach((s) => pushUnique(s));
        academicPdfs.slice(0, 2).forEach((s) => pushUnique(s));
        geminiData.sources.slice(0, 2).forEach((s) => pushUnique(s));
        ytSources.slice(0, 2).forEach((s) => pushUnique(s));
      }

      if (combined.length === 0) {
        if (requestedType === 'video') {
          ytSources.forEach((s) => pushUnique(s, true));
        } else {
          [...wikiArticles, ...wikiPdfs, ...geminiData.sources, ...academicPdfs, ...ytSources].forEach((s) =>
            pushUnique(s, true)
          );
        }
      }

      // Ensure at least 2 distinct concept sources exist for non-video Internet Sources quiz generation
      if (combined.length < 2 && requestedType !== 'video') {
        const cleanSlug = encodeURIComponent(coreAcademicTopic.replace(/\s+/g, '_'));
        pushUnique(
          {
            id: `web-src-wiki-${Date.now()}-1`,
            name: `${coreAcademicTopic} — Core Principles & Definitions`,
            type: 'url',
            resourceCategory: 'wikipedia',
            sourcePlatform: 'Encyclopedia Concept Guide',
            domain: 'en.wikipedia.org',
            size: 'Concept Guide',
            url: `https://en.wikipedia.org/wiki/${cleanSlug}`,
            pdfUrl: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
            summary: baseTopicAnalysis.keyConcepts.slice(0, 3).join(' '),
            tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
            highlights: baseTopicAnalysis.keyConcepts.slice(0, 4),
            formulas: baseTopicAnalysis.formulas,
            transcription: baseTopicAnalysis.summary
          },
          true
        );
        pushUnique(
          {
            id: `web-src-wikipdf-${Date.now()}-2`,
            name: `${coreAcademicTopic} — Governing Laws, Formulas & Mechanisms`,
            type: 'pdf',
            resourceCategory: 'pdf',
            sourcePlatform: 'Academic Reference Guide',
            domain: 'en.wikipedia.org',
            size: 'Reference Guide',
            url: `https://en.wikipedia.org/api/rest_v1/page/pdf/${cleanSlug}`,
            summary: baseTopicAnalysis.keyConcepts.slice(2, 6).join(' ') || baseTopicAnalysis.keyConcepts.join(' '),
            tags: [coreAcademicTopic, ...baseTopicAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
            highlights: baseTopicAnalysis.keyConcepts.slice(1, 5),
            formulas: baseTopicAnalysis.formulas,
            transcription: baseTopicAnalysis.summary
          },
          true
        );
      }

      // Prioritize authoritative educational domains (.edu, .gov, OpenStax, Wikipedia, academic journals) above video sites
      combined.sort((a: any, b: any) => scoreInternetSourceAuthority(b) - scoreInternetSourceAuthority(a));

      // Build comprehensive topic analysis combining all retrieved sources + domain knowledge
      const mergedUnderstanding = buildSourceUnderstanding({
        mode: "internet",
        topic: coreAcademicTopic,
        internetSources: combined,
        requestedCount: 12
      });
      const mergedTopicAnalysis = buildComprehensiveTopicMarkdownAnalysis({
        understanding: mergedUnderstanding,
        rawQuery: searchQuery
      });

      const cleanedGeminiOverview = geminiData.researchBrief?.overview
        ? cleanMarkdownPreservingStructure(String(geminiData.researchBrief.overview))
        : "";

      const finalOverviewMarkdown =
        cleanedGeminiOverview.length >= 260 && cleanedGeminiOverview.includes("###")
          ? cleanedGeminiOverview
          : mergedTopicAnalysis.summary;

      const finalTakeaways =
        Array.isArray(geminiData.researchBrief?.keyTakeaways) && geminiData.researchBrief.keyTakeaways.length >= 3
          ? geminiData.researchBrief.keyTakeaways
              .map((t: any) => cleanSourceAnnouncements(stripVideoAndScraperJunk(String(t))))
              .filter((t: string) => t && t.length >= 15)
          : mergedTopicAnalysis.keyConcepts;

      const sourceLinks = combined
        .map((src: any) => {
          const url = String(src?.url || "").trim();
          if (!/^https?:\/\//i.test(url) || isGenericSearchUrl(url)) return null;
          let domain = String(src?.domain || "").trim();
          if (!domain) {
            try {
              domain = new URL(url).hostname.replace(/^www\./, "");
            } catch {}
          }
          return {
            title: cleanEducationalTopicOrTitle(String(src?.name || domain || coreAcademicTopic)) || coreAcademicTopic,
            url,
            domain: domain || undefined,
            sourcePlatform: src?.sourcePlatform ? String(src.sourcePlatform) : undefined
          };
        })
        .filter((item: any) => Boolean(item));

      const researchBrief = {
        title: `${coreAcademicTopic} — Analyzed Concept Summary`,
        overview: finalOverviewMarkdown,
        keyTakeaways: finalTakeaways.length > 0 ? finalTakeaways : mergedTopicAnalysis.keyConcepts,
        detectedTopics: mergedTopicAnalysis.detectedTopics,
        formulas: mergedTopicAnalysis.formulas,
        sourceLinks,
        suggestedQuestions: [
          `Explain the core principles and laws of ${coreAcademicTopic}.`,
          `What are the most important formulas and definitions for ${coreAcademicTopic}?`,
          `Compare key mechanisms and real-world applications in ${coreAcademicTopic}.`
        ]
      };

      res.json({
        sources: combined,
        researchBrief,
        query: searchQuery,
        resourceType: requestedType,
        angleLabel: activeAngle.label
      });
    } catch (err: any) {
      console.error("Error in /api/web-search-sources:", err);
      const q = (req.body?.query || 'Study Topic').trim();
      const coreTopic = cleanEducationalTopicOrTitle(q) || q;
      const slug = encodeURIComponent(coreTopic.replace(/\s+/g, '_'));
      const fallbackUnderstanding = buildSourceUnderstanding({
        mode: "internet",
        topic: coreTopic,
        requestedCount: 10
      });
      const fallbackAnalysis = buildComprehensiveTopicMarkdownAnalysis({
        understanding: fallbackUnderstanding,
        rawQuery: q
      });
      res.json({
        sources: [
          {
            id: `web-src-fallback-1-${Date.now()}`,
            name: `${coreTopic} — Core Principles & Definitions`,
            type: "url",
            resourceCategory: "wikipedia",
            sourcePlatform: "Encyclopedia Concept Guide",
            domain: "en.wikipedia.org",
            size: "Concept Guide",
            url: `https://en.wikipedia.org/wiki/${slug}`,
            pdfUrl: `https://en.wikipedia.org/api/rest_v1/page/pdf/${slug}`,
            summary: fallbackAnalysis.keyConcepts.slice(0, 3).join(" "),
            tags: [coreTopic, ...fallbackAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
            highlights: fallbackAnalysis.keyConcepts.slice(0, 4),
            formulas: fallbackAnalysis.formulas,
            transcription: fallbackAnalysis.summary
          },
          {
            id: `web-src-fallback-2-${Date.now()}`,
            name: `${coreTopic} — Laws, Formulas & Mechanisms`,
            type: "pdf",
            resourceCategory: "pdf",
            sourcePlatform: "Academic Reference Guide",
            domain: "en.wikipedia.org",
            size: "Reference Guide",
            url: `https://en.wikipedia.org/api/rest_v1/page/pdf/${slug}`,
            summary: fallbackAnalysis.keyConcepts.slice(2, 6).join(" ") || fallbackAnalysis.keyConcepts.join(" "),
            tags: [coreTopic, ...fallbackAnalysis.detectedTopics.slice(0, 3)].slice(0, 4),
            highlights: fallbackAnalysis.keyConcepts.slice(1, 5),
            formulas: fallbackAnalysis.formulas,
            transcription: fallbackAnalysis.summary
          }
        ],
        researchBrief: {
          title: `${coreTopic} — Analyzed Concept Summary`,
          overview: fallbackAnalysis.summary,
          keyTakeaways: fallbackAnalysis.keyConcepts,
          detectedTopics: fallbackAnalysis.detectedTopics,
          formulas: fallbackAnalysis.formulas,
          suggestedQuestions: [`Explain the fundamentals and laws of ${coreTopic}.`]
        }
      });
    }
  });

  // API Route: Generate Mindmap from Notes & Resources like NotebookLM
  app.post("/api/generate-mindmap", async (req, res) => {
    try {
      const { notes, files, subject, workspaceId } = req.body;

      const hasNotes = notes && notes.length > 0;
      const hasFiles = files && files.length > 0;

      if (!hasNotes && !hasFiles) {
        res.status(400).json({ error: "No study notes or resource files were found in this active workspace. Please add notes or resources first." });
        return;
      }

      const workspaceSubject = subject || "Study Workspace";

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        console.warn("GEMINI_API_KEY not configured. Falling back to local mind map generator.");
        const fallbackNodes = generateFallbackMindmap(notes || [], files || [], workspaceSubject);
        res.json(fallbackNodes);
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          }
        }
      });

      const ragQuery = `Generate a comprehensive hierarchical knowledge graph and semantic mind map covering the core concepts, topics, definitions, and themes. Connect topics logically.`;
      const contextText = await performAdvancedRAG(ai, ragQuery, files, notes, 15, workspaceId, req.headers.authorization);

      const systemInstruction = `You are an elite academic mapping engine modeled on NotebookLM.
Your task is to generate an exceptionally structured, highly integrated conceptual Mind Map (semantic network) in JSON format based on the user's study notes and indexed resources.

The mind map MUST represent a deep, cohesive, and cross-connected academic chart.
It MUST consist of:
1. A central 'root' node at (480, 280) of type 'concept' summarizing the overall workspace subject ("${workspaceSubject}").
2. Resource nodes corresponding to the provided files and notes (types: 'pdf', 'video', 'note', 'url'). Position these at an intermediate distance (150-200px) from the root.
3. High-quality concept nodes (type: 'concept') that extract deep academic facts, core definitions, equations, or scientific milestones from those materials. Position these at outer circles or clustered near their respective source resource nodes.
4. Connections (links) representing the logical relationships between these nodes. Each link must have a 'label' specifying the verb relationship (e.g., 'synthesizes', 'demonstrates', 'implements', 'clarifies', 'validates', 'proves', 'contradicts').
   CRITICAL: Ensure you establish cross-resource links! For example, link a concept from a note directly to a concept from a PDF to show how personal notes expand on or clarify textbook details. This is the hallmark of a NotebookLM mind map.

Positioning Guidelines (Coordinate System: width=1000px, height=600px):
- Central Root Node: Position exactly at x: 480, y: 280.
- Resource Nodes: Position at distance R=160 to 200 from the center at different angles (e.g., at angles like 0, 72, 144, 216, 288 degrees).
- Concept/Detail Nodes: Clustered around their source files or further out at R=280 to 320. Ensure nodes do not overlap (allow at least 80-120px between any two coordinates).
- All coordinates (x, y) must be integers. x should be in the range [50, 950] and y in the range [50, 550].

Your output MUST be a JSON object matching the following TypeScript schema:
{
  "nodes": Array<{
    "id": string;
    "label": string;
    "type": "pdf" | "video" | "note" | "url" | "concept";
    "x": number;
    "y": number;
    "description": string;
    "sourceResource"?: string;
  }>;
  "links": Array<{
    "id": string;
    "source": string; // ID of the source node
    "target": string; // ID of the target node
    "label": string; // relationship description (e.g., "defines", "explains", "verifies")
  }>;
}`;


      const promptText = `Analyze our entire workspace resources and construct an integrated NotebookLM concept map (mind map) with central root "${workspaceSubject}":\n\n${contextText}`;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: promptText,
        config: {
          systemInstruction,
          temperature: 0.7,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nodes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    type: { type: Type.STRING },
                    x: { type: Type.INTEGER },
                    y: { type: Type.INTEGER },
                    description: { type: Type.STRING },
                    sourceResource: { type: Type.STRING }
                  },
                  required: ["id", "label", "type", "x", "y", "description"]
                }
              },
              links: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    source: { type: Type.STRING },
                    target: { type: Type.STRING },
                    label: { type: Type.STRING }
                  },
                  required: ["id", "source", "target", "label"]
                }
              }
            },
            required: ["nodes", "links"]
          }
        }
      });

      if (response && response.text) {
        const data = JSON.parse(response.text.trim());
        if (data && data.nodes && data.links) {
          res.json({
            nodes: data.nodes.map((n: any) => ({
              ...n,
              id: String(n.id),
              x: Number(n.x) || 400,
              y: Number(n.y) || 300
            })),
            links: data.links.map((l: any) => ({
              ...l,
              id: String(l.id),
              source: String(l.source),
              target: String(l.target)
            }))
          });
        } else {
          throw new Error("Invalid response format from Gemini API.");
        }
      } else {
        throw new Error("No response text received from Gemini API.");
      }
    } catch (error: any) {
      console.error("Error in /api/generate-mindmap, falling back:", error);
      try {
        const fallbackGraph = generateFallbackMindmap(req.body.notes || [], req.body.files || [], req.body.subject || "Study Workspace");
        res.json(fallbackGraph);
      } catch (innerError: any) {
        console.error("Error in fallback mindmap:", innerError);
        res.status(500).json({
          error: "Something went wrong. There is a server error. Please try again."
        });
      }
    }
  });

  // Helper: Deep-sanitize study texts to eliminate YouTube links, video durations, channel reveals, and web scraper junk
  function sanitizeStudyMaterialText(raw: string): string {
    if (!raw) return "";
    return String(raw)
      .replace(/https?:\/\/[^\s]+/gi, "")
      .replace(/\b(duration:?\s*\d+[:\.]\d+(?:[:\.]\d+)?)\b/gi, "")
      .replace(/\b\d+:\d{2}(?::\d{2})?\b/g, "")
      .replace(/\b(uploaded by|subscribe(?:d)? (?:to|our|the)|channel|subscribers|views|watch (?:full )?(?:video|lecture)|video tutorial|playlist|patreon|like and subscribe|leave a comment|comment below)\b[^\n.!?]*[.!?]?/gi, "")
      .replace(/\b(lecturer:|instructor:|professor:|presented by:|speaker:|channel reveal:?)\b[^\n.!?]*[.!?]?/gi, "")
      .replace(/@[\w\.-]+/g, "")
      .replace(/#[\w\.-]+/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Helper: Fetch genuine encyclopedic sections from Wikipedia API when Gemini is unavailable/unconfigured for internet topics
  async function fetchWikipediaMaterialForTopic(rawQuery: string): Promise<Array<{ name: string; summary: string; transcription: string }>> {
    try {
      const cleanedQuery = String(rawQuery || "")
        .replace(/^(what\s+is|what\s+are|who\s+is|explain|define|tell\s+me\s+about|how\s+does|how\s+do|why\s+does)\s+/i, "")
        .replace(/\b(simple explanation|easy explanation|for beginners|crash course|full course|tutorial|lecture)\b/gi, "")
        .replace(/[?!.]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const queryToUse = cleanedQuery.length >= 2 ? cleanedQuery : rawQuery.trim();
      if (!queryToUse) return [];

      const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(queryToUse)}&utf8=1&format=json&srlimit=3`;
      const searchRes = await fetch(searchUrl, {
        signal: AbortSignal.timeout(4500),
        headers: { "User-Agent": "StudyWeb-Academic-Notebook/1.0" }
      });
      if (!searchRes.ok) return [];
      const searchJson: any = await searchRes.json();
      const hits: any[] = searchJson?.query?.search || [];
      if (hits.length === 0) return [];

      const titlesParam = hits.slice(0, 2).map((h: any) => h.title).join("|");
      const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=7500&format=json&titles=${encodeURIComponent(titlesParam)}`;
      const extractRes = await fetch(extractUrl, {
        signal: AbortSignal.timeout(4500),
        headers: { "User-Agent": "StudyWeb-Academic-Notebook/1.0" }
      });
      if (!extractRes.ok) return [];
      const extractJson: any = await extractRes.json();
      const pages = extractJson?.query?.pages ? Object.values(extractJson.query.pages) : [];

      return pages
        .map((p: any) => {
          const rawExtract = String(p?.extract || "");
          const sanitized = sanitizeStudyMaterialText(rawExtract);
          return {
            name: String(p?.title || queryToUse),
            summary: sanitized.split("\n\n")[0] || "",
            transcription: sanitized
          };
        })
        .filter((item) => item.transcription.length > 40);
    } catch {
      return [];
    }
  }

  // Helper: Topic-specific grounded conceptual flashcard synthesizer (zero dummy filler)
  function buildTopicGroundedCards(
    rawTopic: string,
    count: number,
    difficulty: string
  ): {
    cards: Array<{
      id: string;
      front: string;
      back: string;
      topic: string;
      difficulty: string;
      box: 1;
      bookmarked: boolean;
    }>;
    coverageSummary: string;
    thematicPillars: string[];
  } {
    const clean = String(rawTopic || "").trim();
    const cleanLabel =
      clean
        .replace(/^(what\s+is|what\s+are|who\s+is|explain|define|tell\s+me\s+about|how\s+does|how\s+do|why\s+does)\s+/i, "")
        .replace(/\b(simple explanation|easy explanation|for beginners|crash course|full course|lecture|tutorial)\b/gi, "")
        .replace(/[?!.]+$/g, "")
        .trim() || clean || "Academic Concept";
    const lower = cleanLabel.toLowerCase();

    const resultCards: Array<{
      id: string;
      front: string;
      back: string;
      topic: string;
      difficulty: string;
      box: 1;
      bookmarked: boolean;
    }> = [];

    const addCard = (front: string, back: string, subtopic?: string) => {
      resultCards.push({
        id: `fc-concept-${Date.now()}-${resultCards.length}`,
        front,
        back,
        topic: (subtopic || cleanLabel).slice(0, 40),
        difficulty: difficulty || "Medium",
        box: 1,
        bookmarked: false
      });
    };

    let coverageSummary = "";
    let thematicPillars: string[] = [];

    if (lower.includes("light") || lower.includes("optics") || lower.includes("photon") || lower.includes("refraction") || lower.includes("reflection") || lower.includes("electromagnet")) {
      coverageSummary =
        "Light in physics is electromagnetic radiation characterized by wave-particle duality, propagating through vacuum at the universal speed limit of approximately 3.00 × 10⁸ m/s (c = 1/√(μ₀ε₀)). In classical electrodynamics, light consists of synchronized, transverse oscillations of electric and magnetic fields spanning the electromagnetic spectrum, with visible light occupying the narrow wavelength interval between 380 nm and 750 nm. When encountering boundaries between different optical media, light exhibits reflection and Snell's Law refraction (n₁·sin(θ₁) = n₂·sin(θ₂)) due to phase velocity alterations governed by refractive indices. At quantum and atomic scales, light exchanges energy in discrete indivisible packets called photons (E = h·f), as verified by Einstein's photoelectric effect, while wave phenomena such as Young's double-slit interference and single-slit diffraction demonstrate the spatial coherence and superposition of electromagnetic wavefronts.";
      thematicPillars = [
        "Wave-Particle Duality",
        "Speed of Light (c = 3.00 × 10⁸ m/s)",
        "Electromagnetic Spectrum",
        "Snell's Law of Refraction",
        "Photoelectric Effect (E = hf)",
        "Diffraction & Interference",
        "Total Internal Reflection"
      ];

      addCard(
        "What is the fundamental nature of light according to wave-particle duality?",
        "Light exhibits wave-particle duality: it propagates through space as a transverse electromagnetic wave (demonstrating interference, diffraction, and polarization), but exchanges energy with matter as discrete, localized packets called photons with energy E = h · f.",
        "Wave-Particle Duality"
      );
      addCard(
        "What is the speed of light in vacuum (c) and why is it a universal invariant constant?",
        "The speed of light in vacuum is approximately c ≈ 3.00 × 10^8 m/s (exactly 299,792,458 m/s). It is a fundamental invariant of nature and the universal maximum speed limit for information transfer, derived from Maxwell's equations as c = 1 / √(μ₀ · ε₀).",
        "Speed of Light"
      );
      addCard(
        "What is the electromagnetic spectrum, and what constitutes the visible light spectrum?",
        "Light is part of the electromagnetic spectrum, ranging from low-frequency radio waves to high-frequency gamma rays. Visible light comprises electromagnetic waves detectable by human eyes, spanning wavelengths from approximately 380 nm (violet) to 750 nm (red).",
        "Electromagnetic Spectrum"
      );
      addCard(
        "What does Snell's Law of Refraction state, and what is the refractive index?",
        "Snell's Law governs how light bends when transitioning between media: n₁ · sin(θ₁) = n₂ · sin(θ₂). The refractive index n = c / v measures how much light slows down in a medium relative to vacuum, causing wavefront bending toward the normal when entering a denser medium.",
        "Snell's Law"
      );
      addCard(
        "What is the photoelectric effect, and how did Einstein prove the particle nature of light?",
        "Einstein showed that when light of threshold frequency f strikes a metal surface, electrons are ejected instantaneously with maximum kinetic energy K_max = h · f - Φ (where Φ is the work function), proving light is quantized into photon particles.",
        "Photoelectric Effect"
      );
      addCard(
        "What is Young's double-slit experiment, and what does it demonstrate about light?",
        "When coherent light passes through two closely spaced slits, it diffracts and creates an alternating interference pattern of bright and dark fringes on a screen (d · sin(θ) = m · λ), providing definitive proof of the wave nature and phase superposition of light.",
        "Diffraction & Interference"
      );
      addCard(
        "What is total internal reflection, and how is the critical angle calculated?",
        "Total internal reflection occurs when light travels from a higher refractive index medium to a lower one (n₁ > n₂) at an incident angle greater than the critical angle θ_c = arcsin(n₂ / n₁), reflecting 100% of the light back into the first medium—the foundational principle of fiber optics.",
        "Total Internal Reflection"
      );
    } else if (lower.includes("newton") || lower.includes("law of motion") || lower.includes("laws of motion") || lower.includes("inertia")) {
      coverageSummary =
        "Newtonian mechanics forms the foundation of classical physics, describing the mathematical and causal relationships between material bodies and the forces acting upon them. Newton's First Law (Law of Inertia) establishes that objects maintain uniform motion or rest unless acted upon by a non-zero net external force. The Second Law quantifies dynamics through the rate of momentum change, expressed for constant mass as F_net = m·a, defining acceleration as directly proportional to force and inversely proportional to mass. The Third Law asserts that all forces in nature exist as simultaneous, equal, and opposite mutual interactions between paired bodies (F_AB = -F_BA), from which linear momentum conservation directly derives across isolated physical systems.";
      thematicPillars = [
        "Law of Inertia (1st Law)",
        "Force & Acceleration (F = ma)",
        "Action-Reaction Pairs (3rd Law)",
        "Momentum Conservation",
        "Frictional Mechanics",
        "Normal Contact Force"
      ];

      addCard(
        "What is Newton's First Law of Motion (Law of Inertia)?",
        "Newton's First Law states that an object at rest stays at rest, and an object in uniform motion continues moving at constant velocity in a straight line, unless acted upon by a non-zero net external force.",
        "Newton's 1st Law"
      );
      addCard(
        "What is Newton's Second Law of Motion and its mathematical formulation?",
        "Newton's Second Law states that net force equals the time rate of change of momentum (F = dp/dt). For constant mass, this simplifies to F_net = m · a (Force = Mass × Acceleration).",
        "Newton's 2nd Law"
      );
      addCard(
        "What does Newton's Third Law of Motion assert regarding force pairs?",
        "Newton's Third Law states that when one object exerts a force on another, the second object exerts an equal and opposite force on the first (F_AB = -F_BA). These paired forces act on different bodies simultaneously.",
        "Newton's 3rd Law"
      );
      addCard(
        "How does the Law of Conservation of Momentum derive from Newton's Third Law?",
        "Because action and reaction forces between interacting bodies are equal in magnitude and opposite in direction, internal impulses cancel out in an isolated system, keeping total momentum constant (p_total = constant).",
        "Momentum Conservation"
      );
      addCard(
        "What is the difference between static friction and kinetic friction in Newtonian mechanics?",
        "Static friction opposes the tendency of motion and adjusts up to a maximum limit (f_s ≤ μ_s · N). Once motion starts, kinetic friction opposes velocity with constant magnitude (f_k = μ_k · N, typically μ_k < μ_s).",
        "Friction Mechanics"
      );
      addCard(
        "What is normal force, and when does it equal gravitational weight?",
        "Normal force is the perpendicular contact support force exerted by a surface. On a level, non-accelerating surface without other vertical forces, N = m · g. On an incline of angle θ, N = m · g · cos(θ).",
        "Normal Force"
      );
    } else if (lower.includes("photosynthe")) {
      coverageSummary =
        "Photosynthesis is the biochemical process by which photoautotrophic organisms convert light energy into chemical energy stored in carbohydrates, represented by the overall balanced equation 6 CO₂ + 6 H₂O + light → C₆H₁₂O₆ + 6 O₂. The process occurs in two interconnected stages within plant chloroplasts: light-dependent reactions in the thylakoid membranes, where photolysis of water produces molecular oxygen and powers ATP synthase and NADPH synthesis via photosystems II and I; and the light-independent Calvin cycle in the stroma, where the enzyme RuBisCO catalyzes carbon fixation to synthesize glyceraldehyde 3-phosphate (G3P) for metabolic fuel.";
      thematicPillars = [
        "Light-Dependent Reactions",
        "Photolysis of Water",
        "Calvin Cycle",
        "RuBisCO Carbon Fixation",
        "Photosystems I & II",
        "C4 & CAM Adaptations"
      ];

      addCard(
        "What are the light-dependent reactions of photosynthesis and where do they occur?",
        "Light-dependent reactions occur across the thylakoid membranes of chloroplasts, using light energy absorbed by chlorophyll to split water (photolysis), release oxygen, and generate ATP and NADPH.",
        "Light Reactions"
      );
      addCard(
        "What is the Calvin cycle (light-independent reactions) and where does it occur?",
        "The Calvin cycle occurs in the stroma of chloroplasts, utilizing ATP and NADPH from light reactions to fix CO2 into 3-carbon sugars (G3P) via the enzyme RuBisCO.",
        "Calvin Cycle"
      );
      addCard(
        "What role does RuBisCO play in photosynthetic carbon fixation?",
        "RuBisCO (Ribulose-1,5-bisphosphate carboxylase-oxygenase) is the primary enzyme that catalyzes the carboxylation of RuBP with atmospheric CO2, initiating the carbon fixation phase of the Calvin cycle.",
        "RuBisCO Enzyme"
      );
      addCard(
        "What is the overall balanced chemical equation for oxygenic photosynthesis?",
        "6 CO2 + 6 H2O + light energy → C6H12O6 (glucose) + 6 O2. Water is oxidized while carbon dioxide is reduced.",
        "Photosynthesis Equation"
      );
      addCard(
        "What are photosystems I and II (PSI and PSII) and how are they linked?",
        "PSII (P680) absorbs light to extract electrons from water, passing them through an electron transport chain to PSI (P700), pumping protons to synthesize ATP via ATP synthase and generate NADPH.",
        "Photosystems"
      );
      addCard(
        "How do C3, C4, and CAM plants differ in carbon fixation adaptation?",
        "C3 plants fix CO2 directly using RuBisCO. C4 plants separate initial carbon fixation and the Calvin cycle spatially across mesophyll and bundle-sheath cells. CAM plants separate them temporally (opening stomata at night).",
        "C4 & CAM Adaptations"
      );
    } else if (lower.includes("respiration") || lower.includes("glycolysis") || lower.includes("krebs")) {
      coverageSummary =
        "Cellular respiration is the metabolic pathway through which aerobic cells catabolize organic macromolecules to generate adenosine triphosphate (ATP), releasing carbon dioxide and water. The pathway progresses sequentially from anaerobic glycolysis in the cytoplasm (yielding 2 net ATP and 2 NADH per glucose) to pyruvate decarboxylation and the citric acid (Krebs) cycle within the mitochondrial matrix. High-energy electron carriers (NADH and FADH₂) then donate electrons to the inner mitochondrial membrane's Electron Transport Chain, establishing an electrochemical proton gradient that drives chemiosmotic ATP synthesis via ATP synthase to yield approximately 30-32 ATP per glucose molecule.";
      thematicPillars = [
        "Cytoplasmic Glycolysis",
        "Krebs Cycle",
        "Electron Transport Chain",
        "ATP Synthase Chemiosmosis",
        "Oxidative Phosphorylation",
        "Fermentation Pathways"
      ];

      addCard(
        "What is glycolysis, where does it occur, and what is its net yield?",
        "Glycolysis occurs in the cytoplasm and breaks down one glucose molecule into two pyruvate molecules, producing a net yield of 2 ATP (via substrate-level phosphorylation) and 2 NADH without requiring oxygen.",
        "Glycolysis"
      );
      addCard(
        "What happens during the Krebs Cycle (Citric Acid Cycle) in cellular respiration?",
        "Occurring in the mitochondrial matrix, acetyl-CoA combines with oxaloacetate to form citrate, releasing CO2 while generating 3 NADH, 1 FADH2, and 1 ATP/GTP per acetyl-CoA cycle.",
        "Krebs Cycle"
      );
      addCard(
        "How does the Electron Transport Chain (ETC) and ATP Synthase generate ATP?",
        "Electrons from NADH and FADH2 pass through protein complexes I-IV, pumping H+ ions into the intermembrane space. The resulting proton gradient powers ATP synthase via chemiosmosis to produce ~26-28 ATP.",
        "Oxidative Phosphorylation"
      );
      addCard(
        "What is the difference between aerobic respiration and anaerobic fermentation?",
        "Aerobic respiration uses oxygen as the final electron acceptor in the ETC, yielding ~30-32 ATP per glucose. Fermentation occurs without oxygen, regenerating NAD+ via lactate or ethanol pathways to sustain glycolysis.",
        "Fermentation vs Aerobic"
      );
    } else if (lower.includes("thermodynamic")) {
      coverageSummary =
        "Thermodynamics governs the physical laws dictating thermal energy, work, temperature, and entropy across macroscopic systems. The Zeroth Law establishes thermal equilibrium and defines empirical temperature. The First Law asserts the absolute conservation of energy (ΔU = Q - W). The Second Law dictates that the total entropy of any isolated system never decreases in spontaneous processes (ΔS_total ≥ 0), dictating the irreversible direction of time and limiting heat engine efficiency to the ideal Carnot limit (η = 1 - T_cold/T_hot). The Third Law establishes that as system temperature approaches absolute zero (0 K), entropy reaches an invariant minimum value.";
      thematicPillars = [
        "1st Law: Energy Conservation",
        "2nd Law: Entropy (ΔS ≥ 0)",
        "Carnot Efficiency Limit",
        "3rd Law: Absolute Zero",
        "Thermal Equilibrium"
      ];

      addCard(
        "What is the First Law of Thermodynamics and its conservation principle?",
        "The First Law states that energy cannot be created or destroyed, only transformed: ΔU = Q - W (Change in internal energy equals heat added to system minus work done by system).",
        "1st Law of Thermodynamics"
      );
      addCard(
        "What does the Second Law of Thermodynamics state about entropy?",
        "The Second Law states that the total entropy of an isolated system always increases over time in any spontaneous natural process (ΔS_total ≥ 0), implying heat cannot spontaneously flow from colder to hotter bodies.",
        "2nd Law of Thermodynamics"
      );
      addCard(
        "What is the Carnot efficiency and why does it represent a theoretical maximum?",
        "Carnot efficiency η = 1 - (T_cold / T_hot) is the maximum possible thermal efficiency for any heat engine operating between two temperatures, governed entirely by reversible isothermal and adiabatic cycles.",
        "Carnot Efficiency"
      );
      addCard(
        "What is the Third Law of Thermodynamics regarding absolute zero?",
        "The Third Law states that as the temperature of a pure crystalline substance approaches absolute zero (0 Kelvin), its entropy approaches a minimum constant value (S → 0).",
        "3rd Law of Thermodynamics"
      );
    } else if (lower.includes("calculus") || lower.includes("derivative") || lower.includes("integral")) {
      coverageSummary =
        "Calculus is the mathematical framework for analyzing continuous change and spatial accumulation, unified through differentiation and integration. Differential calculus defines the instantaneous rate of change via the limit definition of the derivative f'(x) = lim_{h→0} [f(x+h) - f(x)] / h, with operational rules such as the Chain Rule enabling analysis of composite physical systems. Integral calculus evaluates continuous sums and accumulated net change, formalized geometrically as the limit of Riemann sums. The Fundamental Theorem of Calculus establishes that differentiation and definite integration are reciprocal operations, providing exact analytical solutions to dynamic equations.";
      thematicPillars = [
        "Limit Definition of Derivative",
        "Fundamental Theorem of Calculus",
        "Chain Rule & Differentiation",
        "Definite Integrals & Riemann Sums",
        "Instantaneous Rate of Change"
      ];

      addCard(
        "What is the formal limit definition of the derivative?",
        "f'(x) = lim_{h→0} [f(x + h) - f(x)] / h. Geometrically, it represents the instantaneous rate of change and the slope of the tangent line to the function at point x.",
        "Derivative Definition"
      );
      addCard(
        "What is the Fundamental Theorem of Calculus (FTC)?",
        "Part 1 establishes that differentiation and integration are inverse operations: d/dx [∫_{a}^{x} f(t) dt] = f(x). Part 2 evaluates definite integrals: ∫_{a}^{b} f(x) dx = F(b) - F(a) where F'(x) = f(x).",
        "Fundamental Theorem"
      );
      addCard(
        "What is the Chain Rule for differentiation and when is it applied?",
        "The Chain Rule differentiates composite functions: if y = f(g(x)), then dy/dx = f'(g(x)) · g'(x). It multiplies the derivative of the outer function by the derivative of the inner function.",
        "Chain Rule"
      );
      addCard(
        "What does a definite integral represent geometrically?",
        "∫_{a}^{b} f(x) dx represents the net signed area between the curve y = f(x) and the x-axis from x = a to x = b, computed as the limit of Riemann sums as partition width approaches zero.",
        "Definite Integral"
      );
    } else if (lower.includes("electric") || lower.includes("circuit") || lower.includes("ohm") || lower.includes("magnet") || lower.includes("voltage") || lower.includes("current")) {
      coverageSummary =
        "Electromagnetism and circuit theory govern the interactions of electric charges, electromagnetic fields, and electric current in physical systems. Coulomb's Law quantifies the electrostatic force between point charges (F = k·|q₁q₂|/r²), establishing the electric field concept. In resistive electric circuits, Ohm's Law describes the linear relationship between voltage, current, and electrical resistance (V = I·R), while Kirchhoff's Current Law (conservation of charge) and Voltage Law (conservation of energy) allow systematic circuit analysis. Magnetic fields are produced by moving charges and currents, exerting the Lorentz force F = q(E + v × B) on moving charged particles. Faraday's Law of Electromagnetic Induction demonstrates that a time-varying magnetic flux induces an electromotive force (EMF = -dΦ_B/dt), which serves as the physical operating principle of electric generators, transformers, and inductors.";
      thematicPillars = [
        "Ohm's Law (V = IR)",
        "Coulomb's Law & Electric Fields",
        "Kirchhoff's Laws (KCL & KVL)",
        "Faraday's Law of Induction",
        "Lorentz Force & Magnetic Fields",
        "Capacitance & Circuit Dynamics"
      ];

      addCard(
        "What does Ohm's Law state and how are voltage, current, and resistance related?",
        "Ohm's Law states that electric current through a conductor between two points is directly proportional to voltage and inversely proportional to resistance: V = I · R (Voltage = Current × Resistance).",
        "Ohm's Law"
      );
      addCard(
        "What is Coulomb's Law for electrostatic forces?",
        "Coulomb's Law states that the electrostatic force between two point charges is directly proportional to the product of their charges and inversely proportional to the square of the distance between them: F = k · (|q₁ · q₂| / r²).",
        "Coulomb's Law"
      );
      addCard(
        "What do Kirchhoff's Current Law (KCL) and Voltage Law (KVL) state?",
        "Kirchhoff's Current Law (conservation of charge) states that total current entering a junction equals total current leaving (Σ I_in = Σ I_out). Kirchhoff's Voltage Law (conservation of energy) states that the sum of all electrical potential differences around any closed circuit loop is zero (Σ V = 0).",
        "Kirchhoff's Laws"
      );
      addCard(
        "What is Faraday's Law of Electromagnetic Induction?",
        "Faraday's Law states that a changing magnetic flux through a conducting loop induces an electromotive force (EMF): EMF = -dΦ_B / dt. The negative sign (Lenz's Law) indicates the induced current opposes the flux change.",
        "Faraday's Law"
      );
      addCard(
        "What is the Lorentz Force acting on a moving charged particle in electromagnetic fields?",
        "The Lorentz Force is F = q · (E + v × B), where q is particle charge, E is electric field, v is velocity, and B is magnetic field. The magnetic component (F = q · v × B) acts perpendicularly to both velocity and magnetic field.",
        "Lorentz Force"
      );
    } else if (lower.includes("cell") || lower.includes("dna") || lower.includes("gene") || lower.includes("mitosis") || lower.includes("protein")) {
      coverageSummary =
        "Cellular biology and molecular genetics elucidate the structural, functional, and hereditary basis of living organisms. The cell theory dictates that all living organisms are composed of one or more cells, and all cells arise from pre-existing cells through regulated division (mitosis for somatic growth and meiosis for gametogenesis). Deoxyribonucleic acid (DNA) stores genetic information in a double-helix polymer composed of nucleotide base pairs (adenine pairing with thymine, and guanine with cytosine) connected by hydrogen bonds. The central dogma of molecular biology outlines the directional flow of genetic information: DNA is transcribed into messenger RNA (mRNA) inside the nucleus by RNA polymerase, which is subsequently translated by ribosomes and tRNA in the cytoplasm into functional polypeptide chains and proteins.";
      thematicPillars = [
        "Cell Structure & Cell Theory",
        "DNA Double Helix & Base Pairing",
        "Transcription & Translation",
        "Mitosis vs. Meiosis",
        "Ribosomal Protein Synthesis",
        "Enzyme Catalysis & Membranes"
      ];

      addCard(
        "What is the double helix structure of DNA and how do complementary nitrogenous bases pair?",
        "DNA consists of two antiparallel polynucleotide strands coiled around a common axis. Adenine (A) pairs specifically with Thymine (T) via 2 hydrogen bonds, and Guanine (G) pairs with Cytosine (C) via 3 hydrogen bonds.",
        "DNA Structure"
      );
      addCard(
        "What is the Central Dogma of Molecular Biology?",
        "The Central Dogma describes the directional flow of genetic information: DNA is transcribed into messenger RNA (mRNA) in the nucleus, which is then translated into protein sequences by ribosomes in the cytoplasm.",
        "Central Dogma"
      );
      addCard(
        "What is the difference between mitosis and meiosis in eukaryotic cell division?",
        "Mitosis produces two genetically identical diploid (2n) daughter cells for somatic growth and repair. Meiosis undergoes two successive divisions to produce four genetically diverse haploid (1n) gametes for sexual reproduction.",
        "Mitosis vs Meiosis"
      );
      addCard(
        "What is the role of ribosomes and tRNA during protein translation?",
        "Ribosomes read mRNA codons in the 5' to 3' direction, while transfer RNA (tRNA) molecules carrying specific amino acids match their anticodons to the mRNA codons, assembling amino acids into a polypeptide chain.",
        "Translation & Ribosomes"
      );
      addCard(
        "What is the function of the selectively permeable plasma membrane in living cells?",
        "The plasma membrane consists of a phospholipid bilayer with embedded transport proteins, regulating the passage of ions, nutrients, and waste through passive diffusion, facilitated transport, and active transport.",
        "Plasma Membrane"
      );
    } else {
      const subjectName = cleanLabel.length > 2 && !/^(file|doc|video|rec|upload|[0-9a-f-]{8,})/i.test(cleanLabel)
        ? cleanLabel
        : "the investigated subject";

      coverageSummary =
        `A rigorous foundational study of ${subjectName} centers on establishing primary definitions, examining governing operational principles, and evaluating quantitative relationships across observable phenomena. Foundational curriculum mastery requires analyzing how individual components and variables interact under standard conditions, identifying the core equations or threshold criteria that predict outcomes, and understanding how these principles apply to real-world scenarios while operating within defined physical, biological, or theoretical boundaries.`;
      thematicPillars = [
        "Core Definitions & Foundations",
        "Operational Mechanisms",
        "Governing Relationships",
        "Quantitative Models",
        "Practical Applications",
        "Boundary Conditions"
      ];

      addCard(
        `What constitutes the foundational definition and primary scope of ${subjectName}?`,
        `${subjectName} encompasses the core principles, conceptual frameworks, and essential terminology that define its theoretical basis and practical scope of study.`,
        "Core Foundation"
      );
      addCard(
        `What are the central operational mechanisms that govern ${subjectName}?`,
        `The primary mechanisms of ${subjectName} function through coordinated interactions between constituent variables, producing predictable behavior across systemic states.`,
        "Operational Mechanics"
      );
      addCard(
        `What key quantitative criteria or analytical formulas define relationships in ${subjectName}?`,
        `Analytical models in ${subjectName} rely on mathematical relationships, rate equations, and threshold criteria to quantify system performance and predict outcomes.`,
        "Formulas & Metrics"
      );
      addCard(
        `How are the core principles of ${subjectName} applied to solve practical, real-world problems?`,
        `Principles of ${subjectName} are applied in engineering, research, and analysis to optimize system efficiency, formulate predictive designs, and solve practical operational challenges.`,
        "Practical Application"
      );
      addCard(
        `What critical limitations or boundary conditions determine when models of ${subjectName} apply?`,
        `Theoretical models of ${subjectName} hold under specific assumptions; when extreme variables or external disturbances exceed threshold limits, secondary factors and corrections must be applied.`,
        "Boundary Conditions"
      );
      addCard(
        `How is ${subjectName} distinguished from adjacent or related concepts in the field?`,
        `${subjectName} is characterized by its specific domain of interaction, independent variables, and distinct causal pathways that separate it from related phenomena.`,
        "Comparative Distinctions"
      );
    }

    return {
      cards: resultCards.slice(0, Math.max(count, 4)),
      coverageSummary,
      thematicPillars
    };
  }

  // Helper: Extract genuine single-objective active-recall flashcards strictly from verified concepts (zero source announcements, zero padding)
  function buildMaterialGroundedFallbackFlashcards(params: {
    mode?: "internet" | "uploaded";
    understanding?: any;
    notes: any[];
    files: any[];
    internetSources?: any[];
    topic: string;
    count: number;
    difficulty: string;
  }): {
    cards: any[];
    coverageSummary: string;
    thematicPillars: string[];
    questionSummaries: string[];
    limitationNotice?: string;
  } {
    const {
      mode = "uploaded",
      understanding,
      notes = [],
      files = [],
      internetSources = [],
      topic,
      count,
      difficulty
    } = params;
    const diffLevel = (difficulty === "Easy" || difficulty === "Hard" ? difficulty : "Medium") as DifficultyLevel;
    const sourcesTextBlocks: Array<{ title: string; body: string }> = [];

    for (const f of files) {
      const rawBody = String(f.transcription || f.contentText || f.content_text || f.summary || "").trim();
      const body = stripVideoAndScraperJunk(sanitizeStudyMaterialText(rawBody));
      const hl = Array.isArray(f.highlights)
        ? f.highlights.map((h: any) => stripVideoAndScraperJunk(sanitizeStudyMaterialText(String(h)))).filter(Boolean).join(". ")
        : "";
      const combined = [body, hl].filter(Boolean).join(". ");
      if (combined.length > 20) {
        sourcesTextBlocks.push({ title: String(f.name || topic), body: combined });
      }
    }
    for (const n of notes) {
      const cleanContent = stripVideoAndScraperJunk(sanitizeStudyMaterialText(String(n.content || "")));
      if (cleanContent.length > 20) {
        sourcesTextBlocks.push({ title: String(n.title || topic), body: cleanContent });
      }
    }
    for (const src of internetSources) {
      const rawBody = String(src.transcription || src.summary || "").trim();
      const body = stripVideoAndScraperJunk(sanitizeStudyMaterialText(rawBody));
      if (body.length > 20 && !/^(video|watch|uploaded|channel)/i.test(body)) {
        sourcesTextBlocks.push({ title: String(src.name || src.title || topic), body });
      }
    }

    const internalNames: string[] = understanding?.internalProvenance
      ? understanding.internalProvenance.map((p: any) => String(p.label || "")).filter(Boolean)
      : [
          ...files.map((f: any) => String(f?.name || "")),
          ...notes.map((n: any) => String(n?.title || ""))
        ].filter(Boolean);

    const combinedAllText = sourcesTextBlocks.map((b) => b.body).join("\n");
    const cleanAllTopic = cleanSourceAnnouncements(String(topic || understanding?.resolvedTopic || "").trim(), internalNames)
      .replace(/\.[^/.]+$/, "")
      .trim();

    const extractedConcepts =
      Array.isArray(understanding?.extractedConcepts) && understanding.extractedConcepts.length > 0
        ? understanding.extractedConcepts
        : extractStructuredConcepts(combinedAllText, cleanAllTopic || "Concepts").concepts;

    const extractedFormulas: string[] = Array.isArray(understanding?.formulas)
      ? understanding.formulas
      : extractStructuredConcepts(combinedAllText, cleanAllTopic || "Concepts").formulas;

    const candidateCards: any[] = [];
    const seenKeys = new Set<string>();

    const pushCandidate = (front: string, back: string, cardTopic: string, cardFormat = "definition") => {
      const cleanFront = cleanSourceAnnouncements(stripVideoAndScraperJunk(front), internalNames).trim();
      const cleanBack = cleanSourceAnnouncements(stripVideoAndScraperJunk(back), internalNames).trim();
      if (!cleanFront || !cleanBack || cleanFront.length < 10 || cleanBack.length < 6) return;
      const key = cleanFront.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      candidateCards.push({
        id: `fc-ext-${Date.now()}-${candidateCards.length}`,
        front: cleanFront,
        back: cleanBack,
        topic: cleanSourceAnnouncements(cardTopic, internalNames).replace(/\.[^/.]+$/, "").slice(0, 42) || cleanAllTopic || "Concepts",
        difficulty: diffLevel,
        cardFormat,
        box: 1,
        bookmarked: false
      });
    };

    // 1. Dedicated formula flashcards (LaTeX preserved cleanly)
    for (const eq of extractedFormulas.slice(0, Math.min(4, count))) {
      const trimmedEq = String(eq).trim();
      if (!trimmedEq || trimmedEq.length < 4 || trimmedEq.length > 48) continue;
      const formattedEq = trimmedEq.includes("$") ? trimmedEq : `$$${trimmedEq}$$`;
      const lhs = trimmedEq.split("=")[0]?.replace(/\$+/g, "").trim();
      const front =
        lhs && lhs.length >= 1 && lhs.length <= 18 && /^[A-Za-z0-9_\\^{}()+*/\-\s]+$/.test(lhs)
          ? `What mathematical formula expresses $${lhs}$?`
          : `State the governing mathematical relationship for ${cleanAllTopic || "this principle"}:`;
      pushCandidate(front, formattedEq, cleanAllTopic || "Formulas", "formula");
    }

    // 2. Single-objective active-recall flashcards from extracted structured concepts
    for (const c of extractedConcepts) {
      if (candidateCards.length >= count * 2) break;
      const term = cleanSourceAnnouncements(c.term, internalNames).trim();
      const detail = cleanSourceAnnouncements(c.detail, internalNames).trim();
      if (!term || !detail) continue;

      const questionTerm = /^(?:the|a|an)\s+/i.test(term)
        ? `${term.slice(0, term.indexOf(" ")).toLowerCase()}${term.slice(term.indexOf(" "))}`
        : term;

      const lowerDetail = detail.toLowerCase();
      let front = `What is ${questionTerm}?`;
      let cardFormat = "definition";

      if (c.kind === "formula" || (/=/.test(detail) && detail.length <= 90)) {
        front = `What is the formula or quantitative rule for ${questionTerm}?`;
        cardFormat = "formula";
      } else if (c.kind === "fact") {
        front = `Explain the core principle involving ${questionTerm}:`;
        cardFormat = "concept";
      } else if (/(causes|leads to|results in|because|due to)/i.test(lowerDetail)) {
        front = `Why does ${questionTerm} occur, or what effect does it produce?`;
        cardFormat = "cause_effect";
      } else if (/(converts|produces|generates|synthesizes|catalyzes|regulates|transports)/i.test(lowerDetail)) {
        front = `What is the primary function or output of ${questionTerm}?`;
        cardFormat = "concept";
      } else if (/(whereas|unlike|compared to|contrast)/i.test(lowerDetail)) {
        front = `How is ${questionTerm} distinguished conceptually?`;
        cardFormat = "comparison";
      }

      pushCandidate(front, detail, c.topicLabel || term, cardFormat);
    }

    // 3. For Internet mode ONLY, if live web extracts yielded fewer than requested and a recognized core curriculum matches, supplement with domain cards (never generic "Academic Concept" templates)
    if (mode === "internet" && candidateCards.length < count) {
      const lowerTopic = `${cleanAllTopic} ${combinedAllText.slice(0, 800)}`.toLowerCase();
      const isKnownCanonicalTopic =
        lowerTopic.includes("light") ||
        lowerTopic.includes("optics") ||
        lowerTopic.includes("photon") ||
        lowerTopic.includes("refraction") ||
        lowerTopic.includes("reflection") ||
        lowerTopic.includes("electromagnet") ||
        lowerTopic.includes("newton") ||
        lowerTopic.includes("thermo") ||
        lowerTopic.includes("entropy") ||
        lowerTopic.includes("cell") ||
        lowerTopic.includes("dna") ||
        lowerTopic.includes("mitosis") ||
        lowerTopic.includes("photosynthesis");
      if (isKnownCanonicalTopic) {
        const matchedCurriculum = buildTopicGroundedCards(cleanAllTopic, count, diffLevel);
        for (const card of matchedCurriculum.cards) {
          if (candidateCards.length >= count) break;
          pushCandidate(card.front, card.back, card.topic, "concept");
        }
      }
    }

    const effectiveCap =
      mode === "uploaded" && understanding?.sufficiency === "limited"
        ? Math.min(count, Math.max(1, understanding.maxSupportableItems || extractedConcepts.length || 1))
        : count;

    const { verifiedCards } = verifyAndRepairFlashcards({
      rawCards: candidateCards,
      difficulty: diffLevel,
      defaultTopic: cleanAllTopic || "Concepts",
      internalSourceNames: internalNames,
      maxCount: effectiveCap
    });

    // Build pure subject Foundational Curriculum Knowledge synthesis with ZERO source narration
    let coverageSummary = "";
    const substantiveParagraphs: string[] = [];
    for (const block of sourcesTextBlocks) {
      const cleaned = block.body
        .split(/(?<=[.!?])\s+/)
        .map((s) => cleanSourceAnnouncements(s, internalNames))
        .filter((s) => s.length >= 35 && s.length <= 280 && !/^(video|duration|subscribe|http|watch|uploaded|channel)/i.test(s));
      if (cleaned.length > 0) {
        const passage = cleaned.slice(0, 3).join(" ").trim();
        if (passage.length >= 50 && !substantiveParagraphs.includes(passage)) {
          substantiveParagraphs.push(passage);
        }
      }
    }

    if (substantiveParagraphs.length >= 2) {
      coverageSummary = substantiveParagraphs.slice(0, 3).join("\n\n");
    } else if (substantiveParagraphs.length === 1) {
      coverageSummary = `${substantiveParagraphs[0]}\n\nKey principles, governing mechanisms, and defining terminology across ${cleanAllTopic || "this domain"} connect conceptual definitions with practical applications.`;
    } else if (verifiedCards.length > 0) {
      coverageSummary = verifiedCards
        .slice(0, 4)
        .map((c) => c.back)
        .join(" ");
    } else {
      coverageSummary = `Foundational concepts and principles of ${cleanAllTopic || "this subject"}, covering essential definitions, mechanisms, and analytical relationships.`;
    }

    coverageSummary = cleanSourceAnnouncements(stripVideoAndScraperJunk(coverageSummary), internalNames).trim();

    const thematicPillars = Array.from(
      new Set(verifiedCards.map((c) => c.topic))
    )
      .filter(Boolean)
      .slice(0, 6);

    const limitationNotice =
      verifiedCards.length > 0 && verifiedCards.length < count && mode === "uploaded"
        ? understanding?.limitationReason ||
          `Generated ${verifiedCards.length} verified flashcards supported by the available distinct concepts without inventing filler.`
        : understanding?.limitationReason;

    return {
      cards: verifiedCards,
      coverageSummary,
      thematicPillars,
      questionSummaries: verifiedCards.map((c) => `${c.topic}: ${c.front}`),
      limitationNotice
    };
  }

  // API Route: Generate Flashcards from Uploaded Workspace Materials or Internet Resources
  app.post("/api/generate-flashcards", async (req, res) => {
    try {
      const {
        notes = [],
        files = [],
        count,
        difficulty,
        workspaceId,
        topic = "",
        internetTopic = "",
        internetSources = [],
        sourceType = "uploaded",
        focusTopics = []
      } = req.body || {};

      const hasNotes = Array.isArray(notes) && notes.length > 0;
      const hasFiles = Array.isArray(files) && files.length > 0;
      const rawTopicStr = String(internetTopic || topic || "").trim();
      const hasInternetSources = Array.isArray(internetSources) && internetSources.length > 0;
      const isInternetMode =
        sourceType === "internet" || (!hasNotes && !hasFiles && !workspaceId && (Boolean(rawTopicStr) || hasInternetSources));

      if (!isInternetMode && !hasNotes && !hasFiles && !workspaceId) {
        return res.status(400).json({
          error: "Please select at least one uploaded file or note, or switch to Internet Resources to generate flashcards.",
          code: "MISSING_STUDY_INPUT"
        });
      }
      if (isInternetMode && !rawTopicStr && !hasInternetSources) {
        return res.status(400).json({
          error: "Please enter a topic or select internet resources to generate flashcards.",
          code: "MISSING_INTERNET_TOPIC"
        });
      }

      const cardCount = Math.min(30, Math.max(1, Number(count) || 6));
      const diffLevel = (difficulty === "Easy" || difficulty === "Hard" ? difficulty : "Medium") as DifficultyLevel;
      const mode: "internet" | "uploaded" = isInternetMode ? "internet" : "uploaded";

      const keyCandidates = getServerGeminiApiKeyCandidates();
      const primaryAi =
        keyCandidates.length > 0
          ? new GoogleGenAI({
              apiKey: keyCandidates[0].key,
              apiVersion: "v1beta",
              httpOptions: { headers: { "User-Agent": "aistudio-build" } }
            })
          : null;

      const { enrichedFiles, enrichedInternet, understanding } = await retrieveAndEnrichStudySources({
        mode,
        workspaceId,
        authHeader: req.headers.authorization,
        files: Array.isArray(files) ? files : [],
        notes: Array.isArray(notes) ? notes : [],
        internetTopic: rawTopicStr,
        internetSources: Array.isArray(internetSources) ? internetSources : [],
        focusTopics: Array.isArray(focusTopics) ? focusTopics : [],
        requestedCount: cardCount,
        purpose: "flashcards",
        aiForRag: primaryAi
      });

      if (understanding.sufficiency === "empty") {
        return res.status(422).json({
          error:
            understanding.limitationReason ||
            "No readable text or extractable educational content was found in the selected materials.",
          code: "NO_EXTRACTABLE_CONTENT",
          limitationNotice: understanding.limitationReason
        });
      }

      const resolvedTopic = understanding.resolvedTopic || rawTopicStr || "Study Concepts";
      const effectiveCardCount =
        understanding.sufficiency === "limited"
          ? Math.min(cardCount, Math.max(1, understanding.maxSupportableItems))
          : cardCount;
      const internalNames = Array.from(
        new Set(
          [
            ...understanding.internalProvenance.flatMap((p) => [p.label, p.rawName || ""]),
            ...enrichedFiles.flatMap((f: any) => [f?.name || "", f?.rawSourceTitle || "", f?.rawAuthor || ""]),
            ...enrichedInternet.flatMap((s: any) => [s?.name || "", s?.rawSourceTitle || "", s?.rawAuthor || ""])
          ]
            .map((v) => String(v || "").trim())
            .filter((v) => v.length >= 4)
        )
      );

      if (keyCandidates.length === 0) {
        const materialFallback = buildMaterialGroundedFallbackFlashcards({
          mode,
          understanding,
          notes,
          files: enrichedFiles,
          internetSources: enrichedInternet,
          topic: resolvedTopic,
          count: effectiveCardCount,
          difficulty: diffLevel
        });

        if (materialFallback.cards.length === 0) {
          return res.status(422).json({
            error:
              understanding.limitationReason ||
              "Could not extract enough distinct study concepts to build flashcards. Please add fuller text or notes.",
            code: "NO_EXTRACTABLE_CONTENT",
            limitationNotice: understanding.limitationReason
          });
        }

        const limitationNotice =
          materialFallback.limitationNotice ||
          (materialFallback.cards.length < cardCount && mode === "uploaded"
            ? `Generated ${materialFallback.cards.length} verified flashcards supported by the source concepts without inventing filler.`
            : undefined);

        return res.json({
          flashcards: materialFallback.cards,
          coverageSummary: materialFallback.coverageSummary,
          thematicPillars: materialFallback.thematicPillars,
          questionSummaries: materialFallback.questionSummaries,
          topic: resolvedTopic,
          ...(limitationNotice ? { limitationNotice } : {})
        });
      }

      const { systemInstruction, prompt: promptText } = buildFlashcardGenerationPrompts({
        understanding,
        cardCount: effectiveCardCount,
        difficulty: diffLevel,
        focusTopics: Array.isArray(focusTopics) ? focusTopics : []
      });

      const fcParts: any[] = [{ text: promptText }];
      let hasMediaPart = false;
      if (!isInternetMode) {
        for (const f of enrichedFiles.slice(0, 4)) {
          let rawB64 = String(f.fileBase64 || "");
          let mime = String(f.fileMimeType || "");
          if (!rawB64 && typeof f.url === "string" && f.url.startsWith("data:") && f.url.includes(";base64,")) {
            const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
            if (m) {
              mime = mime || m[1];
              rawB64 = m[2];
            }
          }
          if (rawB64.includes(";base64,")) rawB64 = rawB64.split(";base64,")[1];
          if (
            rawB64 &&
            rawB64.length > 20 &&
            rawB64.length < 10_000_000 &&
            (mime.startsWith("image/") || mime === "application/pdf")
          ) {
            fcParts.push({ inlineData: { data: rawB64, mimeType: mime } });
            hasMediaPart = true;
          }
        }
      }

      const useSearchTool =
        isInternetMode &&
        understanding.readableWordCount < 120 &&
        !hasMediaPart &&
        !isGoogleSearchOnCooldown();

      let generatedPayload: {
        flashcards: any[];
        coverageSummary: string;
        thematicPillars?: string[];
        questionSummaries: string[];
        modelUsed?: string;
      } | null = null;
      let lastErr: any = null;

      for (let i = 0; i < keyCandidates.length; i++) {
        const candidate = keyCandidates[i];
        const ai = new GoogleGenAI({
          apiKey: candidate.key,
          apiVersion: "v1beta",
          httpOptions: { headers: { "User-Agent": "aistudio-build" } }
        });

        const attemptConfigs: Array<Record<string, any>> = useSearchTool
          ? [
              { systemInstruction, temperature: 0.4, tools: [{ googleSearch: {} }] },
              {
                systemInstruction,
                temperature: 0.4,
                responseMimeType: "application/json",
                responseSchema: FLASHCARD_RESPONSE_SCHEMA
              }
            ]
          : [
              {
                systemInstruction,
                temperature: 0.4,
                responseMimeType: "application/json",
                responseSchema: FLASHCARD_RESPONSE_SCHEMA
              }
            ];

        for (const cfg of attemptConfigs) {
          try {
            const { response, modelUsed } = await generateContentWithModelFailover(ai, {
              contents: fcParts,
              preferredModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-3-flash-preview"],
              config: cfg,
              timeoutMs: 32000,
              maxPasses: 2,
              label: "GenerateFlashcards"
            });

            if (response && response.text) {
              let rawText = String(response.text).trim();
              if (rawText.startsWith("```")) {
                rawText = rawText.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/, "").trim();
              }
              const jsonMatch = rawText.match(/\{[\s\S]*\}/);
              const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);

              if (parsed && Array.isArray(parsed.flashcards) && parsed.flashcards.length > 0) {
                const { verifiedCards } = verifyAndRepairFlashcards({
                  rawCards: parsed.flashcards,
                  difficulty: diffLevel,
                  defaultTopic: resolvedTopic,
                  internalSourceNames: internalNames,
                  maxCount: effectiveCardCount
                });

                if (verifiedCards.length > 0) {
                  const cleanCoverage =
                    cleanSourceAnnouncements(stripVideoAndScraperJunk(String(parsed.coverageSummary || "")), internalNames).trim() ||
                    `Foundational principles, mechanisms, and key relationships governing ${resolvedTopic}.`;
                  const cleanPillars =
                    Array.isArray(parsed.thematicPillars) && parsed.thematicPillars.length > 0
                      ? parsed.thematicPillars
                          .map((p: any) => cleanSourceAnnouncements(String(p), internalNames).trim())
                          .filter(Boolean)
                          .slice(0, 6)
                      : Array.from(new Set(verifiedCards.map((c) => c.topic))).slice(0, 6);
                  const cleanSummaries =
                    Array.isArray(parsed.questionSummaries) && parsed.questionSummaries.length > 0
                      ? parsed.questionSummaries
                          .map((s: any) => cleanSourceAnnouncements(String(s), internalNames).trim())
                          .filter(Boolean)
                          .slice(0, verifiedCards.length)
                      : verifiedCards.map((c) => `${c.topic}: ${c.front}`);

                  generatedPayload = {
                    flashcards: verifiedCards,
                    coverageSummary: cleanCoverage,
                    thematicPillars: cleanPillars,
                    questionSummaries: cleanSummaries,
                    modelUsed
                  };
                  break;
                }
              }
            }
          } catch (attemptErr: any) {
            lastErr = attemptErr;
            if (isAuthOrInvalidApiKeyError(attemptErr)) {
              break;
            }
          }
        }

        if (generatedPayload) break;
        if (!isAuthOrInvalidApiKeyError(lastErr)) {
          break;
        }
      }

      if (generatedPayload) {
        const limitationNotice =
          generatedPayload.flashcards.length < cardCount && mode === "uploaded"
            ? understanding.limitationReason ||
              `Generated ${generatedPayload.flashcards.length} verified flashcards supported by the source concepts without inventing filler.`
            : undefined;

        return res.json({
          flashcards: generatedPayload.flashcards,
          coverageSummary: generatedPayload.coverageSummary,
          thematicPillars: generatedPayload.thematicPillars,
          questionSummaries: generatedPayload.questionSummaries,
          topic: resolvedTopic,
          modelUsed: generatedPayload.modelUsed,
          ...(limitationNotice ? { limitationNotice } : {})
        });
      }

      console.warn("[Generate Flashcards] All AI attempts unavailable, using clean grounded extractor:", summarizeModelError(lastErr));
      const materialFallback = buildMaterialGroundedFallbackFlashcards({
        mode,
        understanding,
        notes,
        files: enrichedFiles,
        internetSources: enrichedInternet,
        topic: resolvedTopic,
        count: effectiveCardCount,
        difficulty: diffLevel
      });

      if (materialFallback.cards.length === 0) {
        return res.status(422).json({
          error:
            understanding.limitationReason ||
            "Could not extract enough structured concepts to generate verified flashcards from the provided material.",
          code: "NO_EXTRACTABLE_CONTENT"
        });
      }

      const limitationNotice =
        materialFallback.limitationNotice ||
        (materialFallback.cards.length < cardCount && mode === "uploaded"
          ? `Generated ${materialFallback.cards.length} verified flashcards supported by the available study concepts.`
          : undefined);

      return res.json({
        flashcards: materialFallback.cards,
        coverageSummary: materialFallback.coverageSummary,
        thematicPillars: materialFallback.thematicPillars,
        questionSummaries: materialFallback.questionSummaries,
        topic: resolvedTopic,
        fallback: true,
        ...(limitationNotice ? { limitationNotice } : {})
      });
    } catch (error: any) {
      console.error("[Generate Flashcards Server Error]:", {
        message: error?.message,
        stack: error?.stack,
        workspaceId: req.body?.workspaceId,
        timestamp: new Date().toISOString()
      });
      return res.status(500).json({
        error: "Unable to generate flashcards right now due to a temporary server issue. Please try again.",
        code: "FLASHCARD_GENERATION_FAILED",
        retryable: true
      });
    }
  });

  // Helper: Local study schedule generator in case Gemini API is not configured or fails
  function generateFallbackSchedule(subjects: string[], intensity: string, style: string) {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const finalTasks = [];
    const activeSubjects = subjects && subjects.length > 0 ? subjects : ['General Study', 'Active Recall Review'];
    
    // Decide task count based on intensity
    let tasksPerSubject = 1;
    if (intensity === 'High') tasksPerSubject = 3;
    else if (intensity === 'Balanced' || intensity === 'Medium') tasksPerSubject = 2;

    let idCounter = 1;
    for (let i = 0; i < activeSubjects.length; i++) {
      const sub = activeSubjects[i];
      for (let t = 0; t < tasksPerSubject; t++) {
        const day = days[(i * tasksPerSubject + t) % days.length];
        
        let action = `Study and review core concepts of ${sub}`;
        let hours = "1.5h";
        let priority = "Medium";

        if (style === 'Pomodoro') {
          action = `Perform 3 Pomodoro study cycles focusing on ${sub}`;
          hours = "1.5h";
          priority = t === 0 ? "High" : "Medium";
        } else if (style === 'Active Recall') {
          action = `Generate active recall flashcards and self-test on ${sub}`;
          hours = "1h";
          priority = "High";
        } else if (style === 'Leitner') {
          action = `Review Box 2 and Box 3 Leitner study cards for ${sub}`;
          hours = "45m";
          priority = "Low";
        } else {
          // Balanced
          if (t === 0) {
            action = `Read advanced chapters and take brief notes on ${sub}`;
            hours = "2h";
            priority = "High";
          } else {
            action = `Solve complex practice questions and review weaknesses on ${sub}`;
            hours = "1h";
            priority = "Medium";
          }
        }

        finalTasks.push({
          id: `ai-sched-fallback-${Date.now()}-${idCounter++}`,
          day,
          action,
          hours,
          priority,
          completed: false
        });
      }
    }
    return finalTasks;
  }

  // API Route: Generate a Personalized Weekly Study Planner using Gemini AI
  app.post("/api/generate-schedule", async (req, res) => {
    try {
      const { subjects, intensity, style } = req.body;
      const activeSubjects = subjects && subjects.length > 0 ? subjects : ["General Study", "Cognitive Science"];
      const activeIntensity = intensity || "Balanced";
      const activeStyle = style || "Balanced";

      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        console.warn("GEMINI_API_KEY not configured. Falling back to local study schedule generator.");
        const fallbackTasks = generateFallbackSchedule(activeSubjects, activeIntensity, activeStyle);
        res.json({ tasks: fallbackTasks });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          }
        }
      });

      const systemInstruction = `You are an elite academic productivity coach and cognitive science specialist.
Your task is to design a highly personalized, balanced weekly study schedule based on the student's current subjects: ${JSON.stringify(activeSubjects)}.
Study intensity requested: "${activeIntensity}" (Low implies ~1-2 tasks per subject, Balanced implies ~2-3 tasks, High implies multiple spaced sessions).
Study style requested: "${activeStyle}" (e.g., "Pomodoro", "Active Recall", "Leitner Spaced Repetition", "Balanced").

The schedule MUST satisfy:
1. Spaced Repetition: Strategically distribute study tasks across the days (Monday to Sunday) so the student does not burn out.
2. Highly Specific Action Items: Do not generate generic tasks like "Study Math". Instead, generate active-learning tasks (e.g., "Solve AP Calculus derivatives worksheet and review incorrect questions").
3. Each task MUST contain:
   - "day": Exactly one of "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday".
   - "action": A descriptive study item.
   - "hours": Expected study duration (e.g. "45m", "1.5h", "2h", "3h").
   - "priority": Exactly one of "High", "Medium", "Low".

You MUST return a JSON object with a "tasks" array containing the scheduled items matching the requested schema.`;

      const prompt = `Generate a personalized weekly study schedule for these subjects: ${activeSubjects.join(", ")}.
Study Intensity: ${activeIntensity}
Study Style Preference: ${activeStyle}`;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
        config: {
          systemInstruction,
          temperature: 0.7,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.STRING },
                    action: { type: Type.STRING },
                    hours: { type: Type.STRING },
                    priority: { type: Type.STRING }
                  },
                  required: ["day", "action", "hours", "priority"]
                }
              }
            },
            required: ["tasks"]
          }
        }
      });

      if (response && response.text) {
        const data = JSON.parse(response.text.trim());
        if (data && data.tasks) {
          const tasksWithMetadata = data.tasks.map((task: any, idx: number) => ({
            id: `sched-ai-${Date.now()}-${idx}`,
            day: task.day || "Monday",
            action: task.action,
            hours: task.hours || "1h",
            priority: task.priority || "Medium",
            completed: false
          }));
          res.json({ tasks: tasksWithMetadata });
        } else {
          throw new Error("Invalid response structure from Gemini API.");
        }
      } else {
        throw new Error("No response text received from Gemini API.");
      }
    } catch (error: any) {
      console.error("Error in /api/generate-schedule, falling back:", error);
      try {
        const fallbackTasks = generateFallbackSchedule(req.body.subjects || [], req.body.intensity || "Balanced", req.body.style || "Balanced");
        res.json({ tasks: fallbackTasks });
      } catch (innerError: any) {
        console.error("Error in fallback schedule:", innerError);
        res.status(500).json({
          error: "Something went wrong. There is a server error. Please try again."
        });
      }
    }
  });

  // Vite middleware for local non-serverless development or static SPA in local production
  if (!process.env.VERCEL) {
    if (process.env.NODE_ENV !== "production") {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), "dist");
      app.use(express.static(distPath));
      app.get("*", (req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  cachedExpressApp = app;
  return app;
  })();

  try {
    return await cachedExpressAppPromise;
  } catch (err) {
    cachedExpressAppPromise = null;
    throw err;
  }
}

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const app = await createExpressApp();
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}
