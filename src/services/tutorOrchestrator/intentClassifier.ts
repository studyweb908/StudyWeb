import { validateSafeUrl } from '../studyMaterialPipeline.js';

export type AcademicIntentType =
  | 'general_academic_question'
  | 'concept_explanation'
  | 'follow_up_question'
  | 'math_or_science_problem'
  | 'calculation_request'
  | 'uploaded_document_question'
  | 'url_based_question'
  | 'current_information_request'
  | 'research_request'
  | 'comparison_or_analysis'
  | 'writing_or_summarization'
  | 'multi_source_hybrid_question';

export type KnowledgeAnsweringMode =
  | 'MODE_A_GENERAL_KNOWLEDGE'
  | 'MODE_B_WEB_RESEARCH'
  | 'MODE_C_URL_ANALYSIS'
  | 'MODE_D_DOCUMENT_LEARNING'
  | 'MODE_E_HYBRID_LEARNING';

export interface IntentClassificationResult {
  primaryIntent: AcademicIntentType;
  secondaryIntents: AcademicIntentType[];
  answeringMode: KnowledgeAnsweringMode;
  requiresWebSearch: boolean;
  requiresUrlContext: boolean;
  requiresDocumentRag: boolean;
  requiresCalculationTool: boolean;
  detectedUrls: string[];
  invalidUrls: Array<{ url: string; reason: string }>;
  detectedMathExpressions: string[];
  isFollowUp: boolean;
  referencedDocumentHint?: string;
  referencedChapterOrPageHint?: string;
  reasoningSummary: string;
}

/**
 * Extracts and validates HTTP/HTTPS URLs from user input against SSRF controls.
 */
export function extractAndValidateUrlsFromPrompt(prompt: string): {
  validUrls: string[];
  invalidUrls: Array<{ url: string; reason: string }>;
} {
  const rawMatches = prompt.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  const validUrls: string[] = [];
  const invalidUrls: Array<{ url: string; reason: string }> = [];

  for (const raw of rawMatches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    const validation = validateSafeUrl(cleaned);
    if (validation.valid) {
      if (!validUrls.includes(cleaned)) {
        validUrls.push(cleaned);
      }
    } else {
      invalidUrls.push({
        url: cleaned,
        reason: validation.error || 'Unsafe or unsupported URL'
      });
    }
  }

  return { validUrls, invalidUrls };
}

/**
 * Detects explicit mathematical expressions or kinematics/physics/chemistry numerical problems
 * in the student's prompt so the calculation tool can be invoked or pre-verified.
 */
export function detectMathOrNumericalProblem(prompt: string): {
  isMathOrScienceProblem: boolean;
  isCalculationRequest: boolean;
  candidateExpressions: string[];
} {
  const text = String(prompt || '').trim();
  const lower = text.toLowerCase();

  const candidateExpressions: string[] = [];

  // Look for explicit arithmetic expressions e.g. "25 * 48 + 120", "(30 - 10) / 5"
  const exprMatch = text.match(
    /(?:calculate|compute|evaluate|solve|find|what\s+is)\s+([0-9().+\-*/^%\s]{3,60})/i
  );
  if (exprMatch?.[1] && /[0-9]/.test(exprMatch[1]) && /[+\-*/^%]/.test(exprMatch[1])) {
    candidateExpressions.push(exprMatch[1].trim());
  }

  const hasNumbersWithUnits =
    /\b\d+(?:\.\d+)?\s*(?:m\/s\^?2?|km\/h|mph|kg|g|mg|mol|moles?|liters?|ml|joules?|j|kj|watts?|kw|newtons?|n|pa|kpa|atm|hz|khz|mhz|°?[cfk]|ohms?|volts?|amperes?|amps?|seconds?|s|minutes?|hours?|%)\b/i.test(
      text
    );

  const hasCalculationKeywords =
    /\b(calculate|compute|find\s+its|find\s+the\s+(?:acceleration|velocity|speed|force|mass|energy|work|power|momentum|pressure|volume|molarity|ph|derivative|integral|mean|median|standard\s+deviation|variance|probability|area|perimeter|radius|hypotenuse|percentage|ratio|value)|solve\s+for|convert\s+\d+|how\s+much|how\s+fast|how\s+long\s+does\s+it\s+take)\b/i.test(
      lower
    );

  const hasMathScienceKeywords =
    hasNumbersWithUnits ||
    /\b(equation|formula|derive|derivation|theorem|calculus|algebra|geometry|trigonometry|kinematics|acceleration|velocity|newton|thermodynamics|stoichiometry|molar\s+mass|quadratic|matrix|matrices|logarithm|exponent|vector|differential|integral)\b/i.test(
      lower
    );

  const isCalculationRequest =
    candidateExpressions.length > 0 ||
    (hasNumbersWithUnits && hasCalculationKeywords) ||
    /\b(calculate|compute|convert\s+\d+(?:\.\d+)?\s*[a-z]+)\b/i.test(lower);

  return {
    isMathOrScienceProblem: hasMathScienceKeywords || isCalculationRequest,
    isCalculationRequest,
    candidateExpressions
  };
}

