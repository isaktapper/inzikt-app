-- Comprehensive fix for embedding dimensions
-- This script safely updates everything to 3072 dimensions

-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Step 1: Drop all related indexes and functions first
DROP INDEX IF EXISTS public.idx_chunks_embedding;
DROP INDEX IF EXISTS public.idx_org_question_memory_embedding;
DROP FUNCTION IF EXISTS public.match_chunks(vector, int, float);
DROP FUNCTION IF EXISTS public.match_org_questions(vector, uuid, int, float);

-- Step 2: Clear any existing data that might have wrong dimensions
-- (Optional - only if you're okay with losing existing embeddings)
-- UPDATE public.chunks SET embedding = NULL;
-- UPDATE public.org_question_memory SET embedding = NULL;

-- Step 3: Update column types to 3072 dimensions
ALTER TABLE public.chunks ALTER COLUMN embedding TYPE vector(3072);
ALTER TABLE public.org_question_memory ALTER COLUMN embedding TYPE vector(3072);

-- Step 4: Recreate indexes
CREATE INDEX idx_chunks_embedding ON public.chunks 
    USING ivfflat (embedding vector_cosine_ops) 
    WITH (lists = 100);

CREATE INDEX idx_org_question_memory_embedding ON public.org_question_memory 
    USING ivfflat (embedding vector_cosine_ops) 
    WITH (lists = 100);

-- Step 5: Recreate functions with correct signature
CREATE OR REPLACE FUNCTION public.match_chunks(
  query_embedding vector(3072),
  match_count int,
  min_similarity float DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  title text,
  content text,
  distance float
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    c.id,
    c.document_id,
    d.title,
    c.content,
    c.embedding <=> query_embedding as distance
  FROM public.chunks c
  JOIN public.documents d ON d.id = c.document_id
  WHERE c.user_id = auth.uid()
  ORDER BY c.embedding <=> query_embedding
  LIMIT match_count
$$;

CREATE OR REPLACE FUNCTION public.match_org_questions(
  query_embedding vector(3072),
  org_id_param uuid,
  match_count int DEFAULT 5,
  min_similarity float DEFAULT 0.7
)
RETURNS TABLE (
  id uuid,
  question_text text,
  answer_md text,
  source_ids jsonb,
  helpful_count integer,
  unhelpful_count integer,
  similarity float,
  last_used timestamp with time zone,
  created_at timestamp with time zone
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    q.id,
    q.question_text,
    q.answer_md,
    COALESCE(q.source_ids, '[]'::jsonb) as source_ids,
    q.helpful_count,
    q.unhelpful_count,
    1 - (q.embedding <=> query_embedding) as similarity,
    q.last_used,
    q.created_at
  FROM public.org_question_memory q
  WHERE q.org_id = org_id_param
    AND q.embedding IS NOT NULL
    AND 1 - (q.embedding <=> query_embedding) >= min_similarity
  ORDER BY q.embedding <=> query_embedding
  LIMIT match_count
$$;

-- Step 6: Add comments
COMMENT ON FUNCTION public.match_chunks IS
'Returnerar top-K chunks för den inloggade användaren baserat på cosine similarity (3072 dimensions).';

COMMENT ON FUNCTION public.match_org_questions IS
'Söker liknande frågor inom en organisation baserat på embedding similarity (3072 dimensions)';

-- Step 7: Verify the changes
SELECT 'chunks.embedding' as table_column, 
       pg_typeof(embedding) as current_type 
FROM public.chunks 
WHERE embedding IS NOT NULL 
LIMIT 1;

SELECT 'org_question_memory.embedding' as table_column, 
       pg_typeof(embedding) as current_type 
FROM public.org_question_memory 
WHERE embedding IS NOT NULL 
LIMIT 1; 