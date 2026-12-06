import { GoogleGenAI } from '@google/genai';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  selectModelForWorkload,
  buildSafeModelConfig,
  checkAndRecordUserUsage
} from './modelConfig.js';
import {
  classifyTutorIntentAndMode,
  IntentClassificationResult,
  KnowledgeAnsweringMode
} from './intentClassifier.js';
import {
  searchAuthorizedUserDocumentsHybrid,
  RetrievedDocumentPassage,
  formatDocumentChunkCitation
} from './documentRagService.js';
import {
  resolveConversationContext,
  ConversationMessage
} from './conversationMemoryService.js';
import {
  TUTOR_FUNCTION_DECLARATIONS,
  executeRegisteredTutorTool,
  ToolActivityEvent,
  ToolCallLogEntry
} from './toolRegistry.js';
import {
  extractWebGroundingCitations,
  verifyAndSanitizeTutorResponse,
  VerifiedTutorCitation
} from './verificationEngine.js';
import {
  precomputePromptCalculations,
  PrecomputedPromptCalculation
} from './calculationService.js';
import { scrapeWebPage } from '../studyMaterialPipeline.js';

export interface TutorOrchestratorInput {
  ai: GoogleGenAI;
  supabase: SupabaseClient | null;
  userId: string;
  workspaceId?: string | null;
  conversationId?: string | null;
  prompt: string;
  history?: ConversationMessage[];
  documentIds?: string[];
  candidateMaterials?: Array<{
    id?: string;
    name: string;
    type?: string;
    userId?: string;
    workspaceId?: string;
    status?: string;
    summary?: string;
    highlights?: string[];
    formulas?: string[];
    transcription?: string;
    contentText?: string;
    pages?: number;
  }>;
  enableWebResearch?: boolean;
  inlineAttachment?: {
    mimeType: string;
    dataBase64: string;
    fileName?: string;
  } | null;
  workspaceContextBlock?: string;
  onToolActivity?: (event: ToolActivityEvent) => void;
}

export interface TutorOrchestratorOutput {
  responseText: string;
  classification: IntentClassificationResult;
  answeringMode: KnowledgeAnsweringMode;
  citations: VerifiedTutorCitation[];
  retrievedPassages: RetrievedDocumentPassage[];
  toolLogs: ToolCallLogEntry[];
  toolActivities: ToolActivityEvent[];
  modelUsed: string;
  verificationPassed: boolean;
}

