-- =================================================================================
-- STUDYWEB INTELLIGENT AI TUTOR & HYBRID RAG MIGRATION (IDEMPOTENT & NON-DESTRUCTIVE)
-- =================================================================================
-- Extends existing StudyWeb tables (workspaces, workspace_files, documents,
-- document_chunks, embeddings) and ensures full support for:
--   1. Document Intelligence & Hybrid RAG (vector + full-text keyword search)
--   2. Persistent AI Tutor Conversations, Messages & Rolling Summaries
--   3. Authorized User Preferences & Study Personalization
--   4. Auditable Tool Execution Logs
--   5. Strict Row Level Security (RLS) & Workspace Isolation
-- =================================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- ---------------------------------------------------------------------------------
-- 1. EXTEND DOCUMENTS & DOCUMENT_CHUNKS FOR RICH CITATIONS & RELIABILITY
-- ---------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.documents
  ADD COLUMN IF NOT EXISTS file_size_bytes BIGINT,
  ADD COLUMN IF NOT EXISTS mime_type TEXT,
  ADD COLUMN IF NOT EXISTS storage_path TEXT,
  ADD COLUMN IF NOT EXISTS content_hash TEXT,
  ADD COLUMN IF NOT EXISTS page_count INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0;

ALTER TABLE IF EXISTS public.document_chunks
  ADD COLUMN IF NOT EXISTS document_name TEXT,
  ADD COLUMN IF NOT EXISTS section_title TEXT,
  ADD COLUMN IF NOT EXISTS chunk_index INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS content TEXT;

-- Backfill document_chunks.content from text if needed
DO $$ BEGIN
  UPDATE public.document_chunks SET content = text WHERE content IS NULL AND text IS NOT NULL;
