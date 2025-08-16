-- Enable extension if not exists
create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- Add tsvector columns for Swedish and English if missing
alter table if exists public.chunks add column if not exists tsv_sv tsvector;
alter table if exists public.chunks add column if not exists tsv_en tsvector;

-- Populate vectors
update public.chunks set tsv_sv = to_tsvector('swedish', unaccent(coalesce(content,'')));
update public.chunks set tsv_en = to_tsvector('english', unaccent(coalesce(content,'')));

-- Indexes
create index if not exists idx_chunks_tsv_sv on public.chunks using gin (tsv_sv);
create index if not exists idx_chunks_tsv_en on public.chunks using gin (tsv_en);

-- Trigger function to maintain tsvectors
create or replace function public.chunks_tsvector_refresh()
returns trigger language plpgsql as $$
begin
  new.tsv_sv := to_tsvector('swedish', unaccent(coalesce(new.content,'')));
  new.tsv_en := to_tsvector('english', unaccent(coalesce(new.content,'')));
  return new;
end;
$$;

drop trigger if exists trg_chunks_tsv_refresh on public.chunks;
create trigger trg_chunks_tsv_refresh
before insert or update of content on public.chunks
for each row execute function public.chunks_tsvector_refresh();

-- Simple RPC for BM25-like ranking using ts_rank
create or replace function public.match_chunks_bm25(query_text text, lang text default 'sv', match_count int default 50)
returns table (
	id uuid,
	document_id uuid,
	title text,
	content text,
	location text,
	ts_rank float
) language sql stable as $$
	select c.id, c.document_id, d.title, c.content, coalesce((c.metadata->>'part'), null) as location,
		case when lang = 'en' then ts_rank(c.tsv_en, plainto_tsquery('english', query_text))
			 else ts_rank(c.tsv_sv, plainto_tsquery('swedish', query_text)) end as ts_rank
	from public.chunks c
	join public.documents d on d.id = c.document_id
	where (
		case when lang = 'en' then c.tsv_en @@ plainto_tsquery('english', query_text)
			 else c.tsv_sv @@ plainto_tsquery('swedish', query_text) end
	)
	order by ts_rank desc
	limit match_count;
$$; 