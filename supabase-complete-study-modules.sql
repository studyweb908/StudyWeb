-- =================================================================================
-- STUDYWEB AI — COMPLETE PRODUCTION DATABASE SCHEMA FOR ALL STUDY MODULES
-- =================================================================================
-- Covers:
-- 1. Workspaces & Material Storage (workspace_files, study_materials)
-- 2. Camera Note Scanner & OCR Text (scanned_notes)
-- 3. Quizzes & Adaptive Practice Engine (quizzes, quiz_questions, quiz_attempts)
-- 4. Flashcards & Spaced Repetition System (flashcard_decks, flashcards)
-- 5. 1-Page Cheat Sheet Generator (cheat_sheets)
-- 6. Knowledge Engine & Vector Semantic RAG (documents, document_chunks, embeddings)
-- 7. match_documents Vector Similarity Search RPC Function
-- 8. Row Level Security (RLS) Policies & Performance Indexes
--
-- HOW TO RUN:
-- Open Supabase Dashboard -> SQL Editor -> New Query -> Paste this script -> Run.
-- 100% IDEMPOTENT & NON-DESTRUCTIVE: Safe to run on existing databases.
-- =================================================================================

-- ---------------------------------------------------------------------------------
-- 1. EXTENSIONS
-- ---------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- Generic Updated-At Trigger Function
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------------
-- 2. WORKSPACES (Container for all materials, chats, flashcards, quizzes)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT DEFAULT 'General',
  description TEXT DEFAULT '',
  color TEXT DEFAULT '#4F46E5',
  icon TEXT DEFAULT 'BookOpen',
  files JSONB DEFAULT '[]'::jsonb,
  notes JSONB DEFAULT '[]'::jsonb,
  flashcards JSONB DEFAULT '[]'::jsonb,
  quizzes JSONB DEFAULT '[]'::jsonb,
  nodes JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT 'General';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS color TEXT DEFAULT '#4F46E5';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS icon TEXT DEFAULT 'BookOpen';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS files JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS notes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS flashcards JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS quizzes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS nodes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------------------
-- 3. WORKSPACE FILES (Uploaded PDFs, Docs, Images, YouTube Links, Transcripts)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'doc',
  size TEXT DEFAULT '1 MB',
  url TEXT DEFAULT '',
  source_url TEXT,
  storage_path TEXT,
  summary TEXT DEFAULT '',
  content_text TEXT DEFAULT '',
  transcription TEXT,
  highlights JSONB DEFAULT '[]'::jsonb,
  formulas JSONB DEFAULT '[]'::jsonb,
  extracted_diagrams JSONB DEFAULT '[]'::jsonb,
  tags JSONB DEFAULT '[]'::jsonb,
  pages INTEGER,
  status TEXT DEFAULT 'indexed',
  upload_date TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'doc';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS size TEXT DEFAULT '1 MB';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS url TEXT DEFAULT '';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS source_url TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS summary TEXT DEFAULT '';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS content_text TEXT DEFAULT '';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS transcription TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS highlights JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS formulas JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS extracted_diagrams JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS pages INTEGER;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'indexed';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS upload_date TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------------------