function buildSystemInstructionForMode(params: {
  classification: IntentClassificationResult;
  educationLevel: string;
  preferredExplanationStyle: string;
  rollingSummary: string;
  keyDefinitions: Record<string, string>;
  retrievedPassages: RetrievedDocumentPassage[];
  scrapedUrlBlocks: Array<{ url: string; text: string; accessible: boolean; error?: string }>;
  precomputedCalculations?: PrecomputedPromptCalculation[];
  workspaceContextBlock?: string;
}): string {
  const {
    classification,
    educationLevel,
    preferredExplanationStyle,
    rollingSummary,
    keyDefinitions,
    retrievedPassages,
    scrapedUrlBlocks,
    precomputedCalculations = [],
    workspaceContextBlock
  } = params;

  const modeDescriptions: Record<KnowledgeAnsweringMode, string> = {
    MODE_A_GENERAL_KNOWLEDGE:
      'MODE A (General Academic Knowledge): Answer using deep subject-matter mastery, logical reasoning, worked examples, and accurate LaTeX equations without unnecessary external web searches.',
    MODE_B_WEB_RESEARCH:
      'MODE B (Web Research with Google Search Grounding): Use real Google Search grounding to retrieve current, reliable external information. Distinguish established facts from conflicting claims and include clickable source citations. Never invent URLs or publication dates.',
    MODE_C_URL_ANALYSIS:
      'MODE C (URL Analysis): Analyze the supplied URL(s) using the retrieved webpage content and Gemini URL Context. Base your answer strictly on the actual accessible source and clearly report if a URL could not be accessed.',
    MODE_D_DOCUMENT_LEARNING:
      'MODE D (Document-Based RAG Learning): Prioritize the student’s uploaded study materials provided below. Ground every claim in the retrieved passages and cite them inline using their exact badge format such as [Document Name, Page X] or [Document Name, Section: Y]. Do not introduce external textbook facts as if they appeared in the uploaded document. If the uploaded document does not contain the requested information, state that limitation clearly.',
    MODE_E_HYBRID_LEARNING:
      'MODE E (Hybrid Multi-Source Learning): Combine the student’s uploaded study material passages with external research/URL sources. Clearly distinguish which statements come from the student’s uploaded document (citing [Document Name, Page X]) and which come from external research (citing the external source).'
  };

  let docContextSection = '';
  if (retrievedPassages.length > 0) {
    const formattedPassages = retrievedPassages
      .map((p, idx) => {
        const badge = formatDocumentChunkCitation(p);
        return `--- Retrieved Passage #${idx + 1} ${badge} (Relevance: ${p.combinedScore.toFixed(2)}) ---\n${p.content}`;
      })
      .join('\n\n');
    docContextSection = `\n\n### AUTHORIZED UPLOADED STUDY MATERIAL PASSAGES\nUse these retrieved passages to ground your answer and cite them using their exact bracketed badge:\n\n${formattedPassages}`;
  }

  let urlContextSection = '';
  if (scrapedUrlBlocks.length > 0) {
    const blocks = scrapedUrlBlocks
      .map((u) =>
        u.accessible
          ? `--- Accessible URL Source (${u.url}) ---\n${u.text}`
          : `--- Inaccessible URL Source (${u.url}) ---\nStatus: Could not retrieve webpage (${u.error || 'inaccessible'}). Do NOT pretend to have read this URL.`
      )
      .join('\n\n');
    urlContextSection = `\n\n### SUPPLIED URL ANALYSIS CONTEXT\n${blocks}`;
  }

  let calcContextSection = '';
  if (precomputedCalculations.length > 0) {
    const calcBlocks = precomputedCalculations
      .map(
        (c, i) =>
          `--- Verified Calculation #${i + 1} (Tool: ${c.toolName}) ---\nExpression: ${c.expressionOrSummary}\nVerified Result: ${c.formattedResult}\nSteps:\n${c.steps.map((s) => `- ${s}`).join('\n')}`
      )
      .join('\n\n');
    calcContextSection = `\n\n### DETERMINISTICALLY VERIFIED CALCULATIONS\nUse these exact verified numerical results and steps in your explanation:\n${calcBlocks}`;
  }

  const definitionsText =
    Object.keys(keyDefinitions).length > 0
      ? `\n\n### ESTABLISHED DEFINITIONS IN THIS CONVERSATION\n${Object.entries(keyDefinitions)
          .map(([k, v]) => `- **${k}**: ${v}`)
          .join('\n')}`
      : '';

  const summarySection = rollingSummary
    ? `\n\n### EARLIER CONVERSATION SUMMARY\n${rollingSummary}`
    : '';

  return `You are the StudyWeb Intelligent AI Tutor, an authoritative, source-aware, tool-using academic AI assistant.

### ACTIVE ANSWERING MODE & INTENT
- Detected Intent: ${classification.primaryIntent} (Secondary: ${classification.secondaryIntents.join(', ') || 'none'})
- Active Knowledge Mode: ${modeDescriptions[classification.answeringMode]}
- Student Profile: Education Level = ${educationLevel}, Preferred Style = ${preferredExplanationStyle}

### REASONING & VERIFICATION PROTOCOL
Before finalizing your explanation:
1. Identify the exact academic question and all sub-questions asked by the student.
2. When numerical or mathematical calculations are involved, invoke the \`calculate_expression\`, \`convert_units\`, or \`verify_calculation\` tool to verify the exact numeric result rather than guessing arithmetic.
3. When the question refers to the student's uploaded PDFs, notes, or chapters and additional sections are needed, invoke \`search_user_documents\` or \`retrieve_document_sections\`.
4. Verify that every unit, sign, formula, and citation is consistent before writing the conclusion.

### EDUCATIONAL RESPONSE STRUCTURE
Adapt your response naturally to the question type (never use robotic boilerplate headers):
- **Direct Answer / Core Concept**: Start with a clear, direct answer or definition.
- **Step-by-Step Explanation / Derivation**: Break down mechanisms, derivations, or proofs logically.
- **Mathematical & Scientific Formatting**: Format inline math with \`$...$\` and display equations with \`$$...$$\` (for example, $$a = \\frac{v - u}{t}$$). Define variables and include SI units at every step.
- **Concrete Examples & Analogies**: Provide a clear real-world or academic example when explaining abstract concepts.
- **Source Attribution**:
  - For uploaded study materials, cite inline as \`[Document Name, Page X]\` or \`[Document Name, Section: Y]\`.
  - For web research or URLs, cite the real verified source title and URL. Never invent citations, authors, dates, or page numbers.
${workspaceContextBlock ? `\n\n### WORKSPACE CONTEXT\n${workspaceContextBlock}` : ''}${summarySection}${definitionsText}${calcContextSection}${docContextSection}${urlContextSection}`;
}

