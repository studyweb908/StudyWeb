import { SupabaseClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';
import { TUTOR_MODEL_CONFIG } from './modelConfig.js';

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'model' | 'system';
  content: string;
  timestamp?: string;
}

export interface UserPersonalizationProfile {
  educationLevel: string;
  preferredExplanationStyle: string;
  preferredLanguage: string;
  preferredDetailDepth: string;
  activeCourseTopics: string[];
  recentWeaknesses: string[];
}

export interface ConversationContextResolution {
  resolvedPrompt: string;
  isFollowUp: boolean;
  resolvedReferenceExplanation: string;
  rollingSummary: string;
  keyDefinitions: Record<string, string>;
  recentMessages: ConversationMessage[];
  userProfile: UserPersonalizationProfile;
}

const inMemoryConversationSummaries = new Map<
  string,
  {
    summaryText: string;
    keyDefinitions: Record<string, string>;
    messageCountAtSummary: number;
    updatedAt: number;
  }
>();

const FOLLOW_UP_PATTERNS = [
  /^(explain|describe|clarify|elaborate on)\s+(that|this|it)\s*(again|more|simply|further|in detail)?/i,
  /^(what|how)\s+about\s+(its|their|the)\s+(disadvantages|advantages|limitations|benefits|examples|applications|differences|pros|cons)/i,
  /^(what|which)\s+are\s+(the|its|their)\s+(disadvantages|advantages|limitations|benefits|examples|applications)/i,
  /^(give|show|provide)\s+(me\s+)?(an\s+example|more\s+examples|another\s+example|a\s+simpler\s+example)/i,
  /^(simplify|summarize)\s+(this|that|it|the\s+above)/i,
  /^(solve|answer|do|explain)\s+the\s+(next|second|third|first|previous|last)\s+(question|point|problem|step|part|item)/i,
  /^(why|how\s+come|how\s+does\s+that\s+work)\??$/i,
  /\b(the\s+(?:first|second|third|fourth|last|previous|next)\s+(?:point|step|part|question|equation|example|concept))\b/i,
  /\b(that\s+(?:formula|equation|concept|point|method|theorem|definition))\b/i
];

export function detectFollowUpReference(prompt: string): boolean {
  const trimmed = String(prompt || '').trim();
  if (!trimmed) return false;
  if (FOLLOW_UP_PATTERNS.some((rx) => rx.test(trimmed))) return true;
  // Short pronoun-heavy queries
  const wordCount = trimmed.split(/\s+/).length;
  if (
    wordCount <= 9 &&
    /\b(it|that|this|those|these|its|they|them|the\s+second|the\s+first|the\s+next)\b/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Extracts numbered or bulleted points from the most recent assistant message
 * so ordinal references like "Explain the second point" map deterministically.
 */
function extractOrdinalPointsFromAssistantResponse(assistantContent: string): string[] {
  if (!assistantContent) return [];
  const lines = assistantContent.split('\n');
  const points: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const match =
      trimmed.match(/^(?:\d+[\.\)]|\*|\-)\s+\*\*([^*]+)\*\*(.*)$/) ||
      trimmed.match(/^#{2,4}\s+(?:\d+[\.\)]\s*)?(.+)$/) ||
      trimmed.match(/^(?:\d+[\.\)])\s+(.+)$/);
    if (match) {
      const pointText = `${match[1]} ${match[2] || ''}`.trim();
      if (pointText.length > 5) {
        points.push(pointText.slice(0, 260));
      }
    }
  }
  return points;
}

/**
 * Resolves pronouns and ordinal references ("Explain that again", "What are the disadvantages?",
 * "Explain the second point") against the recent conversation history.
 */
