-- =============================================================================
-- Carnet : daret (tontine) et dettes / « carnet » du hanout.
-- Objectifs saisonniers : type d'objectif (Aïd, Ramadan, rentrée…).
-- Mêmes protections que les autres tables privées : user_id, RLS propriétaire,
-- double authentification imposée, user_id immuable, suppression en cascade.
-- =============================================================================

create table public.darets (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  contribution    numeric(14, 2) not null check (contribution > 0),
  members         int not null check (members between 2 and 100),
  my_turn         int not null check (my_turn >= 1),
  start_month     date not null check (start_month = date_trunc('month', start_month)::date),
  last_paid_month date check (last_paid_month = date_trunc('month', last_paid_month)::date),
  received        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (my_turn <= members)
);

create table public.debts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  person     text not null check (char_length(person) between 1 and 80),
  direction  text not null check (direction in ('i_owe', 'owed_to_me')),
  amount     numeric(14, 2) not null check (amount > 0),
  paid       numeric(14, 2) not null default 0 check (paid >= 0),
  due_date   date,
  note       text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid <= amount)
);

create index on public.darets (user_id);
create index on public.debts (user_id);

alter table public.goals add column kind text not null default 'custom'
  check (kind in ('custom', 'aid_adha', 'ramadan', 'rentree', 'summer'));

do $$
declare t text;
begin
  foreach t in array array['darets', 'debts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy owner_select on public.%I for select to authenticated
         using (user_id = (select auth.uid()))', t);
    execute format(
      'create policy owner_insert on public.%I for insert to authenticated
         with check (user_id = (select auth.uid()))', t);
    execute format(
      'create policy owner_update on public.%I for update to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
    execute format(
      'create policy owner_delete on public.%I for delete to authenticated
         using (user_id = (select auth.uid()))', t);
    execute format(
      'create policy mfa_required on public.%I as restrictive for all to authenticated
         using ((select private.mfa_satisfied()))
         with check ((select private.mfa_satisfied()))', t);
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at()', t);
    execute format(
      'create trigger prevent_user_id_change before update of user_id on public.%I
         for each row execute function public.prevent_user_id_change()', t);
  end loop;
end;
$$;
