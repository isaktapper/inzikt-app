-- Update embedding columns to support text-embedding-3-large (3072 dimensions)
-- Previous: vector(1536) for text-embedding-3-small
-- New: vector(3072) for text-embedding-3-large

-- Update chunks table
-- First, drop the existing index on embedding column
drop index if exists public.idx_chunks_embedding;

-- Update the embedding column to support 3072 dimensions
alter table public.chunks alter column embedding type vector(3072);

-- Recreate the index
create index idx_chunks_embedding on public.chunks using ivfflat (embedding vector_cosine_ops) with (lists = 100);

-- Update org_question_memory table
-- Drop existing index if any
drop index if exists public.idx_org_question_memory_embedding;

-- Update the embedding column to support 3072 dimensions
alter table public.org_question_memory alter column embedding type vector(3072);

-- Create index for org_question_memory
create index idx_org_question_memory_embedding on public.org_question_memory using ivfflat (embedding vector_cosine_ops) with (lists = 100);

-- Update the match_chunks function to work with new dimensions
create or replace function public.match_chunks(
  query_embedding vector(3072),
  match_count int,
  min_similarity float default 0
)
returns table (
  id uuid,
  document_id uuid,
  title text,
  content text,
  distance float
)
language sql
stable
as $$
  select
    c.id,
    c.document_id,
    d.title,
    c.content,
    c.embedding <=> query_embedding as distance  -- cosine distance
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.user_id = auth.uid()                       -- uuid = uuid (korrekt)
  order by c.embedding <=> query_embedding           -- minsta avstånd först
  limit match_count
$$;

-- Update the match_org_questions function to work with new dimensions
create or replace function public.match_org_questions(
  query_embedding vector(3072),
  org_id_param uuid,
  match_count int default 5,
  min_similarity float default 0.7
)
returns table (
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
language sql
stable
as $$
  select
    q.id,
    q.question_text,
    q.answer_md,
    coalesce(q.source_ids, '[]'::jsonb) as source_ids,
    q.helpful_count,
    q.unhelpful_count,
    1 - (q.embedding <=> query_embedding) as similarity,
    q.last_used,
    q.created_at
  from public.org_question_memory q
  where q.org_id = org_id_param
    and q.embedding is not null
    and 1 - (q.embedding <=> query_embedding) >= min_similarity
  order by q.embedding <=> query_embedding
  limit match_count
$$;

comment on function public.match_chunks is
'Returnerar top-K chunks för den inloggade användaren baserat på cosine similarity (3072 dimensions).';

comment on function public.match_org_questions is
'Söker liknande frågor inom en organisation baserat på embedding similarity (3072 dimensions)'; 