export function resolveFollowUpPromptWithHistory(
  prompt: string,
  history: ConversationMessage[]
): {
  resolvedPrompt: string;
  isFollowUp: boolean;
  resolvedReferenceExplanation: string;
} {
  const trimmed = String(prompt || '').trim();
  const isFollowUp = detectFollowUpReference(trimmed);
  if (!isFollowUp || !Array.isArray(history) || history.length === 0) {
    return {
      resolvedPrompt: trimmed,
      isFollowUp: false,
      resolvedReferenceExplanation: ''
    };
  }

  // Locate last user message and last assistant message
  const reversed = [...history].reverse();
  const lastAssistant = reversed.find(
    (m) => (m.role === 'assistant' || m.role === 'model') && String(m.content || '').trim().length > 0
  );
  const lastUser = reversed.find(
    (m) =>
      m.role === 'user' &&
      String(m.content || '').trim().length > 0 &&
      String(m.content || '').trim() !== trimmed
  );

  if (!lastAssistant && !lastUser) {
    return {
      resolvedPrompt: trimmed,
      isFollowUp: false,
      resolvedReferenceExplanation: ''
    };
  }

  const assistantPoints = lastAssistant
    ? extractOrdinalPointsFromAssistantResponse(lastAssistant.content)
    : [];

  let ordinalContext = '';
  const lower = trimmed.toLowerCase();
  const ordNoun = '(?:point|step|part|item|concept|one|stage|law|cause|factor|reason|phase|question)';
  if (new RegExp(`\\bfirst\\s+${ordNoun}\\b`).test(lower) && assistantPoints[0]) {
    ordinalContext = `Specifically referring to Point #1 from the previous explanation: "${assistantPoints[0]}".`;
  } else if (new RegExp(`\\bsecond\\s+${ordNoun}\\b`).test(lower) && assistantPoints[1]) {
    ordinalContext = `Specifically referring to Point #2 from the previous explanation: "${assistantPoints[1]}".`;
  } else if (new RegExp(`\\bthird\\s+${ordNoun}\\b`).test(lower) && assistantPoints[2]) {
    ordinalContext = `Specifically referring to Point #3 from the previous explanation: "${assistantPoints[2]}".`;
  } else if (new RegExp(`\\blast\\s+${ordNoun}\\b`).test(lower) && assistantPoints.length > 0) {
    ordinalContext = `Specifically referring to the final point from the previous explanation: "${assistantPoints[assistantPoints.length - 1]}".`;
  }

  const previousTopicSnippet = lastUser
    ? `Previous user question: "${lastUser.content.slice(0, 300)}"`
    : '';
  const previousAnswerSnippet = lastAssistant
    ? `Previous AI Tutor response summary: "${lastAssistant.content.slice(0, 500)}"`
    : '';

  const resolvedReferenceExplanation = [ordinalContext, previousTopicSnippet, previousAnswerSnippet]
    .filter(Boolean)
    .join(' | ');

  const resolvedPrompt = ordinalContext
    ? `${trimmed}\n\n[Follow-Up Reference Context: ${ordinalContext} ${previousTopicSnippet}]`
    : `${trimmed}\n\n[Follow-Up Reference Context: Continuing topic from ${previousTopicSnippet || previousAnswerSnippet}]`;

  return {
    resolvedPrompt,
    isFollowUp: true,
    resolvedReferenceExplanation
  };
}

/**
 * Loads user personalization preferences from Supabase (`user_preferences` and `profiles`)
 * with safe defaults when not configured.
 */
export async function loadUserPersonalizationProfile(
  supabase: SupabaseClient | null,
  userId?: string | null,
  workspaceId?: string | null
): Promise<UserPersonalizationProfile> {
  const defaultProfile: UserPersonalizationProfile = {
    educationLevel: 'undergraduate',
    preferredExplanationStyle: 'step_by_step_with_intuition',
    preferredLanguage: 'en',
    preferredDetailDepth: 'comprehensive',
    activeCourseTopics: [],
    recentWeaknesses: []
  };

  if (!supabase || !userId || userId === 'anonymous') {
    return defaultProfile;
  }

  try {
    const [prefsRes, profileRes, progressRes] = await Promise.all([
      supabase
        .from('user_preferences')
        .select('education_level, preferred_explanation_style, preferred_language, preferred_detail_depth')
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('profiles')
        .select('full_name, education_level, grade_level, major')
        .eq('id', userId)
        .maybeSingle(),
      supabase
        .from('user_progress')
        .select('topic, mastery_score, weak_areas')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(5)
    ]);

    if (prefsRes.data) {
      defaultProfile.educationLevel =
        prefsRes.data.education_level || defaultProfile.educationLevel;
      defaultProfile.preferredExplanationStyle =
        prefsRes.data.preferred_explanation_style || defaultProfile.preferredExplanationStyle;
      defaultProfile.preferredLanguage =
        prefsRes.data.preferred_language || defaultProfile.preferredLanguage;
      defaultProfile.preferredDetailDepth =
        prefsRes.data.preferred_detail_depth || defaultProfile.preferredDetailDepth;
    } else if (profileRes.data) {
      defaultProfile.educationLevel =
        profileRes.data.education_level ||
        profileRes.data.grade_level ||
        defaultProfile.educationLevel;
    }

    if (Array.isArray(progressRes.data)) {
      for (const row of progressRes.data) {
        if (row.topic) defaultProfile.activeCourseTopics.push(String(row.topic));
        if (Array.isArray(row.weak_areas)) {
          defaultProfile.recentWeaknesses.push(...row.weak_areas.map(String));
        }
      }
    }
  } catch {
    // Non-fatal if tables are not yet populated
  }

  return defaultProfile;
}

/**
 * Generates or updates a rolling conversation summary and key definitions dictionary
 * when conversation history exceeds 6 turns.
 */
