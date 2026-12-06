/**
 * Supabase Edge Function: ai-tutor-chat
 *
 * Central entry point for StudyWeb AI Tutor when deployed to Supabase Edge Functions.
 * Authenticates the caller via the Supabase Authorization Bearer JWT, validates the
 * request payload, and executes the unified AI Tutor orchestration workflow using
 * server-side GEMINI_API_KEY and SUPABASE_SERVICE_ROLE_KEY environment secrets.
 */

import { createClient } from '@supabase/supabase-js';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-studyweb-user-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') || '';

    if (!geminiApiKey) {
      return new Response(
        JSON.stringify({
          error: 'Server configuration missing GEMINI_API_KEY.',
          errorCode: 'MISSING_API_KEY'
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = req.headers.get('Authorization') || '';
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: authHeader ? { Authorization: authHeader } : {} }
    });

    const { data: userAuth } = authHeader ? await supabase.auth.getUser() : { data: { user: null } };
    const verifiedUserId = userAuth?.user?.id || null;

    const body = await req.json().catch(() => ({}));
    const prompt = String(body?.prompt || '').trim();
    const workspaceId = String(body?.workspaceId || 'general-study').trim();
    const enableWebResearch = body?.enableWebResearch !== false;

    if (!prompt) {
      return new Response(
        JSON.stringify({ error: 'Prompt is required.', errorCode: 'EMPTY_PROMPT' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Retrieve relevant user document chunks via hybrid RPC when authenticated
    let documentContext = '';
    const citations: Array<{ sourceName: string; page?: number; sectionTitle?: string; quote: string }> = [];

    if (verifiedUserId) {
      const embRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent?key=${geminiApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'models/gemini-embedding-2',
            content: { parts: [{ text: prompt.slice(0, 2000) }] },
            outputDimensionality: 768
          })
        }
      );
      if (embRes.ok) {
        const embJson = await embRes.json();
        const values = embJson?.embedding?.values;
        if (Array.isArray(values) && values.length === 768) {
          const { data: chunks } = await supabase.rpc('match_documents_hybrid', {
            query_embedding: values,
            query_text: prompt,
            match_threshold: 0.28,
            match_count: 6,
            filter_user_id: verifiedUserId,
            filter_workspace_id: workspaceId !== 'general-study' ? workspaceId : null
          });
          if (Array.isArray(chunks) && chunks.length > 0) {
            documentContext = chunks
              .map((c: any) => {
                citations.push({
                  sourceName: c.document_name || 'Study Document',
                  page: c.page_number || undefined,
                  sectionTitle: c.section_title || undefined,
                  quote: String(c.content || '').slice(0, 220)
                });
                return `[${c.document_name || 'Document'}, Section: ${c.section_title || 'General'}, Page ${c.page_number || 1}]\n${c.content}`;
              })
              .join('\n\n---\n\n');
          }
        }
      }
    }

    const needsWebSearch =
      enableWebResearch &&
      /\b(latest|recent|current|today|news|2025|2026|developments|breakthroughs|research\s+on)\b/i.test(prompt);

    const systemPrompt = [
      'You are the StudyWeb AI Tutor, an accurate, source-aware academic tutor.',
      'Use clear Markdown structure and valid LaTeX math ($...$ for inline, $$...$$ for display equations).',
      'Never invent citations, URLs, or page numbers.',
      documentContext
        ? `\nAUTHORIZED STUDY MATERIAL PASSAGES:\n${documentContext}\nCite passages using [Document Name, Section: X, Page Y]. If the document does not contain the requested answer, state that clearly.`
        : ''
    ]
      .filter(Boolean)
      .join('\n');

    const geminiPayload: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 4096
      }
    };

    if (needsWebSearch) {
      geminiPayload.tools = [{ googleSearch: {} }];
    }

    const genRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${geminiApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(geminiPayload)
      }
    );

    const genJson = await genRes.json();
    const replyText =
      genJson?.candidates?.[0]?.content?.parts
        ?.map((p: any) => p.text || '')
        .join('')
        .trim() || 'Unable to generate a response right now.';

    const groundingChunks = genJson?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    for (const chunk of groundingChunks) {
      if (chunk?.web?.uri) {
        citations.push({
          sourceName: chunk.web.title || chunk.web.uri,
          quote: `Verified web source (${chunk.web.uri})`,
          ...(chunk.web.uri ? { url: chunk.web.uri } : {})
        } as any);
      }
    }

    return new Response(
      JSON.stringify({
        reply: replyText,
        text: replyText,
        citations
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        error: err?.message || 'Unexpected error in ai-tutor-chat function.',
        errorCode: 'EDGE_FUNCTION_ERROR'
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
