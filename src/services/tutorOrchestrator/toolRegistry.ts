import { FunctionDeclaration, Type } from '@google/genai';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  calculateDeterministicExpression,
  convertScientificUnits,
  verifyEquationOrCalculation
} from './calculationService.js';
import {
  searchAuthorizedUserDocumentsHybrid,
  retrieveDocumentSectionsByCriteria,
  formatDocumentChunkCitation,
  RetrievedDocumentPassage
} from './documentRagService.js';
import { ConversationMessage } from './conversationMemoryService.js';

export interface ToolExecutionContext {
  supabase: SupabaseClient | null;
  userId?: string | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
  documentIds?: string[];
  conversationHistory?: ConversationMessage[];
  onToolActivity?: (activity: ToolActivityEvent) => void;
}

export interface ToolActivityEvent {
  step:
    | 'understanding_question'
    | 'searching_study_materials'
    | 'analyzing_uploaded_document'
    | 'researching_external_sources'
    | 'performing_calculations'
    | 'verifying_answer';
  label: string;
  toolName?: string;
  status: 'started' | 'completed' | 'failed';
  timestamp: string;
  detail?: string;
}

export interface ToolCallLogEntry {
  toolName: string;
  args: Record<string, unknown>;
  status: 'success' | 'error';
  executionTimeMs: number;
  summary: string;
}

/**
 * Gemini Function Declarations for all required Phase 4 educational tools.
 */
export const TUTOR_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_user_documents',
    description:
      'Searches the authenticated student’s uploaded study materials, PDFs, notes, and textbooks in the current workspace using hybrid semantic vector and keyword retrieval. Returns passages with document names, page numbers, and section titles.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'The academic search query or key concept to search for inside the uploaded documents.'
        },
        limit: {
          type: Type.NUMBER,
          description: 'Maximum number of document passages to retrieve (default 6, max 12).'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'retrieve_document_sections',
    description:
      'Retrieves specific pages, chapters, or section titles from the student’s uploaded study documents (for example, page 12 or Chapter 3).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pageNumber: {
          type: Type.NUMBER,
          description: 'Optional specific page number to retrieve from the document.'
        },
        sectionQuery: {
          type: Type.STRING,
          description: 'Optional chapter or section title keyword (e.g. "Chapter 3", "Introduction", "Cell Respiration").'
        },
        documentId: {
          type: Type.STRING,
          description: 'Optional specific document ID if targeting a single uploaded document.'
        }
      }
    }
  },
  {
    name: 'calculate_expression',
    description:
      'Evaluates a mathematical, algebraic, statistical, or scientific formula deterministically without approximation errors. Supports arithmetic, exponents (^), roots (sqrt), trig (sin, cos, tan), logarithms (ln, log10), factorials, and statistics (mean, median, std_dev, variance) as well as variable bindings.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Mathematical expression to evaluate, e.g. "(25 - 5) / 5" or "0.5 * m * v^2" or "mean(12, 15, 18, 21)".'
        },
        variablesJson: {
          type: Type.STRING,
          description: 'Optional JSON object mapping variable names to numeric values, e.g. "{\"m\": 2.5, \"v\": 10}".'
        },
        unit: {
          type: Type.STRING,
          description: 'Optional unit of the result, e.g. "m/s^2", "J", "N", "mol/L".'
        }
      },
      required: ['expression']
    }
  },
  {
    name: 'convert_units',
    description:
      'Converts a numeric quantity between physical, scientific, or engineering units (length, mass, time, velocity, temperature, energy, pressure, angle, force).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        value: {
          type: Type.NUMBER,
          description: 'The numeric value to convert.'
        },
        fromUnit: {
          type: Type.STRING,
          description: 'Source unit, e.g. "km/h", "C", "kJ", "atm", "cm".'
        },
        toUnit: {
          type: Type.STRING,
          description: 'Target unit, e.g. "m/s", "K", "J", "Pa", "m".'
        }
      },
      required: ['value', 'fromUnit', 'toUnit']
    }
  },
  {
    name: 'verify_calculation',
    description:
      'Verifies an equation or checks whether two sides of a mathematical derivation are numerically equal.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        leftExpression: {
          type: Type.STRING,
          description: 'Left-hand side expression or derived formula.'
        },
        rightExpression: {
          type: Type.STRING,
          description: 'Right-hand side expression or expected numerical answer.'
        },
        variablesJson: {
          type: Type.STRING,
          description: 'Optional JSON object mapping variables to numeric values for substitution check.'
        }
      },
      required: ['leftExpression', 'rightExpression']
    }
  },
  {
    name: 'get_workspace_context',
    description:
      'Retrieves the student’s current StudyWeb workspace metadata, uploaded document catalog, active notes, and flashcard sets.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeDocumentList: {
          type: Type.BOOLEAN,
          description: 'Whether to list all uploaded documents available in this workspace.'
        }
      }
    }
  },
  {
    name: 'retrieve_conversation_context',
    description:
      'Retrieves earlier turns and key definitions from the active tutoring conversation to resolve follow-up questions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        lookbackTurns: {
          type: Type.NUMBER,
          description: 'Number of previous conversation messages to inspect (default 6).'
        }
      }
    }
  },
  {
    name: 'retrieve_study_progress',
    description:
      'Retrieves the authenticated student’s study progress, quiz mastery scores, weak topics, and study streak.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topicFilter: {
          type: Type.STRING,
          description: 'Optional subject or topic keyword to filter mastery records.'
        }
      }
    }
  }
];

