-- Säkerställ pgvector
create extension if not exists vector;

-- Antag att public.chunks.embedding är av typen vector (t.ex. vector(1536))
-- Om den inte är vector, kör:
-- alter table public.chunks alter column embedding type vector;

-- Skapa/ersätt match_chunks som använder auth.uid() (uuid) – ingen typkrock.
create or replace function public.match_chunks(
  query_embedding vector,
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

-- Extra: om du vill filtra bort svaga träffar, lägg till:
-- and 1 - (c.embedding <=> query_embedding) >= min_similarity;

comment on function public.match_chunks is
'Returnerar top-K chunks för den inloggade användaren baserat på cosine similarity.'; 