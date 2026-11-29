-- =============================================================================
-- Niveau 1 : plafond d'utilisation de l'assistant IA + double authentification
-- imposée par la base de données.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Plafond quotidien de l'assistant IA
--    Chaque appel à l'IA insère d'abord une ligne ici. Un trigger refuse
--    l'insertion au-delà du plafond sur 24 h glissantes. Pas de politique
--    UPDATE/DELETE : supprimer ses conversations ne remet pas le compteur à zéro.
-- ---------------------------------------------------------------------------
create table public.ai_requests (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.ai_requests (user_id, created_at desc);

alter table public.ai_requests enable row level security;
revoke all on public.ai_requests from anon, public;
grant select, insert on public.ai_requests to authenticated;

create policy owner_select on public.ai_requests for select to authenticated
  using (user_id = (select auth.uid()));
create policy owner_insert on public.ai_requests for insert to authenticated
  with check (user_id = (select auth.uid()));

create or replace function public.enforce_ai_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  daily_limit constant int := 30;
  used int;
begin
  -- Sérialise les requêtes simultanées d'un même utilisateur.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  -- On ne fait jamais confiance à l'horodatage fourni par le client.
  new.created_at := now();
  select count(*) into used
    from public.ai_requests
   where user_id = new.user_id and created_at > now() - interval '24 hours';
  if used >= daily_limit then
    raise exception 'ai_daily_limit_reached' using errcode = 'P0001', hint = daily_limit::text;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_ai_daily_limit() from public, anon, authenticated;

create trigger enforce_ai_daily_limit
  before insert on public.ai_requests
  for each row execute function public.enforce_ai_daily_limit();

-- ---------------------------------------------------------------------------
-- 2. Double authentification (TOTP)
--    Si un utilisateur a activé un facteur, ses données ne sont accessibles
--    qu'avec une session de niveau aal2 (mot de passe + code). Imposé par une
--    politique RESTRICTIVE sur chaque table privée : même un bug applicatif ou
--    un mot de passe volé ne suffit pas.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'aal') = 'aal2', false)
      or not exists (
           select 1 from auth.mfa_factors f
            where f.user_id = auth.uid() and f.status = 'verified'
         );
$$;

revoke all on function private.mfa_satisfied() from public, anon;
grant execute on function private.mfa_satisfied() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'user_settings', 'accounts', 'categories',
                           'transactions', 'budgets', 'goals', 'ai_conversations',
                           'ai_messages', 'ai_requests']
  loop
    execute format(
      'create policy mfa_required on public.%I as restrictive for all to authenticated
         using ((select private.mfa_satisfied()))
         with check ((select private.mfa_satisfied()))', t);
  end loop;
end;
$$;