EXCEPTION WHEN OTHERS THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_documents_user_ws ON public.documents(user_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_documents_content_hash ON public.documents(user_id, workspace_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_idx ON public.document_chunks(document_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_document_chunks_fts ON public.document_chunks USING gin (to_tsvector('english', COALESCE(text, '')));

-- ---------------------------------------------------------------------------------
-- 2. PERSISTENT CONVERSATIONS, MESSAGES & ROLLING SUMMARIES
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Study Conversation',
  rolling_summary TEXT DEFAULT '',
  key_definitions JSONB DEFAULT '[]'::jsonb,
  message_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.ai_conversations ADD COLUMN IF NOT EXISTS rolling_summary TEXT DEFAULT '';
ALTER TABLE public.ai_conversations ADD COLUMN IF NOT EXISTS key_definitions JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.ai_conversations ADD COLUMN IF NOT EXISTS message_count INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  source_metadata JSONB DEFAULT '{}'::jsonb,
  attachment_references JSONB DEFAULT '[]'::jsonb,
  tool_metadata JSONB DEFAULT '[]'::jsonb,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.ai_messages ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.ai_messages ADD COLUMN IF NOT EXISTS source_metadata JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.ai_messages ADD COLUMN IF NOT EXISTS attachment_references JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.ai_messages ADD COLUMN IF NOT EXISTS tool_metadata JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.ai_messages ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.conversation_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE CASCADE UNIQUE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  summary_text TEXT NOT NULL DEFAULT '',
  preserved_definitions JSONB DEFAULT '[]'::jsonb,
  active_topic TEXT DEFAULT '',
  last_summarized_message_count INTEGER DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ---------------------------------------------------------------------------------
-- 3. USER PREFERENCES & PERSONALIZATION
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  explanation_difficulty TEXT DEFAULT 'adaptive' CHECK (explanation_difficulty IN ('beginner', 'intermediate', 'advanced', 'adaptive')),
  study_level TEXT DEFAULT 'high_school_or_university',
  preferred_language TEXT DEFAULT 'English',
  subject_interests JSONB DEFAULT '[]'::jsonb,
  learning_goals TEXT DEFAULT '',
  enable_web_research BOOLEAN DEFAULT true,
  enable_citation_highlights BOOLEAN DEFAULT true,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ---------------------------------------------------------------------------------
-- 4. TOOL EXECUTION LOGS
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tool_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_arguments JSONB DEFAULT '{}'::jsonb,
  tool_status TEXT NOT NULL CHECK (tool_status IN ('success', 'error', 'timeout', 'rejected')),
  execution_ms INTEGER DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_ws ON public.ai_conversations(user_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created ON public.ai_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tool_execution_logs_user ON public.tool_execution_logs(user_id, created_at DESC);

-- ---------------------------------------------------------------------------------
-- 5. HYBRID SEMANTIC + FULL-TEXT VECTOR SEARCH RPC
-- ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_documents_hybrid(
  query_embedding vector(768),
  p_query_text TEXT DEFAULT '',
  match_threshold FLOAT DEFAULT 0.28,
  match_count INTEGER DEFAULT 10,
  p_workspace_id UUID DEFAULT NULL,
  p_document_ids UUID[] DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  workspace_id UUID,
  document_name TEXT,
  page_number INTEGER,
  section_title TEXT,
  chunk_index INTEGER,
  text TEXT,
  vector_similarity FLOAT,
  keyword_score FLOAT,
  combined_score FLOAT
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required for match_documents_hybrid';
  END IF;

  RETURN QUERY
  WITH scored_chunks AS (
    SELECT
      dc.id AS chunk_id,
      dc.document_id,
      dc.workspace_id,
      COALESCE(dc.document_name, d.name, 'Study Material') AS document_name,
      COALESCE(dc.page_number, 1) AS page_number,
      COALESCE(dc.section_title, dc.topic, 'Section') AS section_title,
      COALESCE(dc.chunk_index, 0) AS chunk_index,
      dc.text,
      (1.0 - (e.vector <=> query_embedding))::FLOAT AS v_sim,
      CASE
        WHEN LENGTH(TRIM(COALESCE(p_query_text, ''))) > 1 THEN
          LEAST(
            1.0,
            ts_rank_cd(
              to_tsvector('english', COALESCE(dc.text, '')),
              websearch_to_tsquery('english', p_query_text)
            ) * 2.5
          )::FLOAT
        ELSE 0.0::FLOAT
      END AS k_score
    FROM public.document_chunks dc
    JOIN public.embeddings e ON e.chunk_id = dc.id
    LEFT JOIN public.documents d ON d.id = dc.document_id
    WHERE dc.user_id = auth.uid()
      AND (p_workspace_id IS NULL OR dc.workspace_id = p_workspace_id)
      AND (p_document_ids IS NULL OR dc.document_id = ANY(p_document_ids))
  )
  SELECT
    sc.chunk_id,
    sc.document_id,
    sc.workspace_id,
    sc.document_name,
    sc.page_number,
    sc.section_title,
    sc.chunk_index,
    sc.text,
    sc.v_sim AS vector_similarity,
    sc.k_score AS keyword_score,
    (sc.v_sim * 0.75 + sc.k_score * 0.25)::FLOAT AS combined_score
  FROM scored_chunks sc
  WHERE sc.v_sim >= match_threshold OR sc.k_score > 0.05
  ORDER BY (sc.v_sim * 0.75 + sc.k_score * 0.25) DESC
  LIMIT LEAST(match_count, 25);
END;
$$;

REVOKE ALL ON FUNCTION public.match_documents_hybrid(vector(768), text, float, integer, uuid, uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.match_documents_hybrid(vector(768), text, float, integer, uuid, uuid[]) TO authenticated;

-- ---------------------------------------------------------------------------------
-- 6. STRICT ROW LEVEL SECURITY (RLS) POLICIES FOR NEW TABLES
-- ---------------------------------------------------------------------------------
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_execution_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ai_conversations" ON public.ai_conversations;
CREATE POLICY "Users manage own ai_conversations"
  ON public.ai_conversations FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON TABLE public.ai_conversations FROM anon;

DROP POLICY IF EXISTS "Users manage own ai_messages" ON public.ai_messages;
CREATE POLICY "Users manage own ai_messages"
  ON public.ai_messages FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON TABLE public.ai_messages FROM anon;

DROP POLICY IF EXISTS "Users manage own conversation_summaries" ON public.conversation_summaries;
CREATE POLICY "Users manage own conversation_summaries"
  ON public.conversation_summaries FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON TABLE public.conversation_summaries FROM anon;

DROP POLICY IF EXISTS "Users manage own user_preferences" ON public.user_preferences;
CREATE POLICY "Users manage own user_preferences"
  ON public.user_preferences FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON TABLE public.user_preferences FROM anon;

DROP POLICY IF EXISTS "Users view own tool_execution_logs" ON public.tool_execution_logs;
CREATE POLICY "Users view own tool_execution_logs"
  ON public.tool_execution_logs FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own tool_execution_logs" ON public.tool_execution_logs;
CREATE POLICY "Users insert own tool_execution_logs"
  ON public.tool_execution_logs FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON TABLE public.tool_execution_logs FROM anon;

NOTIFY pgrst, 'reload schema';

COMMIT;