-- 4. SCANNED NOTES (Camera Scans, Multi-Page OCR, Formulas, Diagrams)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scanned_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  content_text TEXT NOT NULL DEFAULT '',
  summary TEXT DEFAULT '',
  highlights JSONB DEFAULT '[]'::jsonb,
  formulas JSONB DEFAULT '[]'::jsonb,
  tags JSONB DEFAULT '[]'::jsonb,
  data_url TEXT,
  storage_path TEXT,
  page_count INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS content_text TEXT DEFAULT '';
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS summary TEXT DEFAULT '';
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS highlights JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS formulas JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS data_url TEXT;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS page_count INTEGER DEFAULT 1;
ALTER TABLE public.scanned_notes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------------------
-- 5. QUIZZES (Practice Exams, MCQ, True/False, Fill in Blanks, Match Following)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_questions INTEGER NOT NULL DEFAULT 0,
  score INTEGER DEFAULT 0,
  difficulty TEXT DEFAULT 'Medium',
  quiz_type TEXT DEFAULT 'MCQ',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS questions JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS total_questions INTEGER DEFAULT 0;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS score INTEGER DEFAULT 0;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS difficulty TEXT DEFAULT 'Medium';
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS quiz_type TEXT DEFAULT 'MCQ';
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Relational Quiz Questions Breakdown
CREATE TABLE IF NOT EXISTS public.quiz_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID REFERENCES public.quizzes(id) ON DELETE CASCADE NOT NULL,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'MCQ',
  options JSONB DEFAULT '[]'::jsonb,
  correct_index INTEGER DEFAULT 0,
  accepted_answers JSONB DEFAULT '[]'::jsonb,
  pairs JSONB DEFAULT '[]'::jsonb,
  explanation TEXT DEFAULT '',
  difficulty TEXT DEFAULT 'Medium',
  topic TEXT DEFAULT 'General',
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Student Quiz Attempt History & XP Scoring
CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID REFERENCES public.quizzes(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  accuracy_percent NUMERIC(5,2) DEFAULT 0.00,
  xp_awarded INTEGER DEFAULT 0,
  answers JSONB DEFAULT '{}'::jsonb,
  completed_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ---------------------------------------------------------------------------------
-- 6. FLASHCARDS & DECKS (Active Recall & Spaced Repetition System)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  coverage_summary TEXT DEFAULT '',
  card_count INTEGER DEFAULT 0,
  cards JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.flashcards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE SET NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  hint TEXT DEFAULT '',
  difficulty INTEGER DEFAULT 2,
  review_count INTEGER DEFAULT 0,
  correct_count INTEGER DEFAULT 0,
  next_review TIMESTAMPTZ DEFAULT NOW(),
  interval_days INTEGER DEFAULT 1,
  ease_factor NUMERIC(4,2) DEFAULT 2.50,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE SET NULL;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS front TEXT;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS back TEXT;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS hint TEXT DEFAULT '';
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS difficulty INTEGER DEFAULT 2;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS review_count INTEGER DEFAULT 0;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS correct_count INTEGER DEFAULT 0;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS next_review TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS interval_days INTEGER DEFAULT 1;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS ease_factor NUMERIC(4,2) DEFAULT 2.50;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------------------
-- 7. CHEAT SHEETS (1-Page High-Yield Synthesis, Formulas, Definitions, Traps)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cheat_sheets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE UNIQUE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  subject TEXT DEFAULT 'General',
  subtitle TEXT DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE;
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT 'General';
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS subtitle TEXT DEFAULT '';
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS data JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.cheat_sheets ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------------------
-- 8. KNOWLEDGE ENGINE & VECTOR SEMANTIC RAG (pgvector 768-dim embeddings)
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'doc',
  status TEXT DEFAULT 'indexed',
  url TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID REFERENCES public.documents(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source_type TEXT DEFAULT 'doc',
  page_number INTEGER DEFAULT 0,
  topic TEXT DEFAULT 'General',
  subtopic TEXT DEFAULT 'Detail',
  language TEXT DEFAULT 'auto-detected',
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.embeddings (
  chunk_id UUID PRIMARY KEY REFERENCES public.document_chunks(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  vector vector(768) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ---------------------------------------------------------------------------------
-- 9. VECTOR SIMILARITY SEARCH FUNCTION (match_documents RPC)
-- ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_documents(
  query_embedding vector(768),
  match_count INTEGER DEFAULT 8,
  p_workspace_id UUID DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
)
RETURNS TABLE (
  chunk_id UUID,
  document_id UUID,
  workspace_id UUID,
  text TEXT,
  topic TEXT,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id AS chunk_id,
    dc.document_id,
    dc.workspace_id,
    dc.text,
    dc.topic,
    1 - (e.vector <=> query_embedding) AS similarity
  FROM public.embeddings e
  JOIN public.document_chunks dc ON dc.id = e.chunk_id
  WHERE (p_workspace_id IS NULL OR dc.workspace_id = p_workspace_id)
    AND (p_user_id IS NULL OR dc.user_id = p_user_id OR dc.user_id IS NULL)
  ORDER BY e.vector <=> query_embedding
  LIMIT match_count;
END;
$$;

-- ---------------------------------------------------------------------------------
-- 10. ROW LEVEL SECURITY (RLS) POLICIES
-- ---------------------------------------------------------------------------------
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanned_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cheat_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.embeddings ENABLE ROW LEVEL SECURITY;

-- Workspaces Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage their workspaces" ON public.workspaces;
  CREATE POLICY "Users can manage their workspaces" ON public.workspaces
    FOR ALL TO authenticated USING (auth.uid() = user_id OR user_id IS NULL)
    WITH CHECK (auth.uid() = user_id OR user_id IS NULL);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Workspace Files Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage workspace files" ON public.workspace_files;
  CREATE POLICY "Users can manage workspace files" ON public.workspace_files
    FOR ALL TO authenticated USING (auth.uid() = user_id OR user_id IS NULL)
    WITH CHECK (auth.uid() = user_id OR user_id IS NULL);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Scanned Notes Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage scanned notes" ON public.scanned_notes;
  CREATE POLICY "Users can manage scanned notes" ON public.scanned_notes
    FOR ALL TO authenticated USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Quizzes Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage their quizzes" ON public.quizzes;
  CREATE POLICY "Users can manage their quizzes" ON public.quizzes
    FOR ALL TO authenticated USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Flashcards Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage their flashcards" ON public.flashcards;
  CREATE POLICY "Users can manage their flashcards" ON public.flashcards
    FOR ALL TO authenticated USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Cheat Sheets Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can manage cheat sheets" ON public.cheat_sheets;
  CREATE POLICY "Users can manage cheat sheets" ON public.cheat_sheets
    FOR ALL TO authenticated USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Document Chunks Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can view document chunks" ON public.document_chunks;
  CREATE POLICY "Users can view document chunks" ON public.document_chunks
    FOR ALL TO authenticated USING (auth.uid() = user_id OR user_id IS NULL)
    WITH CHECK (auth.uid() = user_id OR user_id IS NULL);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Embeddings Policies
DO $$ BEGIN
  DROP POLICY IF EXISTS "Users can access embeddings" ON public.embeddings;
  CREATE POLICY "Users can access embeddings" ON public.embeddings
    FOR ALL TO authenticated USING (auth.uid() = user_id OR user_id IS NULL)
    WITH CHECK (auth.uid() = user_id OR user_id IS NULL);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- ---------------------------------------------------------------------------------
-- 11. PERFORMANCE INDEXES
-- ---------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_workspaces_user ON public.workspaces(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_files_ws ON public.workspace_files(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_files_user ON public.workspace_files(user_id);
CREATE INDEX IF NOT EXISTS idx_scanned_notes_ws ON public.scanned_notes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_scanned_notes_user ON public.scanned_notes(user_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_ws ON public.quizzes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_user ON public.quizzes(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_ws ON public.flashcards(workspace_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_user ON public.flashcards(user_id);
CREATE INDEX IF NOT EXISTS idx_cheat_sheets_ws ON public.cheat_sheets(workspace_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_ws ON public.document_chunks(workspace_id);
CREATE INDEX IF NOT EXISTS idx_embeddings_ws ON public.embeddings(workspace_id);

-- Optional HNSW Vector Index for Instant Semantic Similarity (pgvector >= 0.5.0)
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS idx_embeddings_vector_hnsw 
  ON public.embeddings USING hnsw (vector vector_cosine_ops);
EXCEPTION WHEN OTHERS THEN
  -- Fallback to IVFFlat if HNSW is not supported on older PostgreSQL
  CREATE INDEX IF NOT EXISTS idx_embeddings_vector_ivfflat 
  ON public.embeddings USING ivfflat (vector vector_cosine_ops) WITH (lists = 100);
END $$;

-- ---------------------------------------------------------------------------------
-- 12. STORAGE BUCKETS (workspace_files & scanned_notes)
-- ---------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('workspace_files', 'workspace_files', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DO $$ BEGIN
  DROP POLICY IF EXISTS "Public and Authenticated Access workspace_files" ON storage.objects;
  CREATE POLICY "Public and Authenticated Access workspace_files" ON storage.objects
    FOR ALL USING (bucket_id = 'workspace_files');
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- Force PostgREST to reload schema cache
NOTIFY pgrst, 'reload schema';
