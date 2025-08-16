-- Aktivera pg_trgm
create extension if not exists pg_trgm;

-- Strukturerat KV-index per dokument
create table if not exists public.doc_kv_index (
	id uuid primary key default gen_random_uuid(),
	org_id uuid not null references public.organizations(id) on delete cascade,
	document_id uuid not null references public.documents(id) on delete cascade,
	sheet text,
	row_no int,
	entity text,
	key text,
	value text,
	norm jsonb,
	created_at timestamptz default now()
);

create index if not exists doc_kv_index_org_entity_key_idx
	on public.doc_kv_index using gin (to_tsvector('simple', coalesce(entity,'') || ' ' || coalesce(key,'')));

create index if not exists doc_kv_index_trgm_value_idx
	on public.doc_kv_index using gin (value gin_trgm_ops); 