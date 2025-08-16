-- Fix för att säkerställa att alla användare med profiler också har medlemskap
-- Kör om det finns användare som saknar medlemskap trots att de har profiler

-- Lägg till saknade medlemskap för användare som har profiler men inte medlemskap
insert into public.memberships (org_id, user_id, role)
select 
  p.organization_id as org_id,
  p.id as user_id,
  'member' as role
from public.profiles p
where p.organization_id is not null
  and p.id not in (
    select user_id from public.memberships 
    where org_id = p.organization_id
  );

-- Visa hur många användare som fick medlemskap
do $$
declare
    fixed_count integer;
begin
    select count(*) into fixed_count 
    from public.profiles p
    where p.organization_id is not null
      and p.id not in (
        select user_id from public.memberships 
        where org_id = p.organization_id
      );
    
    raise notice 'Lade till % saknade medlemskap', fixed_count;
end $$; 