/**
 * Classifies the user's message across 12 academic intents and selects the appropriate
 * answering mode (MODE_A through MODE_E) and tool requirements.
 */
export function classifyTutorIntentAndMode(params: {
  prompt: string;
  conversationHistory?: Array<{ role: string; content?: string; text?: string }>;
  hasAccessibleDocuments?: boolean;
  hasUploadedDocuments?: boolean;
  hasDirectAttachmentInTurn?: boolean;
  tutorMode?: 'general' | 'workspace' | 'contextual';
  attachedUrls?: string[];
  webResearchEnabled?: boolean;
  enableWebResearch?: boolean;
  explicitDeepResearch?: boolean;
  isTopicFoundInDocuments?: boolean;
  referencedDocumentName?: string | null;
  referencedChapterOrPage?: string | null;
}): IntentClassificationResult {
  const prompt = String(params.prompt || '').trim();
  const lower = prompt.toLowerCase();
  const webEnabled =
    params.webResearchEnabled !== undefined
      ? params.webResearchEnabled !== false
      : params.enableWebResearch !== false;
  const hasDocs = Boolean(params.hasAccessibleDocuments ?? params.hasUploadedDocuments);

  const { validUrls, invalidUrls } = extractAndValidateUrlsFromPrompt(prompt);
  const allValidUrls = Array.from(new Set([...validUrls, ...(params.attachedUrls || [])]));

  const mathAnalysis = detectMathOrNumericalProblem(prompt);

  // Follow-up detection
  const hasHistory = Array.isArray(params.conversationHistory) && params.conversationHistory.length > 0;
  const isFollowUp =
    hasHistory &&
    (/^(?:and\s+)?(?:what\s+about|how\s+about|why\s+is\s+that|explain\s+that\s+again|give\s+another\s+example|what\s+are\s+(?:the|its)\s+(?:disadvantages|advantages|limitations|applications|pros|cons)|compare\s+it\s+with|explain\s+the\s+(?:first|second|third|fourth|next|last)\s+point|solve\s+the\s+next\s+question|can\s+you\s+simplify\s+that|elaborate\s+on\s+that)/i.test(
      prompt
    ) ||
      (prompt.split(/\s+/).length <= 12 &&
        /\b(it|its|that|those|they|them|the\s+previous|the\s+second\s+point|the\s+first\s+point|the\s+third\s+point|another\s+example|explain\s+again)\b/i.test(
          lower
        )));

  // Current information / external web research detection
  const requestsCurrentInfo =
    Boolean(params.explicitDeepResearch) ||
    /\b(latest\s+developments?|recent\s+developments?|current\s+events?|recent\s+research|latest\s+research|latest\s+news|in\s+202[567]|today'?s|right\s+now|up[\s-]*to[\s-]*date|search\s+the\s+web|search\s+online|external\s+sources?|internet\s+sources?|recent\s+breakthroughs?|state\s+of\s+the\s+art\s+in\s+202[567]|who\s+is\s+the\s+current)\b/i.test(
      lower
    );

  // Explicit document reference detection
  const mentionsDocumentsExplicitly =
    Boolean(params.hasDirectAttachmentInTurn) ||
    Boolean(params.referencedDocumentName) ||
    Boolean(params.referencedChapterOrPage) ||
    /\b(my\s+(?:pdf|document|documents|textbook|notes?|file|files|uploaded|study\s+materials?|workspace)|according\s+to\s+my|in\s+the\s+uploaded|from\s+my\s+(?:pdf|textbook|notes?|document)|this\s+(?:pdf|document|chapter|file)|explain\s+the\s+(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))\s+chapter)\b/i.test(
      lower
    );

  const shouldUseDocumentRag =
    hasDocs &&
    (mentionsDocumentsExplicitly || Boolean(params.isTopicFoundInDocuments));

  const isComparisonOrAnalysis =
    /\b(compare|comparison|contrast|relationship\s+between|difference\s+between|differentiate|distinguish\s+between|similarities\s+and\s+differences|analyze\s+the\s+main\s+arguments)\b/i.test(
      lower
    );

  const isWritingOrSummarization =
    /\b(summarize|summarise|summary|essay|outline|write\s+a|draft\s+a|revision\s+notes|key\s+takeaways)\b/i.test(
      lower
    );

  const isConceptExplanation =
    /\b(explain|what\s+is|what\s+are|define|how\s+does|why\s+does|concept\s+of|meaning\s+of)\b/i.test(
      lower
    );

  // Determine Answering Mode (MODE_A through MODE_E)
  let answeringMode: KnowledgeAnsweringMode = 'MODE_A_GENERAL_KNOWLEDGE';
  let requiresWebSearch = false;
  let requiresUrlContext = false;
  let requiresDocumentRag = false;

  const hasUrlTarget = allValidUrls.length > 0;

  if (
    (shouldUseDocumentRag && (requestsCurrentInfo || hasUrlTarget)) ||
    (hasUrlTarget && requestsCurrentInfo && /\b(compare|also\s+search|latest)\b/i.test(lower))
  ) {
    // MODE E: Hybrid Learning (combines uploaded documents + web research / URLs)
    answeringMode = 'MODE_E_HYBRID_LEARNING';
    requiresDocumentRag = shouldUseDocumentRag;
    requiresWebSearch = webEnabled && requestsCurrentInfo;
    requiresUrlContext = hasUrlTarget;
  } else if (hasUrlTarget || invalidUrls.length > 0) {
    // MODE C: URL Analysis
    answeringMode = 'MODE_C_URL_ANALYSIS';
    requiresUrlContext = hasUrlTarget;
    requiresWebSearch = webEnabled && requestsCurrentInfo;
  } else if (shouldUseDocumentRag || mentionsDocumentsExplicitly) {
    // MODE D: Document-Based Learning
    answeringMode = 'MODE_D_DOCUMENT_LEARNING';
    requiresDocumentRag = true;
  } else if (requestsCurrentInfo && webEnabled) {
    // MODE B: Web Research
    answeringMode = 'MODE_B_WEB_RESEARCH';
    requiresWebSearch = true;
  } else {
    // MODE A: General Knowledge
    answeringMode = 'MODE_A_GENERAL_KNOWLEDGE';
  }

  // Determine Primary & Secondary Academic Intents
  const secondaryIntents: AcademicIntentType[] = [];
  let primaryIntent: AcademicIntentType = 'general_academic_question';

  if (answeringMode === 'MODE_E_HYBRID_LEARNING') {
    primaryIntent = 'multi_source_hybrid_question';
  } else if (answeringMode === 'MODE_C_URL_ANALYSIS') {
    primaryIntent = 'url_based_question';
  } else if (mathAnalysis.isCalculationRequest) {
    primaryIntent = 'calculation_request';
  } else if (mathAnalysis.isMathOrScienceProblem) {
    primaryIntent = 'math_or_science_problem';
  } else if (answeringMode === 'MODE_D_DOCUMENT_LEARNING') {
    primaryIntent = 'uploaded_document_question';
  } else if (answeringMode === 'MODE_B_WEB_RESEARCH') {
    primaryIntent = /\b(research|literature|studies|sources)\b/i.test(lower)
      ? 'research_request'
      : 'current_information_request';
  } else if (isFollowUp) {
    primaryIntent = 'follow_up_question';
  } else if (isComparisonOrAnalysis) {
    primaryIntent = 'comparison_or_analysis';
  } else if (isWritingOrSummarization) {
    primaryIntent = 'writing_or_summarization';
  } else if (isConceptExplanation) {
    primaryIntent = 'concept_explanation';
  }

  if (isFollowUp && primaryIntent !== 'follow_up_question') {
    secondaryIntents.push('follow_up_question');
  }
  if (isComparisonOrAnalysis && primaryIntent !== 'comparison_or_analysis') {
    secondaryIntents.push('comparison_or_analysis');
  }
  if ( isWritingOrSummarization && primaryIntent !== 'writing_or_summarization') {
    secondaryIntents.push('writing_or_summarization');
  }
  if (mathAnalysis.isMathOrScienceProblem && primaryIntent !== 'math_or_science_problem') {
    secondaryIntents.push('math_or_science_problem');
  }

  const reasoningSummary = [
    `Mode: ${answeringMode}`,
    `Primary Intent: ${primaryIntent}`,
    requiresDocumentRag ? 'RAG: enabled' : null,
    requiresWebSearch ? 'Google Search Grounding: enabled' : null,
    requiresUrlContext ? `URL Context: ${allValidUrls.length} URL(s)` : null,
    mathAnalysis.isCalculationRequest ? 'Calculation Tool: enabled' : null
  ]
    .filter(Boolean)
    .join(' | ');

  return {
    primaryIntent,
    secondaryIntents,
    answeringMode,
    requiresWebSearch,
    requiresUrlContext,
    requiresDocumentRag,
    requiresCalculationTool: mathAnalysis.isCalculationRequest || mathAnalysis.isMathOrScienceProblem,
    detectedUrls: allValidUrls,
    invalidUrls,
    detectedMathExpressions: mathAnalysis.candidateExpressions,
    isFollowUp,
    referencedDocumentHint: params.referencedDocumentName || undefined,
    referencedChapterOrPageHint: params.referencedChapterOrPage || undefined,
    reasoningSummary
  };
}
