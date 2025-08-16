-- Lägg till extra_metadata på documents om den saknas
alter table if exists public.documents
	add column if not exists extra_metadata jsonb default '{}'::jsonb not null;

comment on column public.documents.extra_metadata is 'Profilerings- och synonym-metadata per dokument (sheets, columns, identifier_candidates, synonyms)'; 