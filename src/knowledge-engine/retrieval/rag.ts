import { createClient } from '@supabase/supabase-js';
import { generateEmbedding } from '../utils/embeddings.js';
import { getServerGeminiApiKey } from '../../utils/serverEnv.js';
import { toValidUuid } from '../../utils/uuid.js';

function sanitizeBearerHeader(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== 'string' || authHeader.length >= 4000) return undefined;
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return undefined;
  const trimmed = authHeader.trim();
  const token = trimmed.replace(/^Bearer\s+/i, '').trim();
  if (!token || token === 'undefined' || token === 'null') return undefined;
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (payload && typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 10_000) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${token}`;
}

function getSupabaseClient(authHeader?: string) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Supabase credentials not configured.');
  }
  const safeAuth = sanitizeBearerHeader(authHeader);
  const options = safeAuth ? { global: { headers: { Authorization: safeAuth } } } : {};
  return createClient(supabaseUrl, supabaseKey, options);
}

function getGeminiApiKey(): string | null {
  return getServerGeminiApiKey();
}

export async function retrieveKnowledge(workspaceId: string, userId: string, query: string, topK: number = 8, ai: any = null, filesFallback: any[] = [], notesFallback: any[] = [], authHeader?: string): Promise<string> {
  let queryEmbedding: number[] | null = null;
  const apiKey = getGeminiApiKey();
  if (ai && query.trim() && apiKey) {
    queryEmbedding = await generateEmbedding(query, apiKey);
  }

  let knowledgeContext = "=== STUDYWEB ADVANCED RAG KNOWLEDGE GRAPH RETRIEVAL ===\n";
  knowledgeContext += "The following structured knowledge chunks were extracted from the user's workspace documents and notes. Use ONLY this information to generate your response. If the answer is not contained here, state that it's not covered by the workspace knowledge.\n\n";

  const normWsId = workspaceId ? toValidUuid(workspaceId) : null;
  let resolvedUserId: string | null = (userId && userId !== 'local-user') ? toValidUuid(userId) : null;
  if (!resolvedUserId && authHeader) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (payload && payload.sub) {
          resolvedUserId = toValidUuid(payload.sub);
        }
      }
    } catch {}
  }

  try {
    const supabase = getSupabaseClient(authHeader);
    
    if (queryEmbedding) {
      const vectorStr = '[' + queryEmbedding.join(',') + ']';
      const { data, error } = await supabase.rpc('match_documents', {
        query_embedding: vectorStr,
        match_count: topK,
        p_workspace_id: normWsId,
        p_user_id: resolvedUserId
      });
      
      if (!error && data && data.length > 0) {
        data.forEach((chunk: any, index: number) => {
           knowledgeContext += `[KNOWLEDGE NODE ${index + 1} | Confidence: ${((chunk.similarity || 0) * 100).toFixed(1)}%]\n${chunk.text}\n\n`;
        });
        return knowledgeContext;
      }
    }

    // Fallback query if no embeddings or vector match returned 0
    let chunksQuery = supabase
      .from('document_chunks')
      .select('id, text, topic, source_type');
    if (normWsId) {
      chunksQuery = chunksQuery.eq('workspace_id', normWsId);
    }
    if (resolvedUserId) {
      chunksQuery = chunksQuery.eq('user_id', resolvedUserId);
    }
    let { data, error } = await chunksQuery.limit(topK);

    if ((!data || data.length === 0) && normWsId && resolvedUserId) {
      const wsChunksRes = await supabase
        .from('document_chunks')
        .select('id, text, topic, source_type')
        .eq('workspace_id', normWsId)
        .limit(topK);
      data = wsChunksRes.data;
      error = wsChunksRes.error;
    }
      
    if (!error && data && data.length > 0) {
      const scored = (data || []).map((row: any) => {
        const setA = new Set(query.toLowerCase().split(' '));
        const setB = new Set((row.text as string || "").toLowerCase().split(' '));
        const intersection = new Set([...setA].filter(x => setB.has(x)));
        const score = intersection.size / (setA.size + setB.size - intersection.size);
        return { ...row, score };
      });
      scored.sort((a, b) => b.score - a.score);
      scored.forEach((chunk: any, index: number) => {
         knowledgeContext += `[KNOWLEDGE NODE ${index + 1} | Confidence: ${(chunk.score * 100).toFixed(1)}%]\n${chunk.text}\n\n`;
      });
      return knowledgeContext;
    }

    // Direct fallback query to workspace_files table in Supabase
    if (normWsId) {
      const { data: wsFiles, error: wsFilesErr } = await supabase
        .from('workspace_files')
        .select('id, name, type, summary, highlights, formulas, transcription, content_text')
        .eq('workspace_id', normWsId)
        .limit(16);

      if (wsFiles && wsFiles.length > 0) {
        let index = 1;
        let retrievedCount = 0;
        wsFiles.forEach((file: any) => {
          const parts: string[] = [];
          if (file.summary) parts.push(`Summary: ${file.summary}`);
          if (Array.isArray(file.highlights) && file.highlights.length > 0) parts.push(`Key Takeaways:\n- ${file.highlights.join('\n- ')}`);
          if (Array.isArray(file.formulas) && file.formulas.length > 0) parts.push(`Formulas & Equations:\n- ${file.formulas.join('\n- ')}`);
          const body = file.transcription || file.content_text || '';
          if (body) parts.push(`Document Content / OCR Notes:\n${body.slice(0, 8000)}`);
          const textContent = parts.join('\n\n');
          if (textContent) {
            knowledgeContext += `[KNOWLEDGE NODE ${index++} | Source: "${file.name}"]\n${textContent}\n\n`;
            retrievedCount++;
          }
        });
        if (retrievedCount > 0) {
          return knowledgeContext;
        }
      }
    }
  } catch (err) {
    console.error("[RAG DB Retrieval Error]:", err);
  }

  // Pure fallback if database fails or is empty
  let hasFallback = false;
  let index = 1;
  if (notesFallback && notesFallback.length > 0) {
    for (const note of notesFallback.slice(0, 3)) {
      hasFallback = true;
      knowledgeContext += `[KNOWLEDGE NODE ${index++} | Source: "${note.title}"]\n${note.content}\n\n`;
    }
  }
  if (filesFallback && filesFallback.length > 0) {
    for (const file of filesFallback.slice(0, 5)) {
      const parts: string[] = [];
      if (file.summary && typeof file.summary === 'string') parts.push(`Summary: ${file.summary}`);
      if (Array.isArray(file.highlights) && file.highlights.length > 0) parts.push(`Key Takeaways:\n- ${file.highlights.join('\n- ')}`);
      if (Array.isArray(file.formulas) && file.formulas.length > 0) parts.push(`Formulas & Equations:\n- ${file.formulas.join('\n- ')}`);
      const richBody = file.transcription || file.contentText || '';
      if (richBody && typeof richBody === 'string') parts.push(`Detailed Study Notes / Transcript:\n${richBody.slice(0, 8000)}`);
      const fallbackText = parts.join('\n\n') || file.name;
      if (fallbackText) {
         hasFallback = true;
         knowledgeContext += `[KNOWLEDGE NODE ${index++} | Source: "${file.name}"]\n${fallbackText}\n\n`;
      }
    }
  }
  
  if (!hasFallback) {
    return "No documents or notes exist in this workspace to retrieve knowledge from.";
  }

  return knowledgeContext;
}
