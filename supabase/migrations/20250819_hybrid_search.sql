-- Add TSV column for FTS on chunks
alter table if exists public.chunks
  add column if not exists tsv tsvector;

-- Backfill existing rows
update public.chunks
set tsv = to_tsvector('simple', coalesce(content, ''))
where tsv is null;

-- Trigger to maintain tsv on insert/update
create or replace function public.chunks_tsv_trigger()
returns trigger language plpgsql as $$
begin
  new.tsv := to_tsvector('simple', coalesce(new.content, ''));
  return new;
end $$;

drop trigger if exists trg_chunks_tsv on public.chunks;
create trigger trg_chunks_tsv
  before insert or update on public.chunks
  for each row execute function public.chunks_tsv_trigger();

-- GIN index for fast FTS
create index if not exists idx_chunks_tsv on public.chunks using gin (tsv);

-- Hybrid match function: combine pgvector and FTS with RRF fusion
create or replace function public.hybrid_match_chunks(
  query_text text,
  query_embedding vector,
  match_count int default 20,
  rrf_k int default 60
)
returns table (
  id uuid,
  document_id uuid,
  title text,
  content text,
  distance double precision,
  ts_rank real,
  fused_score double precision
)
language sql
stable
as $$
with
vector_top as (
  select
    c.id, c.document_id, d.title, c.content,
    (c.embedding <=> query_embedding) as distance,
    row_number() over (order by c.embedding <=> query_embedding asc) as v_pos
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.user_id = auth.uid()
  order by c.embedding <=> query_embedding asc
  limit greatest(match_count * 3, 60)
),
text_top as (
  select
    c.id, c.document_id, d.title, c.content,
    ts_rank_cd(c.tsv, websearch_to_tsquery('simple', query_text)) as t_rank,
    row_number() over (order by ts_rank_cd(c.tsv, websearch_to_tsquery('simple', query_text)) desc) as t_pos
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.user_id = auth.uid()
    and websearch_to_tsquery('simple', query_text) @@ c.tsv
  order by t_rank desc
  limit greatest(match_count * 3, 60)
),
text_top_fallback as (
  select
    c.id, c.document_id, d.title, c.content,
    ts_rank_cd(c.tsv, plainto_tsquery('simple', query_text)) as t_rank,
    row_number() over (order by ts_rank_cd(c.tsv, plainto_tsquery('simple', query_text)) desc) as t_pos
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.user_id = auth.uid()
    and plainto_tsquery('simple', query_text) @@ c.tsv
  order by t_rank desc
  limit greatest(match_count * 3, 60)
),
text_choice as (
  select * from text_top
  union all
  select * from text_top_fallback where not exists (select 1 from text_top)
),
unioned as (
  select
    v.id, v.document_id, v.title, v.content,
    v.distance,
    0::real as ts_rank,
    1.0 / (rrf_k + v.v_pos)::float8 as rrf_v,
    0.0::float8 as rrf_t
  from vector_top v
  union all
  select
    t.id, t.document_id, t.title, t.content,
    null::double precision as distance,
    t.t_rank,
    0.0::float8 as rrf_v,
    1.0 / (rrf_k + t.t_pos)::float8 as rrf_t
  from text_choice t
)
select
  u.id, u.document_id, u.title, u.content,
  min(u.distance) as distance,
  max(u.ts_rank) as ts_rank,
  sum(u.rrf_v + u.rrf_t) as fused_score
from unioned u
group by u.id, u.document_id, u.title, u.content
order by fused_score desc
limit match_count;
$$; 