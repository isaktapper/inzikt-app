alter table if exists public.chunks
	add column if not exists metadata jsonb;

comment on column public.chunks.metadata is 'Valfri metadata per chunk (t.ex. sheet, row_no, kv)'; 