-- Testdata för Q&A-systemet
-- Kör EFTER 20250816_add_org_qa_system.sql

-- Skapa en testorganisation
insert into public.organizations (id, name, domain) 
values ('550e8400-e29b-41d4-a716-446655440000', 'Test Organization', 'test.se')
on conflict (id) do nothing;

-- Skapa profiler för alla befintliga användare FÖRST
insert into public.profiles (id, email, organization_id, full_name)
select 
  au.id,
  au.email,
  '550e8400-e29b-41d4-a716-446655440000'::uuid as organization_id,
  coalesce(au.raw_user_meta_data->>'full_name', split_part(au.email, '@', 1)) as full_name
from auth.users au
where au.id not in (select id from public.profiles);

-- Lägg till alla befintliga användare som medlemmar i testorganisationen
-- Detta gör att befintliga användare kan testa systemet direkt
insert into public.memberships (org_id, user_id, role)
select 
  '550e8400-e29b-41d4-a716-446655440000'::uuid as org_id,
  au.id as user_id,
  'member' as role
from auth.users au
where au.id not in (
  select user_id from public.memberships where org_id = '550e8400-e29b-41d4-a716-446655440000'
);

-- Trigger för att automatiskt skapa profil och medlemskap för nya användare
create or replace function public.handle_new_user()
returns trigger as $$
begin
  -- Skapa profil
  insert into public.profiles (id, email, organization_id, full_name)
  values (
    new.id,
    new.email,
    '550e8400-e29b-41d4-a716-446655440000'::uuid, -- Default test org
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  );
  
  -- Skapa medlemskap
  insert into public.memberships (org_id, user_id, role)
  values (
    '550e8400-e29b-41d4-a716-446655440000'::uuid, -- Default test org
    new.id,
    'member'
  );
  
  return new;
end;
$$ language plpgsql security definer;

-- Skapa trigger på auth.users
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user(); 