export async function getOrUpdateRollingConversationSummary(params: {
  ai: GoogleGenAI | null;
  supabase: SupabaseClient | null;
  userId?: string | null;
  workspaceId?: string | null;
  history: ConversationMessage[];
}): Promise<{
  rollingSummary: string;
  keyDefinitions: Record<string, string>;
}> {
  const { ai, supabase, userId, workspaceId, history } = params;
  const cacheKey = `${userId || 'anon'}::${workspaceId || 'default'}`;

  if (!Array.isArray(history) || history.length < 4) {
    return { rollingSummary: '', keyDefinitions: {} };
  }

  const cached = inMemoryConversationSummaries.get(cacheKey);
  if (cached && history.length - cached.messageCountAtSummary < 4) {
    return {
      rollingSummary: cached.summaryText,
      keyDefinitions: cached.keyDefinitions
    };
  }

  // Try loading existing summary from Supabase first
  if (supabase && userId && userId !== 'anonymous' && workspaceId) {
    try {
      const { data: existing } = await supabase
        .from('conversation_summaries')
        .select('summary_text, key_definitions, message_count_at_summary')
        .eq('user_id', userId)
        .eq('workspace_id', workspaceId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (
        existing &&
        existing.summary_text &&
        history.length - Number(existing.message_count_at_summary || 0) < 4
      ) {
        const defs =
          existing.key_definitions && typeof existing.key_definitions === 'object'
            ? (existing.key_definitions as Record<string, string>)
            : {};
        inMemoryConversationSummaries.set(cacheKey, {
          summaryText: existing.summary_text,
          keyDefinitions: defs,
          messageCountAtSummary: Number(existing.message_count_at_summary || history.length),
          updatedAt: Date.now()
        });
        return {
          rollingSummary: existing.summary_text,
          keyDefinitions: defs
        };
      }
    } catch {
      // Fall through to build summary
    }
  }

  // Build deterministic local summary or lightweight model summary of earlier messages
  const olderMessages = history.slice(0, Math.max(0, history.length - 4));
  if (olderMessages.length === 0) {
    return { rollingSummary: '', keyDefinitions: {} };
  }

  const keyDefinitions: Record<string, string> = {};
  for (const msg of olderMessages) {
    if (msg.role === 'assistant' || msg.role === 'model') {
      const defMatches = String(msg.content || '').matchAll(
        /\*\*([A-Za-z0-9\s\-]{3,40})\*\*\s*(?:is defined as|refers to|means|:)\s*([^\.\n]{10,160})/gi
      );
      for (const m of defMatches) {
        keyDefinitions[m[1].trim()] = m[2].trim();
      }
    }
  }

  let summaryText = olderMessages
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${String(m.content || '').slice(0, 180)}`)
    .join('\n');

  if (ai && olderMessages.length >= 6) {
    try {
      const res = await ai.models.generateContent({
        model: TUTOR_MODEL_CONFIG.fastRouterModel,
        contents: `Summarize this earlier academic tutoring conversation in 3 concise bullet points preserving key topics, definitions, and formulas discussed:\n\n${summaryText}`,
        config: {
          temperature: 0.1,
          maxOutputTokens: 250
        }
      });
      if (res.text) {
        summaryText = res.text.trim();
      }
    } catch {
      // Keep deterministic transcript summary on failure
    }
  }

  inMemoryConversationSummaries.set(cacheKey, {
    summaryText,
    keyDefinitions,
    messageCountAtSummary: history.length,
    updatedAt: Date.now()
  });

  if (supabase && userId && userId !== 'anonymous' && workspaceId) {
    try {
      await supabase.from('conversation_summaries').insert({
        user_id: userId,
        workspace_id: workspaceId,
        summary_text: summaryText,
        key_definitions: keyDefinitions,
        message_count_at_summary: history.length,
        updated_at: new Date().toISOString()
      });
    } catch {
      // Non-fatal
    }
  }

  return {
    rollingSummary: summaryText,
    keyDefinitions
  };
}

/**
 * Full conversation memory & context resolution pipeline for a user turn.
 */
export async function resolveConversationContext(params: {
  ai: GoogleGenAI | null;
  supabase: SupabaseClient | null;
  userId?: string | null;
  workspaceId?: string | null;
  prompt: string;
  history?: ConversationMessage[];
}): Promise<ConversationContextResolution> {
  const history = Array.isArray(params.history) ? params.history : [];
  const followUp = resolveFollowUpPromptWithHistory(params.prompt, history);

  const [summaryData, userProfile] = await Promise.all([
    getOrUpdateRollingConversationSummary({
      ai: params.ai,
      supabase: params.supabase,
      userId: params.userId,
      workspaceId: params.workspaceId,
      history
    }),
    loadUserPersonalizationProfile(params.supabase, params.userId, params.workspaceId)
  ]);

  return {
    resolvedPrompt: followUp.resolvedPrompt,
    isFollowUp: followUp.isFollowUp,
    resolvedReferenceExplanation: followUp.resolvedReferenceExplanation,
    rollingSummary: summaryData.rollingSummary,
    keyDefinitions: summaryData.keyDefinitions,
    recentMessages: history.slice(-10),
    userProfile
  };
}