/**
 * Executes an authenticated tool invocation requested by Gemini, enforcing user/workspace isolation
 * and emitting real-time tool activity events.
 */
export async function executeRegisteredTutorTool(
  paramsOrToolName:
    | {
        toolName: string;
        args: Record<string, unknown>;
        context: ToolExecutionContext;
        collectedPassages?: RetrievedDocumentPassage[];
        toolLogs?: ToolCallLogEntry[];
      }
    | string,
  maybeArgs?: Record<string, unknown>,
  maybeContext?: Partial<ToolExecutionContext> & Record<string, any>
): Promise<Record<string, unknown>> {
  const isObjectCall = typeof paramsOrToolName === 'object' && paramsOrToolName !== null;
  const toolName = isObjectCall ? paramsOrToolName.toolName : String(paramsOrToolName || '');
  const args = isObjectCall ? paramsOrToolName.args || {} : maybeArgs || {};
  const context: ToolExecutionContext = isObjectCall
    ? paramsOrToolName.context
    : {
        supabase: maybeContext?.supabase ?? null,
        userId: maybeContext?.userId ?? undefined,
        workspaceId: maybeContext?.workspaceId ?? undefined,
        workspaceName: maybeContext?.workspaceName ?? undefined,
        documentIds: maybeContext?.documentIds ?? undefined,
        conversationHistory: maybeContext?.conversationHistory ?? [],
        onToolActivity: maybeContext?.onToolActivity
      };
  const collectedPassages =
    (isObjectCall && Array.isArray(paramsOrToolName.collectedPassages)
      ? paramsOrToolName.collectedPassages
      : []);
  const toolLogs =
    (isObjectCall && Array.isArray(paramsOrToolName.toolLogs)
      ? paramsOrToolName.toolLogs
      : []);
  const startedAt = Date.now();

  const emitActivity = (
    step: ToolActivityEvent['step'],
    label: string,
    status: ToolActivityEvent['status'],
    detail?: string
  ) => {
    context.onToolActivity?.({
      step,
      label,
      toolName,
      status,
      timestamp: new Date().toISOString(),
      detail
    });
  };

  try {
    let resultPayload: Record<string, unknown>;

    switch (toolName) {
      case 'search_user_documents': {
        const query = String(args.query || '').trim();
        const limit = Math.min(12, Math.max(1, Number(args.limit) || 6));
        emitActivity(
          'searching_study_materials',
          'Searching your study materials',
          'started',
          query.slice(0, 80)
        );

        const searchResult = await searchAuthorizedUserDocumentsHybrid({
          supabase: context.supabase,
          userId: context.userId,
          workspaceId: context.workspaceId,
          query,
          topK: limit,
          similarityThreshold: 0.2
        });
        const passages = searchResult.matches;

        for (const p of passages) {
          if (!collectedPassages.some((existing) => existing.chunkId === p.chunkId)) {
            collectedPassages.push(p);
          }
        }

        emitActivity(
          'searching_study_materials',
          'Searching your study materials',
          'completed',
          `Found ${passages.length} relevant passage(s)`
        );

        resultPayload = {
          foundCount: passages.length,
          passages: passages.map((p) => ({
            citation: formatDocumentChunkCitation(p),
            documentName: p.documentName,
            pageNumber: p.pageNumber,
            sectionTitle: p.sectionTitle,
            similarityScore: Number(p.combinedScore.toFixed(3)),
            content: p.content
          })),
          note:
            passages.length === 0
              ? 'No matching passages were found in the user’s uploaded study materials for this query.'
              : 'Cite every passage used with its exact citation badge [Document Name, Page X].'
        };
        break;
      }

      case 'retrieve_document_sections': {
        const pageNumber = args.pageNumber != null ? Number(args.pageNumber) : null;
        const sectionQuery = args.sectionQuery ? String(args.sectionQuery) : null;
        const docId = args.documentId ? String(args.documentId) : undefined;

        emitActivity(
          'analyzing_uploaded_document',
          'Analyzing the uploaded document',
          'started',
          sectionQuery || (pageNumber ? `Page ${pageNumber}` : 'Document sections')
        );

        const passages = await retrieveDocumentSectionsByCriteria({
          supabase: context.supabase,
          userId: context.userId,
          workspaceId: context.workspaceId,
          documentIds: docId ? [docId] : context.documentIds,
          pageNumber,
          sectionQuery,
          limit: 8
        });

        for (const p of passages) {
          if (!collectedPassages.some((existing) => existing.chunkId === p.chunkId)) {
            collectedPassages.push(p);
          }
        }

        emitActivity(
          'analyzing_uploaded_document',
          'Analyzing the uploaded document',
          'completed',
          `Retrieved ${passages.length} section(s)`
        );

        resultPayload = {
          foundCount: passages.length,
          sections: passages.map((p) => ({
            citation: formatDocumentChunkCitation(p),
            documentName: p.documentName,
            pageNumber: p.pageNumber,
            sectionTitle: p.sectionTitle,
            content: p.content
          }))
        };
        break;
      }

      case 'calculate_expression': {
        const expression = String(args.expression || '').trim();
        let variables: Record<string, number> = {};
        if (args.variablesJson && typeof args.variablesJson === 'string') {
          try {
            const parsed = JSON.parse(args.variablesJson);
            if (parsed && typeof parsed === 'object') {
              variables = parsed as Record<string, number>;
            }
          } catch {
            // ignore invalid JSON
          }
        }
        const unit = args.unit ? String(args.unit) : undefined;

        emitActivity(
          'performing_calculations',
          'Performing calculations',
          'started',
          expression
        );

        const calcResult = calculateDeterministicExpression({
          expression,
          variables,
          unit
        });

        emitActivity(
          'performing_calculations',
          'Performing calculations',
          'completed',
          `${expression} = ${calcResult.formattedResult || calcResult.error || ''}`
        );

        resultPayload = {
          ...calcResult
        };
        break;
      }

      case 'convert_units': {
        const value = Number(args.value);
        const fromUnit = String(args.fromUnit || '');
        const toUnit = String(args.toUnit || '');

        emitActivity(
          'performing_calculations',
          'Performing calculations',
          'started',
          `Converting ${value} ${fromUnit} to ${toUnit}`
        );

        const conversion = convertScientificUnits(value, fromUnit, toUnit);

        emitActivity(
          'performing_calculations',
          'Performing calculations',
          'completed',
          conversion.formattedResult || conversion.error || ''
        );

        resultPayload = {
          ...conversion
        };
        break;
      }

      case 'verify_calculation': {
        const leftExpression = String(args.leftExpression || '');
        const rightExpression = String(args.rightExpression || '');
        let variables: Record<string, number> = {};
        if (args.variablesJson && typeof args.variablesJson === 'string') {
          try {
            const parsed = JSON.parse(args.variablesJson);
            if (parsed && typeof parsed === 'object') {
              variables = parsed as Record<string, number>;
            }
          } catch {
            // ignore
          }
        }

        emitActivity(
          'verifying_answer',
          'Verifying the answer',
          'started',
          `${leftExpression} vs ${rightExpression}`
        );

        const verification = verifyEquationOrCalculation({
          lhsExpression: leftExpression,
          rhsExpression: rightExpression,
          variables
        });

        emitActivity(
          'verifying_answer',
          'Verifying the answer',
          'completed',
          verification.explanation
        );

        resultPayload = {
          ...verification
        };
        break;
      }

      case 'get_workspace_context': {
        const docs: Array<{ id: string; title: string; processingStatus?: string }> = [];
        if (context.supabase && context.userId && context.userId !== 'anonymous') {
          let docQuery = context.supabase
            .from('documents')
            .select('id, title, processing_status, page_count, created_at')
            .eq('user_id', context.userId)
            .order('created_at', { ascending: false })
            .limit(15);
          if (context.workspaceId) {
            docQuery = docQuery.eq('workspace_id', context.workspaceId);
          }
          const { data } = await docQuery;
          if (Array.isArray(data)) {
            for (const d of data) {
              docs.push({
                id: String(d.id),
                title: String(d.title || 'Untitled Document'),
                processingStatus: String(d.processing_status || 'completed')
              });
            }
          }
        }
        resultPayload = {
          workspaceId: context.workspaceId || 'default',
          uploadedDocumentCount: docs.length,
          uploadedDocuments: docs
        };
        break;
      }

      case 'retrieve_conversation_context': {
        const lookback = Math.min(12, Math.max(1, Number(args.lookbackTurns) || 6));
        const recent = (context.conversationHistory || []).slice(-lookback);
        resultPayload = {
          messageCount: recent.length,
          recentTurns: recent.map((m) => ({
            role: m.role,
            content: String(m.content || '').slice(0, 450)
          }))
        };
        break;
      }

      case 'retrieve_study_progress': {
        const records: Array<Record<string, unknown>> = [];
        if (context.supabase && context.userId && context.userId !== 'anonymous') {
          const { data } = await context.supabase
            .from('user_progress')
            .select('topic, mastery_score, weak_areas, updated_at')
            .eq('user_id', context.userId)
            .order('updated_at', { ascending: false })
            .limit(10);
          if (Array.isArray(data)) {
            records.push(...data);
          }
        }
        resultPayload = {
          progressRecordCount: records.length,
          records
        };
        break;
      }

      default:
        resultPayload = {
          error: `Unsupported tool '${toolName}'.`
        };
    }

    const elapsed = Date.now() - startedAt;
    toolLogs.push({
      toolName,
      args,
      status: 'success',
      executionTimeMs: elapsed,
      summary: JSON.stringify(resultPayload).slice(0, 240)
    });

    if (context.supabase && context.userId && context.userId !== 'anonymous') {
      void Promise.resolve(
        context.supabase.from('tool_execution_logs').insert({
          user_id: context.userId,
          workspace_id: context.workspaceId || null,
          tool_name: toolName,
          tool_input: args,
          tool_output_summary: JSON.stringify(resultPayload).slice(0, 400),
          status: 'success',
          execution_time_ms: elapsed
        })
      ).catch(() => undefined);
    }

    return resultPayload;
  } catch (err: any) {
    const elapsed = Date.now() - startedAt;
    const errMsg = err?.message || 'Tool execution failed';
    toolLogs.push({
      toolName,
      args,
      status: 'error',
      executionTimeMs: elapsed,
      summary: errMsg
    });
    return {
      success: false,
      error: errMsg
    };
  }
}