/**
 * Executes a complete, source-aware, tool-using AI Tutor orchestration turn (Phases 2–7).
 */
export async function executeIntelligentTutorTurn(
  input: TutorOrchestratorInput
): Promise<TutorOrchestratorOutput> {
  const toolActivities: ToolActivityEvent[] = [];
  const toolLogs: ToolCallLogEntry[] = [];
  const collectedPassages: RetrievedDocumentPassage[] = [];

  const recordActivity = (
    step: ToolActivityEvent['step'],
    label: string,
    status: ToolActivityEvent['status'],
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
    input.onToolActivity?.(evt);
  };

  // Step 0: Rate check
  const rateCheck = checkAndRecordUserUsage(input.userId || 'anonymous', input.prompt.length);
  if (!rateCheck.allowed) {
    throw new Error(rateCheck.reason || 'Rate limit exceeded.');
  }

  // Step 1: Emit real "Understanding your question" activity & resolve conversation memory
  recordActivity('understanding_question', 'Understanding your question', 'started');

  const memoryContext = await resolveConversationContext({
    ai: input.ai,
    supabase: input.supabase,
    userId: input.userId,
    workspaceId: input.workspaceId,
    prompt: input.prompt,
    history: input.history
  });

  // Check if user has uploaded documents in this workspace or candidateMaterials
  let hasUploadedDocuments =
    (Array.isArray(input.documentIds) && input.documentIds.length > 0) ||
    (Array.isArray(input.candidateMaterials) && input.candidateMaterials.length > 0);

  if (!hasUploadedDocuments) {
    // Also check if hybrid search finds any ingested documents for this user/workspace
    const quickProbe = await searchAuthorizedUserDocumentsHybrid({
      query: input.prompt,
      userId: input.userId,
      workspaceId: input.workspaceId,
      candidateMaterials: input.candidateMaterials,
      supabase: input.supabase,
      topK: 6,
      similarityThreshold: 0.2
    });
    if (quickProbe.totalChunksSearched > 0) {
      hasUploadedDocuments = true;
    }
    for (const p of quickProbe.matches) {
      if (!collectedPassages.some((existing) => existing.chunkId === p.chunkId)) {
        collectedPassages.push(p);
      }
    }
  }

  // Classify intent & knowledge mode
  const classification = classifyTutorIntentAndMode({
    prompt: input.prompt,
    conversationHistory: input.history,
    hasAccessibleDocuments: hasUploadedDocuments,
    hasDirectAttachmentInTurn: Boolean(input.inlineAttachment),
    webResearchEnabled: input.enableWebResearch !== false,
    isTopicFoundInDocuments: collectedPassages.length > 0
  });

  recordActivity(
    'understanding_question',
    'Understanding your question',
    'completed',
    `Intent: ${classification.primaryIntent} (${classification.answeringMode})`
  );

  // Step 1.5: Run deterministic calculation engine if math/numerical problem detected
  const precomputedCalculations = precomputePromptCalculations(input.prompt);
  if (precomputedCalculations.length > 0) {
    for (const calc of precomputedCalculations) {
      recordActivity(
        'performing_calculations',
        'Performing calculations',
        'started',
        calc.expressionOrSummary,
        calc.toolName
      );
      toolLogs.push({
        toolName: calc.toolName,
        args: { expression: calc.expressionOrSummary },
        status: 'success',
        executionTimeMs: 2,
        summary: `${calc.expressionOrSummary} => ${calc.formattedResult}`
      });
      recordActivity(
        'performing_calculations',
        'Performing calculations',
        'completed',
        `${calc.expressionOrSummary} = ${calc.formattedResult}`,
        calc.toolName
      );
    }
  }

  // Step 2: Pre-retrieve relevant document passages if MODE_D, MODE_E, or user has documents in workspace
  if (
    (classification.requiresDocumentRag ||
      classification.answeringMode === 'MODE_D_DOCUMENT_LEARNING' ||
      classification.answeringMode === 'MODE_E_HYBRID_LEARNING' ||
      hasUploadedDocuments) &&
    collectedPassages.length === 0
  ) {
    recordActivity(
      'searching_study_materials',
      'Searching your study materials',
      'started',
      input.prompt.slice(0, 80)
    );

    const initialSearch = await searchAuthorizedUserDocumentsHybrid({
      supabase: input.supabase,
      userId: input.userId,
      workspaceId: input.workspaceId,
      candidateMaterials: input.candidateMaterials,
      query: input.prompt,
      topK: 6,
      similarityThreshold: 0.18
    });

    for (const p of initialSearch.matches) {
      if (!collectedPassages.some((existing) => existing.chunkId === p.chunkId)) {
        collectedPassages.push(p);
      }
    }

    recordActivity(
      'searching_study_materials',
      'Searching your study materials',
      'completed',
      `Retrieved ${initialSearch.matches.length} passage(s)`
    );
  } else if (collectedPassages.length > 0) {
    recordActivity(
      'searching_study_materials',
      'Searching your study materials',
      'completed',
      `Retrieved ${collectedPassages.length} passage(s)`
    );
  }

  // Step 3: URL validation & retrieval if MODE_C or URLs detected
  const scrapedUrlBlocks: Array<{
    url: string;
    text: string;
    accessible: boolean;
    error?: string;
  }> = [];

  if (classification.detectedUrls.length > 0 || classification.invalidUrls.length > 0) {
    recordActivity(
      'researching_external_sources',
      'Researching external sources',
      'started',
      [...classification.detectedUrls, ...classification.invalidUrls.map((u) => u.url)].join(', ')
    );

    for (const inv of classification.invalidUrls) {
      scrapedUrlBlocks.push({
        url: inv.url,
        text: '',
        accessible: false,
        error: inv.reason || 'Invalid or restricted URL'
      });
    }

    for (const validUrl of classification.detectedUrls) {
      try {
        const scraped = await scrapeWebPage(validUrl);
        const scrapedText = typeof scraped === 'string' ? scraped : (scraped?.text || scraped?.description || '');
        if (scrapedText && scrapedText.trim().length > 40) {
          scrapedUrlBlocks.push({
            url: validUrl,
            text: scrapedText.slice(0, 12000),
            accessible: true
          });
        } else {
          scrapedUrlBlocks.push({
            url: validUrl,
            text: '',
            accessible: false,
            error: 'Page returned empty or protected content'
          });
        }
      } catch (err: any) {
        scrapedUrlBlocks.push({
          url: validUrl,
          text: '',
          accessible: false,
          error: err?.message || 'Unable to fetch URL'
        });
      }
    }

    recordActivity(
      'researching_external_sources',
      'Researching external sources',
      'completed',
      `Inspected ${classification.detectedUrls.length + classification.invalidUrls.length} URL(s)`
    );
  } else if (classification.requiresWebSearch && input.enableWebResearch !== false) {
    recordActivity(
      'researching_external_sources',
      'Researching external sources',
      'started',
      'Google Search Grounding enabled'
    );
  }

  // Step 4: Configure model, tools, and system instructions
  const requiresDeepReasoning =
    classification.requiresCalculationTool ||
    classification.primaryIntent === 'math_or_science_problem' ||
    classification.primaryIntent === 'comparison_or_analysis' ||
    classification.primaryIntent === 'multi_source_hybrid_question';

  const modelRouting = selectModelForWorkload(
    requiresDeepReasoning
      ? 'deep_academic_reasoning'
      : classification.requiresWebSearch || classification.requiresUrlContext
      ? 'tool_and_research'
      : 'general_tutoring',
    {
      hasMediaAttachment: Boolean(input.inlineAttachment),
      deepResearch: classification.requiresWebSearch
    }
  );

  const tools: any[] = [{ functionDeclarations: TUTOR_FUNCTION_DECLARATIONS }];
  const useGoogleSearch =
    input.enableWebResearch !== false &&
    (classification.requiresWebSearch ||
      classification.answeringMode === 'MODE_B_WEB_RESEARCH' ||
      classification.answeringMode === 'MODE_E_HYBRID_LEARNING');

  const useUrlContext =
    classification.detectedUrls.length > 0 &&
    (classification.answeringMode === 'MODE_C_URL_ANALYSIS' ||
      classification.answeringMode === 'MODE_E_HYBRID_LEARNING');

  if (useGoogleSearch) {
    tools.push({ googleSearch: {} });
  }
  if (useUrlContext) {
    tools.push({ urlContext: {} });
  }

  const systemInstruction = buildSystemInstructionForMode({
    classification,
    educationLevel: memoryContext.userProfile.educationLevel,
    preferredExplanationStyle: memoryContext.userProfile.preferredExplanationStyle,
    rollingSummary: memoryContext.rollingSummary,
    keyDefinitions: memoryContext.keyDefinitions,
    retrievedPassages: collectedPassages,
    scrapedUrlBlocks,
    precomputedCalculations,
    workspaceContextBlock: input.workspaceContextBlock
  });

  // Build conversation contents for Gemini
  const contents: any[] = [];
  for (const msg of memoryContext.recentMessages) {
    const text = String(msg.content || '').trim();
    if (!text) continue;
    contents.push({
      role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
      parts: [{ text }]
    });
  }

  const currentUserParts: any[] = [];
  if (input.inlineAttachment && input.inlineAttachment.dataBase64) {
    recordActivity(
      'analyzing_uploaded_document',
      'Analyzing the uploaded document',
      'started',
      input.inlineAttachment.fileName || input.inlineAttachment.mimeType
    );
    currentUserParts.push({
      inlineData: {
        mimeType: input.inlineAttachment.mimeType,
        data: input.inlineAttachment.dataBase64
      }
    });
  }
  currentUserParts.push({
    text: memoryContext.resolvedPrompt || input.prompt
  });

  contents.push({
    role: 'user',
    parts: currentUserParts
  });

  const baseConfig = buildSafeModelConfig(modelRouting.primaryModel, {
    systemInstruction,
    thinkingLevel: modelRouting.thinkingLevel,
    tools,
    includeServerSideToolInvocations: useGoogleSearch || useUrlContext
  });

  // Step 5: Multi-step tool execution loop (up to 4 iterations)
  let currentResponse: any = null;
  let iteration = 0;
  const maxToolIterations = 4;

  while (iteration < maxToolIterations) {
    iteration++;
    currentResponse = await input.ai.models.generateContent({
      model: modelRouting.primaryModel,
      contents,
      config: baseConfig
    });

    const functionCalls = currentResponse?.functionCalls;
    if (!Array.isArray(functionCalls) || functionCalls.length === 0) {
      break;
    }

    // Add model response turn containing the functionCall parts
    const candidateContent = currentResponse?.candidates?.[0]?.content;
    if (candidateContent) {
      contents.push(candidateContent);
    }

    const functionResponseParts: any[] = [];
    for (const call of functionCalls) {
      const toolName = String(call.name || '');
      const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
        string,
        unknown
      >;

      const toolOutput = await executeRegisteredTutorTool({
        toolName,
        args: toolArgs,
        context: {
          supabase: input.supabase,
          userId: input.userId,
          workspaceId: input.workspaceId,
          documentIds: input.documentIds,
          conversationHistory: input.history,
          onToolActivity: (evt) => {
            toolActivities.push(evt);
            input.onToolActivity?.(evt);
          }
        },
        collectedPassages,
        toolLogs
      });

      functionResponseParts.push({
        functionResponse: {
          name: toolName,
          id: call.id,
          response: toolOutput
        }
      });
    }

    contents.push({
      role: 'user',
      parts: functionResponseParts
    });
  }

  if (useGoogleSearch) {
    recordActivity(
      'researching_external_sources',
      'Researching external sources',
      'completed',
      'Completed external grounding search'
    );
  }
  if (input.inlineAttachment) {
    recordActivity(
      'analyzing_uploaded_document',
      'Analyzing the uploaded document',
      'completed'
    );
  }

  // Step 6: Verification Pass (Phase 5)
  recordActivity('verifying_answer', 'Verifying the answer', 'started');

  const rawResponseText = String(currentResponse?.text || '').trim();
  const webGroundingCitations = extractWebGroundingCitations(currentResponse);

  const verificationReport = verifyAndSanitizeTutorResponse({
    rawResponseText,
    userPrompt: input.prompt,
    answeringMode: classification.answeringMode,
    retrievedPassages: collectedPassages,
    webGroundingCitations,
    explicitUrls: [
      ...classification.detectedUrls.map((url) => ({
        url,
        valid: true,
        content: scrapedUrlBlocks.find((b) => b.url === url)?.text
      })),
      ...classification.invalidUrls.map((inv) => ({
        url: inv.url,
        valid: false
      }))
    ]
  });

  recordActivity('verifying_answer', 'Verifying the answer', 'completed');

  return {
    responseText: verificationReport.verifiedResponseText,
    classification,
    answeringMode: classification.answeringMode,
    citations: verificationReport.verifiedCitations,
    retrievedPassages: collectedPassages,
    toolLogs,
    toolActivities,
    modelUsed: modelRouting.primaryModel,
    verificationPassed: verificationReport.verificationPassed
  };
}
