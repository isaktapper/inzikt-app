-- Fix för RLS infinite recursion problem
-- Detta händer när policies refererar till varandra i cykler

-- Tillfälligt inaktivera RLS för att fixa problemet
alter table public.profiles disable row level security;
alter table public.memberships disable row level security;

-- Droppa problematiska policies
drop policy if exists "Users can view org colleagues" on public.profiles;
drop policy if exists "Users can view org memberships" on public.memberships;

-- Återaktivera RLS
alter table public.profiles enable row level security;
alter table public.memberships enable row level security;

-- Skapa nya, enklare policies utan cykliska referenser

-- Profiles: användare kan se sin egen profil
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile" on public.profiles for select
  using (id = auth.uid());

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update
  using (id = auth.uid());

-- Memberships: användare kan se sina egna medlemskap
drop policy if exists "Users can view own memberships" on public.memberships;
create policy "Users can view own memberships" on public.memberships for select
  using (user_id = auth.uid());

-- Org question memory: enklare policy
drop policy if exists "Users can view org questions" on public.org_question_memory;
drop policy if exists "Users can insert org questions" on public.org_question_memory;
drop policy if exists "Users can update org questions" on public.org_question_memory;

drop policy if exists "Users can access org questions" on public.org_question_memory;
create policy "Users can access org questions" on public.org_question_memory for all
  using (
    org_id in (
      select m.org_id from public.memberships m where m.user_id = auth.uid()
    )
  );

-- Answer feedback: enklare policy
drop policy if exists "Users can view org feedback" on public.answer_feedback;
drop policy if exists "Users can insert own feedback" on public.answer_feedback;
drop policy if exists "Users can access own feedback" on public.answer_feedback;

create policy "Users can access own feedback" on public.answer_feedback for all
  using (user_id = auth.uid());

-- Organizations: enklare policy  
drop policy if exists "Users can view their organization" on public.organizations;
drop policy if exists "Users can view their orgs" on public.organizations;

create policy "Users can view their orgs" on public.organizations for select
  using (
    id in (
      select m.org_id from public.memberships m where m.user_id = auth.uid()
    )
  ); 