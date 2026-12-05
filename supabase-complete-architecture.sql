-- =============================================================================
-- STUDYWEB COMPLETE SUPABASE ARCHITECTURE, MIGRATION & RLS SECURITY SCRIPT
-- Safe, Idempotent, Non-Destructive SQL for Supabase SQL Editor
-- =============================================================================

-- =============================================================================
-- SECTION 1: EXTENSIONS
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- =============================================================================
-- SECTION 2: TABLES (CREATE IF NOT EXISTS & SAFE NON-DESTRUCTIVE ALTERATIONS)
-- =============================================================================

-- 2A. USER PROFILES (public.profiles)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT DEFAULT '',
  email TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  grade_level TEXT DEFAULT '',
  study_goal TEXT DEFAULT '',
  preferred_subjects TEXT[] DEFAULT '{}'::TEXT[],
  xp INTEGER DEFAULT 0,
  level INTEGER DEFAULT 1,
  streak_days INTEGER DEFAULT 0,
  study_minutes INTEGER DEFAULT 0,
  onboarding_completed BOOLEAN DEFAULT FALSE,
  onboarding_data JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS grade_level TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS study_goal TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS preferred_subjects TEXT[] DEFAULT '{}'::TEXT[];
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS xp INTEGER DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS level INTEGER DEFAULT 1;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS streak_days INTEGER DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS study_minutes INTEGER DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS onboarding_data JSONB DEFAULT '{}'::JSONB;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2B. WORKSPACES (public.workspaces)
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Untitled Workspace',
  subject TEXT DEFAULT 'General',
  description TEXT DEFAULT '',
  color_theme TEXT DEFAULT 'indigo',
  cover_image TEXT DEFAULT '',
  emoji TEXT DEFAULT '🧬',
  visibility TEXT DEFAULT 'private',
  template TEXT DEFAULT 'custom',
  pinned BOOLEAN DEFAULT FALSE,
  favorite BOOLEAN DEFAULT FALSE,
  streak INTEGER DEFAULT 1,
  study_hours NUMERIC DEFAULT 0,
  last_opened TIMESTAMPTZ DEFAULT NOW(),
  is_for_sale BOOLEAN DEFAULT FALSE,
  price NUMERIC,
  files JSONB DEFAULT '[]'::JSONB,
  flashcards JSONB DEFAULT '[]'::JSONB,
  quizzes JSONB DEFAULT '[]'::JSONB,
  notes JSONB DEFAULT '[]'::JSONB,
  planner_tasks JSONB DEFAULT '[]'::JSONB,
  nodes JSONB DEFAULT '[]'::JSONB,
  links JSONB DEFAULT '[]'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Untitled Workspace';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT 'General';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS color_theme TEXT DEFAULT 'indigo';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS cover_image TEXT DEFAULT '';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS emoji TEXT DEFAULT '🧬';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS visibility TEXT DEFAULT 'private';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS template TEXT DEFAULT 'custom';
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS pinned BOOLEAN DEFAULT FALSE;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS favorite BOOLEAN DEFAULT FALSE;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS streak INTEGER DEFAULT 1;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS study_hours NUMERIC DEFAULT 0;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS last_opened TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS is_for_sale BOOLEAN DEFAULT FALSE;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS price NUMERIC;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS files JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS flashcards JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS quizzes JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS notes JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS planner_tasks JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS nodes JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS links JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2C. WORKSPACE MATERIALS & FILES (public.workspace_files & public.workspace_materials)
CREATE TABLE IF NOT EXISTS public.workspace_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Untitled Document',
  original_file_name TEXT DEFAULT '',
  type TEXT DEFAULT 'doc',
  size TEXT DEFAULT '1 KB',
  url TEXT,
  storage_path TEXT,
  summary TEXT DEFAULT '',
  transcription TEXT,
  content_text TEXT,
  tags TEXT[] DEFAULT ARRAY['Document']::TEXT[],
  highlights TEXT[] DEFAULT '{}'::TEXT[],
  formulas TEXT[] DEFAULT '{}'::TEXT[],
  extracted_diagrams TEXT[] DEFAULT '{}'::TEXT[],
  pages INTEGER,
  status TEXT DEFAULT 'indexed',
  upload_date TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS original_file_name TEXT DEFAULT '';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS summary TEXT DEFAULT '';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS transcription TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS content_text TEXT;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS tags TEXT[] DEFAULT ARRAY['Document']::TEXT[];
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS highlights TEXT[] DEFAULT '{}'::TEXT[];
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS formulas TEXT[] DEFAULT '{}'::TEXT[];
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS extracted_diagrams TEXT[] DEFAULT '{}'::TEXT[];
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS pages INTEGER;
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'indexed';
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS upload_date TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.workspace_files ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.workspace_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL DEFAULT 'Study Material',
  original_file_name TEXT NOT NULL DEFAULT 'Study Material',
  file_type TEXT DEFAULT 'doc',
  file_size TEXT DEFAULT '1 KB',
  storage_path TEXT,
  extracted_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Backfill user_id on existing workspace_files from parent workspace where missing
