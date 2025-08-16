-- Migration för organisationsbaserat Q&A-system
-- Kör EFTER 20250815_match_chunks.sql

-- Säkerställ pgvector för embeddings
create extension if not exists vector;

-- Organisationer
create table if not exists public.organizations (
  id uuid default gen_random_uuid() primary key,
  name text not null,
  domain text,
  created_at timestamp with time zone default now() not null
);

-- Profiler (utökar auth.users)
create table if not exists public.profiles (
  id uuid references auth.users(id) on delete cascade primary key,
  email text not null,
  organization_id uuid references public.organizations(id) on delete set null,
  full_name text,
  created_at timestamp with time zone default now() not null
);

-- Medlemskap (många-till-många mellan användare och organisationer)
create table if not exists public.memberships (
  id uuid default gen_random_uuid() primary key,
  org_id uuid references public.organizations(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  role text default 'member' not null check (role in ('admin', 'member')),
  created_at timestamp with time zone default now() not null,
  unique(org_id, user_id)
);

-- Organisationsspecifikt Q&A-minne
create table if not exists public.org_question_memory (
  id uuid default gen_random_uuid() primary key,
  org_id uuid references public.organizations(id) on delete cascade not null,
  created_by uuid references auth.users(id) on delete set null,
  question_text text not null,
  answer_md text not null,
  source_ids jsonb default '[]'::jsonb, -- Array av käll-ID:n som JSONB
  embedding vector(1536), -- OpenAI text-embedding-3-small
  helpful_count integer default 0 not null,
  unhelpful_count integer default 0 not null,
  last_used timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null
);

-- Hantera befintlig tabell med fel struktur
do $$
begin
  -- Om tabellen redan finns med fel struktur, droppa den
  if exists (
    select 1 from information_schema.columns 
    where table_name = 'org_question_memory' 
    and column_name = 'source_ids' 
    and data_type != 'jsonb'
  ) then
    drop table if exists public.org_question_memory cascade;
    
    -- Återskapa tabellen med rätt struktur
    create table public.org_question_memory (
      id uuid default gen_random_uuid() primary key,
      org_id uuid references public.organizations(id) on delete cascade not null,
      created_by uuid references auth.users(id) on delete set null,
      question_text text not null,
      answer_md text not null,
      source_ids jsonb default '[]'::jsonb,
      embedding vector(1536),
      helpful_count integer default 0 not null,
      unhelpful_count integer default 0 not null,
      last_used timestamp with time zone default now() not null,
      created_at timestamp with time zone default now() not null
    );
  end if;
end $$;

-- Feedback på svar
create table if not exists public.answer_feedback (
  id uuid default gen_random_uuid() primary key,
  org_id uuid references public.organizations(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  question text not null,
  normalized_question text not null, -- lowercase + trim för bättre sökning
  answer_id uuid references public.org_question_memory(id) on delete cascade not null,
  helpful boolean not null,
  reason text,
  source_refs jsonb, -- Referenser till källor som användes
  comment text,
  created_at timestamp with time zone default now() not null
);

-- Index för bättre prestanda
create index if not exists idx_org_question_memory_org_id on public.org_question_memory(org_id);
create index if not exists idx_answer_feedback_org_id on public.answer_feedback(org_id);
create index if not exists idx_answer_feedback_answer_id on public.answer_feedback(answer_id);
create index if not exists idx_memberships_org_user on public.memberships(org_id, user_id);
create index if not exists idx_profiles_organization_id on public.profiles(organization_id);

-- Skapa embedding-index endast om det finns data (undviker minnesproblem)
-- Detta index kan skapas senare när det finns mer data i tabellen
-- create index if not exists idx_org_question_memory_embedding on public.org_question_memory using ivfflat (embedding vector_cosine_ops);

-- RLS (Row Level Security) policies

-- Organizations - användare kan bara se sin egen organisation
alter table public.organizations enable row level security;
create policy "Users can view their organization" on public.organizations for select
  using (id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));

-- Profiles - användare kan bara se sin egen profil och kollegor i samma org
alter table public.profiles enable row level security;
create policy "Users can view own profile" on public.profiles for select
  using (id = auth.uid());
create policy "Users can view org colleagues" on public.profiles for select
  using (organization_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));
create policy "Users can update own profile" on public.profiles for update
  using (id = auth.uid());

-- Memberships - användare kan bara se medlemskap i sina organisationer
alter table public.memberships enable row level security;
create policy "Users can view org memberships" on public.memberships for select
  using (org_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));

-- Org question memory - endast inom samma organisation
alter table public.org_question_memory enable row level security;
create policy "Users can view org questions" on public.org_question_memory for select
  using (org_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));
create policy "Users can insert org questions" on public.org_question_memory for insert
  with check (org_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));
create policy "Users can update org questions" on public.org_question_memory for update
  using (org_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));

-- Answer feedback - endast inom samma organisation
alter table public.answer_feedback enable row level security;
create policy "Users can view org feedback" on public.answer_feedback for select
  using (org_id in (
    select org_id from public.memberships where user_id = auth.uid()
  ));
create policy "Users can insert own feedback" on public.answer_feedback for insert
  with check (
    user_id = auth.uid() and 
    org_id in (select org_id from public.memberships where user_id = auth.uid())
  );

-- Funktion för att söka liknande frågor inom organisation
create or replace function public.match_org_questions(
  query_embedding vector,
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

comment on function public.match_org_questions is
'Söker liknande frågor inom en organisation baserat på embedding similarity';

-- Trigger för att automatiskt uppdatera last_used när en fråga återanvänds
create or replace function update_question_last_used()
returns trigger as $$
begin
  update public.org_question_memory 
  set last_used = now() 
  where id = NEW.answer_id;
  return NEW;
end;
$$ language plpgsql;

create trigger after_feedback_insert
  after insert on public.answer_feedback
  for each row
  execute function update_question_last_used();

-- Hjälpfunktion för att uppdatera feedback-counters
create or replace function public.increment_feedback_count(
  question_id uuid,
  is_helpful boolean
)
returns void
language sql
as $$
  update public.org_question_memory 
  set 
    helpful_count = case when is_helpful then helpful_count + 1 else helpful_count end,
    unhelpful_count = case when not is_helpful then unhelpful_count + 1 else unhelpful_count end
  where id = question_id;
$$; 