UPDATE public.workspace_files wf
SET user_id = w.user_id
FROM public.workspaces w
WHERE wf.workspace_id = w.id
  AND wf.user_id IS NULL
  AND w.user_id IS NOT NULL;

-- Backfill workspace_materials from existing workspace_files so no uploaded files are lost
INSERT INTO public.workspace_materials (
  id, user_id, workspace_id, file_name, original_file_name, file_type, file_size, storage_path, extracted_text, created_at, updated_at
)
SELECT
  wf.id,
  wf.user_id,
  wf.workspace_id,
  COALESCE(wf.name, 'Study Material'),
  COALESCE(NULLIF(wf.original_file_name, ''), wf.name, 'Study Material'),
  COALESCE(wf.type, 'doc'),
  COALESCE(wf.size, '1 KB'),
  COALESCE(wf.storage_path, wf.url),
  COALESCE(wf.content_text, wf.transcription, wf.summary),
  COALESCE(wf.created_at, NOW()),
  COALESCE(wf.updated_at, NOW())
FROM public.workspace_files wf
WHERE wf.user_id IS NOT NULL
ON CONFLICT (id) DO NOTHING;

-- 2D. AI TUTOR CONVERSATIONS & MESSAGES (public.ai_conversations & public.ai_messages)
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'AI Tutor Conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2E. QUIZZES, QUIZ QUESTIONS & QUIZ ATTEMPTS (public.quizzes, public.quiz_questions, public.quiz_attempts)
CREATE TABLE IF NOT EXISTS public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Study Quiz',
  subject TEXT DEFAULT 'General',
  difficulty TEXT DEFAULT 'Medium',
  questions JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT 'General';
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS difficulty TEXT DEFAULT 'Medium';
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS questions JSONB NOT NULL DEFAULT '[]'::JSONB;
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.quiz_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  question_type TEXT DEFAULT 'MCQ',
  options JSONB NOT NULL DEFAULT '[]'::JSONB,
  correct_answer TEXT NOT NULL,
  explanation TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.quiz_questions ADD COLUMN IF NOT EXISTS question_type TEXT DEFAULT 'MCQ';

CREATE TABLE IF NOT EXISTS public.quiz_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id UUID REFERENCES public.quizzes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  score INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  percentage NUMERIC NOT NULL DEFAULT 0,
  completion_status TEXT DEFAULT 'completed',
  time_taken_seconds INTEGER,
  answers JSONB DEFAULT '{}'::JSONB,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.quiz_attempts ADD COLUMN IF NOT EXISTS completion_status TEXT DEFAULT 'completed';
ALTER TABLE public.quiz_attempts ADD COLUMN IF NOT EXISTS time_taken_seconds INTEGER;
ALTER TABLE public.quiz_attempts ADD COLUMN IF NOT EXISTS answers JSONB DEFAULT '{}'::JSONB;

-- 2F. FLASHCARD DECKS, FLASHCARDS & FLASHCARD REVIEWS (public.flashcard_decks, public.flashcards, public.flashcard_reviews)
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Flashcard Deck',
  subject TEXT DEFAULT 'General',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.flashcard_decks ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT 'General';
ALTER TABLE public.flashcard_decks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.flashcards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  topic TEXT DEFAULT 'Concept',
  difficulty INTEGER DEFAULT 1,
  box INTEGER DEFAULT 1,
  bookmarked BOOLEAN DEFAULT FALSE,
  review_status TEXT DEFAULT 'learning',
  review_count INTEGER DEFAULT 0,
  last_reviewed TIMESTAMPTZ,
  next_review TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS topic TEXT DEFAULT 'Concept';
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS box INTEGER DEFAULT 1;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS bookmarked BOOLEAN DEFAULT FALSE;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS review_status TEXT DEFAULT 'learning';
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS review_count INTEGER DEFAULT 0;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS last_reviewed TIMESTAMPTZ;
ALTER TABLE public.flashcards ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.flashcard_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_id UUID REFERENCES public.flashcard_decks(id) ON DELETE SET NULL,
  flashcard_id UUID REFERENCES public.flashcards(id) ON DELETE CASCADE,
  rating TEXT NOT NULL DEFAULT 'good',
  new_box INTEGER NOT NULL DEFAULT 1,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- SECTION 3: INDEXES FOR HIGH-PERFORMANCE USER & WORKSPACE QUERIES
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_workspaces_user_id ON public.workspaces(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_files_user_id ON public.workspace_files(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_files_workspace_id ON public.workspace_files(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_materials_user_id ON public.workspace_materials(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_materials_workspace_id ON public.workspace_materials(workspace_id);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_id ON public.ai_conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_workspace_id ON public.ai_conversations(workspace_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation_id ON public.ai_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_user_id ON public.ai_messages(user_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_user_id ON public.quizzes(user_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_workspace_id ON public.quizzes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz_id ON public.quiz_questions(quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_id ON public.quiz_attempts(user_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz_id ON public.quiz_attempts(quiz_id);
CREATE INDEX IF NOT EXISTS idx_flashcard_decks_user_id ON public.flashcard_decks(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_user_id ON public.flashcards(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_deck_id ON public.flashcards(deck_id);
CREATE INDEX IF NOT EXISTS idx_flashcard_reviews_user_id ON public.flashcard_reviews(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcard_reviews_flashcard_id ON public.flashcard_reviews(flashcard_id);

-- =============================================================================
-- SECTION 4: TRIGGERS & FUNCTIONS (AUTO-UPDATE TIMESTAMPS & AUTO-CREATE PROFILES)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_workspaces_updated_at ON public.workspaces;
CREATE TRIGGER trg_workspaces_updated_at
  BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_workspace_files_updated_at ON public.workspace_files;
CREATE TRIGGER trg_workspace_files_updated_at
  BEFORE UPDATE ON public.workspace_files
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_workspace_materials_updated_at ON public.workspace_materials;
CREATE TRIGGER trg_workspace_materials_updated_at
  BEFORE UPDATE ON public.workspace_materials
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_ai_conversations_updated_at ON public.ai_conversations;
CREATE TRIGGER trg_ai_conversations_updated_at
  BEFORE UPDATE ON public.ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Automatic Profile Creation Trigger on User Registration
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url, created_at, updated_at)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(COALESCE(NEW.email, ''), '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', ''),
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO UPDATE
  SET
    email = EXCLUDED.email,
    full_name = CASE WHEN public.profiles.full_name IS NULL OR public.profiles.full_name = '' THEN EXCLUDED.full_name ELSE public.profiles.full_name END,
    updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- Backfill missing profiles for any already-registered users in auth.users
INSERT INTO public.profiles (id, email, full_name, created_at, updated_at)
SELECT
  u.id,
  COALESCE(u.email, ''),
  COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(COALESCE(u.email, ''), '@', 1)),
  COALESCE(u.created_at, NOW()),
  NOW()
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- SECTION 5: STRICT ROW LEVEL SECURITY (RLS) POLICIES
-- Enforces strict auth.uid() ownership with parent relationship verification
-- =============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_reviews ENABLE ROW LEVEL SECURITY;

-- 5A. PROFILES RLS (Owner only; never readable or modifiable by other users)
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;

CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 5B. WORKSPACES RLS (Strict owner-only; removes any "OR user_id IS NULL" leak)
DROP POLICY IF EXISTS "Users can view their own workspaces" ON public.workspaces;
DROP POLICY IF EXISTS "Users can insert their own workspaces" ON public.workspaces;
DROP POLICY IF EXISTS "Users can update their own workspaces" ON public.workspaces;
DROP POLICY IF EXISTS "Users can delete their own workspaces" ON public.workspaces;
DROP POLICY IF EXISTS "workspaces_select_own" ON public.workspaces;
DROP POLICY IF EXISTS "workspaces_insert_own" ON public.workspaces;
DROP POLICY IF EXISTS "workspaces_update_own" ON public.workspaces;
DROP POLICY IF EXISTS "workspaces_delete_own" ON public.workspaces;

CREATE POLICY "workspaces_select_own" ON public.workspaces
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "workspaces_insert_own" ON public.workspaces
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "workspaces_update_own" ON public.workspaces
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "workspaces_delete_own" ON public.workspaces
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5C. WORKSPACE FILES & WORKSPACE MATERIALS RLS (Verified against both user_id and parent workspace ownership)
DROP POLICY IF EXISTS "Users can view their own workspace files" ON public.workspace_files;
DROP POLICY IF EXISTS "Users can insert their own workspace files" ON public.workspace_files;
DROP POLICY IF EXISTS "Users can update their own workspace files" ON public.workspace_files;
DROP POLICY IF EXISTS "Users can delete their own workspace files" ON public.workspace_files;
DROP POLICY IF EXISTS "workspace_files_select_own" ON public.workspace_files;
DROP POLICY IF EXISTS "workspace_files_insert_own" ON public.workspace_files;
DROP POLICY IF EXISTS "workspace_files_update_own" ON public.workspace_files;
DROP POLICY IF EXISTS "workspace_files_delete_own" ON public.workspace_files;

CREATE POLICY "workspace_files_select_own" ON public.workspace_files
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_files.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_files_insert_own" ON public.workspace_files
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_files.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_files_update_own" ON public.workspace_files
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_files.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_files_delete_own" ON public.workspace_files
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "workspace_materials_select_own" ON public.workspace_materials;
DROP POLICY IF EXISTS "workspace_materials_insert_own" ON public.workspace_materials;
DROP POLICY IF EXISTS "workspace_materials_update_own" ON public.workspace_materials;
DROP POLICY IF EXISTS "workspace_materials_delete_own" ON public.workspace_materials;

CREATE POLICY "workspace_materials_select_own" ON public.workspace_materials
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_materials.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_materials_insert_own" ON public.workspace_materials
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_materials.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_materials_update_own" ON public.workspace_materials
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.workspaces w
      WHERE w.id = workspace_materials.workspace_id
        AND w.user_id = auth.uid()
    )
  );

CREATE POLICY "workspace_materials_delete_own" ON public.workspace_materials
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5D. AI CONVERSATIONS & AI MESSAGES RLS (Messages protected through parent conversation ownership)
DROP POLICY IF EXISTS "ai_conversations_select_own" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_insert_own" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_update_own" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_delete_own" ON public.ai_conversations;

CREATE POLICY "ai_conversations_select_own" ON public.ai_conversations
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "ai_conversations_insert_own" ON public.ai_conversations
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "ai_conversations_update_own" ON public.ai_conversations
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "ai_conversations_delete_own" ON public.ai_conversations
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "ai_messages_select_own" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_insert_own" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_update_own" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_delete_own" ON public.ai_messages;

CREATE POLICY "ai_messages_select_own" ON public.ai_messages
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "ai_messages_insert_own" ON public.ai_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "ai_messages_update_own" ON public.ai_messages
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "ai_messages_delete_own" ON public.ai_messages
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5E. QUIZZES, QUIZ QUESTIONS & QUIZ ATTEMPTS RLS
DROP POLICY IF EXISTS "quizzes_select_own" ON public.quizzes;
DROP POLICY IF EXISTS "quizzes_insert_own" ON public.quizzes;
DROP POLICY IF EXISTS "quizzes_update_own" ON public.quizzes;
DROP POLICY IF EXISTS "quizzes_delete_own" ON public.quizzes;

CREATE POLICY "quizzes_select_own" ON public.quizzes
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "quizzes_insert_own" ON public.quizzes
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "quizzes_update_own" ON public.quizzes
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "quizzes_delete_own" ON public.quizzes
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "quiz_questions_select_own" ON public.quiz_questions;
DROP POLICY IF EXISTS "quiz_questions_insert_own" ON public.quiz_questions;
DROP POLICY IF EXISTS "quiz_questions_delete_own" ON public.quiz_questions;

CREATE POLICY "quiz_questions_select_own" ON public.quiz_questions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.quizzes q
      WHERE q.id = quiz_questions.quiz_id
        AND q.user_id = auth.uid()
    )
  );

CREATE POLICY "quiz_questions_insert_own" ON public.quiz_questions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.quizzes q
      WHERE q.id = quiz_questions.quiz_id
        AND q.user_id = auth.uid()
    )
  );

CREATE POLICY "quiz_questions_delete_own" ON public.quiz_questions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.quizzes q
      WHERE q.id = quiz_questions.quiz_id
        AND q.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "quiz_attempts_select_own" ON public.quiz_attempts;
DROP POLICY IF EXISTS "quiz_attempts_insert_own" ON public.quiz_attempts;
DROP POLICY IF EXISTS "quiz_attempts_update_own" ON public.quiz_attempts;
DROP POLICY IF EXISTS "quiz_attempts_delete_own" ON public.quiz_attempts;

CREATE POLICY "quiz_attempts_select_own" ON public.quiz_attempts
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND (
      quiz_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.quizzes q
        WHERE q.id = quiz_attempts.quiz_id
          AND q.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "quiz_attempts_insert_own" ON public.quiz_attempts
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      quiz_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.quizzes q
        WHERE q.id = quiz_attempts.quiz_id
          AND q.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "quiz_attempts_update_own" ON public.quiz_attempts
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "quiz_attempts_delete_own" ON public.quiz_attempts
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 5F. FLASHCARD DECKS, FLASHCARDS & FLASHCARD REVIEWS RLS
DROP POLICY IF EXISTS "flashcard_decks_select_own" ON public.flashcard_decks;
DROP POLICY IF EXISTS "flashcard_decks_insert_own" ON public.flashcard_decks;
DROP POLICY IF EXISTS "flashcard_decks_update_own" ON public.flashcard_decks;
DROP POLICY IF EXISTS "flashcard_decks_delete_own" ON public.flashcard_decks;

CREATE POLICY "flashcard_decks_select_own" ON public.flashcard_decks
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "flashcard_decks_insert_own" ON public.flashcard_decks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "flashcard_decks_update_own" ON public.flashcard_decks
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "flashcard_decks_delete_own" ON public.flashcard_decks
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "flashcards_select_own" ON public.flashcards;
DROP POLICY IF EXISTS "flashcards_insert_own" ON public.flashcards;
DROP POLICY IF EXISTS "flashcards_update_own" ON public.flashcards;
DROP POLICY IF EXISTS "flashcards_delete_own" ON public.flashcards;

CREATE POLICY "flashcards_select_own" ON public.flashcards
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "flashcards_insert_own" ON public.flashcards
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "flashcards_update_own" ON public.flashcards
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "flashcards_delete_own" ON public.flashcards
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "flashcard_reviews_select_own" ON public.flashcard_reviews;
DROP POLICY IF EXISTS "flashcard_reviews_insert_own" ON public.flashcard_reviews;
DROP POLICY IF EXISTS "flashcard_reviews_delete_own" ON public.flashcard_reviews;

CREATE POLICY "flashcard_reviews_select_own" ON public.flashcard_reviews
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND (
      deck_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.flashcard_decks d
        WHERE d.id = flashcard_reviews.deck_id
          AND d.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "flashcard_reviews_insert_own" ON public.flashcard_reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      deck_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.flashcard_decks d
        WHERE d.id = flashcard_reviews.deck_id
          AND d.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "flashcard_reviews_delete_own" ON public.flashcard_reviews
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- =============================================================================
-- SECTION 6: SUPABASE STORAGE BUCKET & STORAGE RLS POLICIES
-- =============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('workspace_files', 'workspace_files', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Authenticated users can upload workspace files" ON storage.objects;
DROP POLICY IF EXISTS "Users can view their own uploaded workspace files" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own uploaded workspace files" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own uploaded workspace files" ON storage.objects;

CREATE POLICY "Authenticated users can upload workspace files"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'workspace_files' AND auth.uid() IS NOT NULL);

CREATE POLICY "Users can view their own uploaded workspace files"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'workspace_files' AND (owner = auth.uid() OR owner IS NULL));

CREATE POLICY "Users can update their own uploaded workspace files"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'workspace_files' AND owner = auth.uid())
  WITH CHECK (bucket_id = 'workspace_files' AND owner = auth.uid());

CREATE POLICY "Users can delete their own uploaded workspace files"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'workspace_files' AND owner = auth.uid());
