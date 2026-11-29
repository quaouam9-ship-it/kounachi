-- =============================================================================
-- Kounachi · كناشي — installation de la base de PRODUCTION (13 migrations).
-- Fichier généré par scripts/build-prod-sql.mjs : ne pas modifier à la main.
-- À coller TEL QUEL dans Supabase → SQL Editor → Run, sur un projet NEUF.
-- Tout s'exécute dans une seule transaction : en cas d'erreur, rien n'est appliqué.
-- =============================================================================
begin;

-- Sécurité : refuse de s'exécuter deux fois.
do $guard$
declare
  done boolean := false;
begin
  -- Requête dynamique : sur un projet neuf, la table n'existe pas encore.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select exists (select 1 from supabase_migrations.schema_migrations where version = $1)'
      into done using '20261128000000';
  end if;
  if done then
    raise exception 'Les migrations Kounachi sont déjà appliquées sur ce projet : rien à faire.';
  end if;
end;
$guard$;


-- ############################################################################
-- 20261128000000_multi_user_foundation.sql
-- ############################################################################
-- =============================================================================
-- Fondation multi-utilisateurs : un espace financier strictement privé par
-- utilisateur Supabase Auth.
--
-- Principes :
--   * Chaque ligne privée porte un user_id -> auth.users(id) ON DELETE CASCADE.
--     Supprimer un utilisateur supprime toutes SES données, et seulement elles.
--   * RLS activée sur chaque table : la base refuse l'accès même si le code
--     applicatif a un bug. Aucune séparation « visuelle ».
--   * Les clés étrangères entre tables privées sont COMPOSITES (id, user_id) :
--     impossible de rattacher une transaction au compte bancaire d'un autre
--     utilisateur, même en devinant son UUID.
--   * Le rôle anon n'a aucun privilège sur ces tables.
--   * Aucun nom d'utilisateur codé en dur : ajouter un membre de la famille =
--     inviter un nouvel utilisateur, sans changement de code ni de schéma.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Utilitaire : updated_at
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profil et paramètres (1 ligne par utilisateur, créée automatiquement)
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.user_settings (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  currency    text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  locale      text not null default 'fr-FR' check (char_length(locale) <= 16),
  ai_enabled  boolean not null default true,
  preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object'),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Données financières
-- ---------------------------------------------------------------------------
create table public.accounts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  type            text not null default 'checking'
                    check (type in ('checking', 'savings', 'credit', 'cash', 'investment', 'other')),
  currency        text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  opening_balance numeric(14, 2) not null default 0,
  archived        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id)
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  kind       text not null check (kind in ('income', 'expense')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, kind, name)
);

create table public.transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id  uuid not null,
  category_id uuid,
  kind        text not null check (kind in ('income', 'expense')),
  amount      numeric(14, 2) not null check (amount > 0),
  occurred_on date not null default current_date,
  description text not null default '' check (char_length(description) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade,
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete set null (category_id)
);

create table public.budgets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id uuid not null,
  month       date not null check (month = date_trunc('month', month)::date),
  amount      numeric(14, 2) not null check (amount > 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, category_id, month),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete cascade
);

create table public.goals (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 80),
  target_amount numeric(14, 2) not null check (target_amount > 0),
  saved_amount  numeric(14, 2) not null default 0 check (saved_amount >= 0),
  target_date   date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Assistant IA : conversations privées
-- ---------------------------------------------------------------------------
create table public.ai_conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title      text not null default 'Nouvelle conversation' check (char_length(title) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.ai_messages (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conversation_id uuid not null,
  role            text not null check (role in ('user', 'assistant')),
  content         text not null check (char_length(content) <= 50000),
  created_at      timestamptz not null default now(),
  foreign key (conversation_id, user_id) references public.ai_conversations (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Index (toujours préfixés par user_id : chaque requête est filtrée par lui)
-- ---------------------------------------------------------------------------
create index on public.accounts (user_id);
create index on public.categories (user_id);
create index on public.transactions (user_id, occurred_on desc);
create index on public.transactions (account_id);
create index on public.transactions (category_id);
create index on public.budgets (user_id, month);
create index on public.budgets (category_id);
create index on public.goals (user_id);
create index on public.ai_conversations (user_id, updated_at desc);
create index on public.ai_messages (conversation_id, created_at);
create index on public.ai_messages (user_id);

-- ---------------------------------------------------------------------------
-- Triggers updated_at
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles', 'user_settings', 'accounts', 'transactions',
                           'budgets', 'goals', 'ai_conversations']
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS : activée et forcée partout, politiques « propriétaire uniquement »
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles', 'user_settings', 'accounts', 'categories',
                           'transactions', 'budgets', 'goals', 'ai_conversations', 'ai_messages']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
  end loop;

  -- Tables à CRUD complet par le propriétaire.
  foreach t in array array['accounts', 'categories', 'transactions', 'budgets', 'goals',
                           'ai_conversations', 'ai_messages']
  loop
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
  end loop;

  -- Profil et paramètres : créés par trigger, supprimés par cascade.
  -- L'utilisateur ne peut que les lire et les modifier.
  foreach t in array array['profiles', 'user_settings']
  loop
    execute format('grant select, update on public.%I to authenticated', t);
    execute format(
      'create policy owner_select on public.%I for select to authenticated
         using (user_id = (select auth.uid()))', t);
    execute format(
      'create policy owner_update on public.%I for update to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
  end loop;
end;
$$;

-- Le user_id d'une ligne ne peut jamais changer (défense en profondeur, en plus
-- du WITH CHECK des politiques UPDATE).
create or replace function public.prevent_user_id_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'user_settings', 'accounts', 'categories',
                           'transactions', 'budgets', 'goals', 'ai_conversations', 'ai_messages']
  loop
    execute format(
      'create trigger prevent_user_id_change before update of user_id on public.%I
         for each row execute function public.prevent_user_id_change()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Création automatique du profil et des paramètres à l'inscription
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                  split_part(coalesce(new.email, ''), '@', 1)), 80)
  );

  insert into public.user_settings (user_id) values (new.id);

  insert into public.categories (user_id, name, kind)
  select new.id, c.name, c.kind
  from (values
    ('Salaire', 'income'), ('Autres revenus', 'income'),
    ('Logement', 'expense'), ('Alimentation', 'expense'), ('Transport', 'expense'),
    ('Santé', 'expense'), ('Loisirs', 'expense'), ('Factures', 'expense'),
    ('Autres dépenses', 'expense')
  ) as c (name, kind);

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ############################################################################
-- 20261129000000_level1_hardening.sql
-- ############################################################################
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

-- ############################################################################
-- 20261130000000_morocco.sql
-- ############################################################################
-- Adaptation au Maroc :
--  - dirham (MAD) par défaut pour les nouveaux utilisateurs et les nouveaux comptes ;
--  - deux types de comptes courants au Maroc : Daret (tontine) et wallet mobile ;
--  - catégories par défaut adaptées à la vie quotidienne marocaine.
-- Les utilisateurs existants gardent leurs réglages et leurs catégories.

alter table public.user_settings alter column currency set default 'MAD';
alter table public.accounts alter column currency set default 'MAD';

alter table public.accounts drop constraint accounts_type_check;
alter table public.accounts add constraint accounts_type_check
  check (type in ('checking', 'savings', 'credit', 'cash', 'investment', 'mobile_wallet', 'daret', 'other'));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                  split_part(coalesce(new.email, ''), '@', 1)), 80)
  );

  insert into public.user_settings (user_id) values (new.id);

  insert into public.categories (user_id, name, kind)
  select new.id, c.name, c.kind
  from (values
    ('Salaire', 'income'),
    ('Commerce / freelance', 'income'),
    ('Argent reçu de la famille', 'income'),
    ('Transferts de l''étranger', 'income'),
    ('Daret reçue', 'income'),
    ('Autres revenus', 'income'),
    ('Loyer / crédit logement', 'expense'),
    ('Courses & hanout', 'expense'),
    ('Eau & électricité', 'expense'),
    ('Téléphone & internet', 'expense'),
    ('Transport & carburant', 'expense'),
    ('Santé & pharmacie', 'expense'),
    ('Scolarité & enfants', 'expense'),
    ('Aide à la famille', 'expense'),
    ('Zakat & sadaqa', 'expense'),
    ('Ramadan & Aïd', 'expense'),
    ('Mariages & fêtes', 'expense'),
    ('Cotisation daret', 'expense'),
    ('Crédit / remboursement', 'expense'),
    ('Loisirs & sorties', 'expense'),
    ('Autres dépenses', 'expense')
  ) as c (name, kind);

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ############################################################################
-- 20261201000000_carnet.sql
-- ############################################################################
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

-- ############################################################################
-- 20261202000000_editing_rules.sql
-- ############################################################################
-- =============================================================================
-- Lot A : fondations pour l'édition, l'archivage des comptes et la gestion des
-- catégories. Règles imposées par la base (l'interface ne peut pas les contourner).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Catégories : clé fixe (catégories par défaut), masquage, date de modification
-- ---------------------------------------------------------------------------
alter table public.categories
  add column key text check (key ~ '^[a-z_]{2,40}$'),
  add column hidden boolean not null default false,
  add column updated_at timestamptz not null default now(),
  add constraint categories_user_key_unique unique (user_id, key);

create trigger set_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

-- Clés des catégories par défaut (nouvel ensemble marocain + ancien ensemble).
create table private.default_category_keys (
  name text not null,
  kind text not null,
  key  text not null,
  primary key (name, kind)
);
insert into private.default_category_keys (name, kind, key) values
  ('Salaire', 'income', 'salary'),
  ('Commerce / freelance', 'income', 'business'),
  ('Argent reçu de la famille', 'income', 'family_received'),
  ('Transferts de l''étranger', 'income', 'transfers_abroad'),
  ('Daret reçue', 'income', 'daret_received'),
  ('Autres revenus', 'income', 'other_income'),
  ('Loyer / crédit logement', 'expense', 'housing'),
  ('Courses & hanout', 'expense', 'groceries'),
  ('Eau & électricité', 'expense', 'utilities'),
  ('Téléphone & internet', 'expense', 'phone'),
  ('Transport & carburant', 'expense', 'transport'),
  ('Santé & pharmacie', 'expense', 'health'),
  ('Scolarité & enfants', 'expense', 'school'),
  ('Aide à la famille', 'expense', 'family_help'),
  ('Zakat & sadaqa', 'expense', 'zakat'),
  ('Ramadan & Aïd', 'expense', 'ramadan_aid'),
  ('Mariages & fêtes', 'expense', 'celebrations'),
  ('Cotisation daret', 'expense', 'daret_contribution'),
  ('Crédit / remboursement', 'expense', 'loan'),
  ('Loisirs & sorties', 'expense', 'leisure'),
  ('Autres dépenses', 'expense', 'other_expense'),
  -- ancien ensemble (comptes créés avant l'adaptation au Maroc)
  ('Logement', 'expense', 'housing'),
  ('Alimentation', 'expense', 'groceries'),
  ('Transport', 'expense', 'transport'),
  ('Santé', 'expense', 'health'),
  ('Loisirs', 'expense', 'leisure'),
  ('Factures', 'expense', 'bills');
revoke all on private.default_category_keys from public, anon, authenticated;

-- Utilisateurs existants : on retrouve la clé d'après le nom par défaut.
update public.categories c
   set key = d.key
  from private.default_category_keys d
 where c.name = d.name and c.kind = d.kind and c.key is null;

-- Nouveaux utilisateurs : catégories marocaines créées avec leur clé.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                  split_part(coalesce(new.email, ''), '@', 1)), 80)
  );

  insert into public.user_settings (user_id) values (new.id);

  insert into public.categories (user_id, name, kind, key)
  select new.id, d.name, d.kind, d.key
    from private.default_category_keys d
   where d.name not in ('Logement', 'Alimentation', 'Transport', 'Santé', 'Loisirs', 'Factures');

  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Droits PAR COLONNE : un utilisateur peut créer une catégorie (nom, type, masquage)
-- et la renommer / masquer. Il ne peut ni fixer ni changer une clé, ni changer le
-- type (ce qui rendrait ses transactions incohérentes).
revoke insert, update on public.categories from authenticated;
grant insert (user_id, name, kind, hidden) on public.categories to authenticated;
grant update (name, hidden) on public.categories to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Une transaction a une catégorie du même type (dépense / revenu)
-- ---------------------------------------------------------------------------
create or replace function public.check_transaction_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category_id is not null and (tg_op = 'INSERT'
      or new.category_id is distinct from old.category_id or new.kind is distinct from old.kind) then
    if exists (select 1 from public.categories c
                where c.id = new.category_id and c.user_id = new.user_id and c.kind <> new.kind) then
      raise exception 'category_kind_mismatch' using errcode = '23514';
    end if;
  end if;

  -- Pas de nouvelle opération dans un compte archivé (corriger une ancienne reste possible).
  if tg_op = 'INSERT' or new.account_id is distinct from old.account_id then
    if exists (select 1 from public.accounts a
                where a.id = new.account_id and a.user_id = new.user_id and a.archived) then
      raise exception 'account_archived' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger check_transaction_rules
  before insert or update of category_id, kind, account_id on public.transactions
  for each row execute function public.check_transaction_rules();

-- ---------------------------------------------------------------------------
-- 3. La devise d'un compte est figée dès qu'il a des transactions
-- ---------------------------------------------------------------------------
create or replace function public.lock_account_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.currency is distinct from old.currency
     and exists (select 1 from public.transactions t where t.account_id = old.id and t.user_id = old.user_id) then
    raise exception 'account_currency_locked' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lock_account_currency
  before update of currency on public.accounts
  for each row execute function public.lock_account_currency();

-- ---------------------------------------------------------------------------
-- 4. Le sens d'une dette (je dois / on me doit) est figé après un remboursement
-- ---------------------------------------------------------------------------
create or replace function public.lock_debt_direction()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.direction is distinct from old.direction and old.paid > 0 then
    raise exception 'debt_direction_locked' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lock_debt_direction
  before update of direction on public.debts
  for each row execute function public.lock_debt_direction();

-- ############################################################################
-- 20261203000000_category_names.sql
-- ############################################################################
-- Lot D : noms de catégories.
-- Deux catégories du même type ne peuvent pas porter le même nom, même en ne
-- différant que par les majuscules ou les espaces en début / fin
-- (« Cadeaux », « cadeaux », « Cadeaux  »). Un nom ne peut pas être vide.

alter table public.categories
  add constraint categories_name_not_blank check (char_length(btrim(name)) >= 1);

create unique index categories_user_kind_name_ci
  on public.categories (user_id, kind, lower(btrim(name)));

-- ############################################################################
-- 20261204000000_goals_debts_editing.sql
-- ############################################################################
-- =============================================================================
-- Lot E : modification et clôture des objectifs et des dettes / créances.
-- Remboursements reliés à leur dette, montant remboursé tenu à jour par la base.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Objectifs : clôture, et jamais plus de mis de côté que de visé
-- ---------------------------------------------------------------------------
alter table public.goals
  add column closed_at timestamptz,
  add constraint goals_saved_le_target check (saved_amount <= target_amount);
-- (target_amount > 0 et saved_amount >= 0 existent déjà depuis la fondation.)

-- ---------------------------------------------------------------------------
-- 2. Dettes : clôture, et identifiant composite pour les relier aux opérations
-- ---------------------------------------------------------------------------
alter table public.debts
  add column closed_at timestamptz,
  add constraint debts_id_user_unique unique (id, user_id);

-- ---------------------------------------------------------------------------
-- 3. Lien opération → dette. Clé composite : on ne peut relier un remboursement
--    qu'à SA propre dette. RESTRICT : une dette qui a des remboursements reliés
--    ne peut pas être supprimée (jamais d'opération orpheline).
-- ---------------------------------------------------------------------------
alter table public.transactions
  add column debt_id uuid,
  add constraint transactions_debt_fk foreign key (debt_id, user_id)
    references public.debts (id, user_id) on delete restrict;
create index on public.transactions (debt_id) where debt_id is not null;

-- ---------------------------------------------------------------------------
-- 4. Synchronisation du montant remboursé (création, modification, suppression
--    d'un remboursement relié) + garde-fous.
-- ---------------------------------------------------------------------------
create or replace function public.sync_debt_repayment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  d public.debts%rowtype;
  delta numeric(14, 2);
begin
  -- Le lien d'une opération à sa dette ne change pas après coup.
  if tg_op = 'UPDATE' and new.debt_id is distinct from old.debt_id then
    raise exception 'debt_link_locked' using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    if old.debt_id is null then return old; end if;
    update public.debts
       set paid = greatest(paid - old.amount, 0)
     where id = old.debt_id and user_id = old.user_id;
    return old;
  end if;

  if new.debt_id is null then return new; end if;

  select * into d from public.debts where id = new.debt_id and user_id = new.user_id for update;
  if not found then
    raise exception 'debt_not_found' using errcode = '23503';
  end if;

  -- « Je dois » se rembourse par une dépense, « on me doit » par un revenu.
  if (d.direction = 'i_owe' and new.kind <> 'expense') or (d.direction = 'owed_to_me' and new.kind <> 'income') then
    raise exception 'debt_kind_mismatch' using errcode = '23514';
  end if;

  delta := new.amount - case when tg_op = 'UPDATE' then old.amount else 0 end;
  if delta > 0 and d.closed_at is not null then
    raise exception 'debt_closed' using errcode = '23514';
  end if;
  if d.paid + delta > d.amount then
    raise exception 'debt_overpaid' using errcode = '23514';
  end if;

  if delta <> 0 then
    update public.debts set paid = paid + delta where id = d.id and user_id = d.user_id;
  end if;
  return new;
end;
$$;

create trigger sync_debt_repayment
  after insert or update of amount, kind, debt_id or delete on public.transactions
  for each row execute function public.sync_debt_repayment();

-- Remboursement sans compte : aucun remboursement sur une dette clôturée.
create or replace function public.check_debt_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.paid > old.paid and old.closed_at is not null and new.closed_at is not null then
    raise exception 'debt_closed' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger check_debt_rules
  before update of paid on public.debts
  for each row execute function public.check_debt_rules();

-- Objectif clôturé : on n'y met plus d'argent de côté (il faut d'abord le rouvrir).
create or replace function public.check_goal_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.saved_amount > old.saved_amount and old.closed_at is not null and new.closed_at is not null then
    raise exception 'goal_closed' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger check_goal_rules
  before update of saved_amount on public.goals
  for each row execute function public.check_goal_rules();

-- ---------------------------------------------------------------------------
-- 5. Droits par colonne : jamais id, user_id, created_at ; type d'objectif figé.
-- ---------------------------------------------------------------------------
revoke insert, update on public.goals from authenticated;
grant insert (user_id, name, kind, target_amount, saved_amount, target_date) on public.goals to authenticated;
grant update (name, target_amount, saved_amount, target_date, closed_at) on public.goals to authenticated;

revoke insert, update on public.debts from authenticated;
grant insert (user_id, person, direction, amount, paid, due_date, note) on public.debts to authenticated;
grant update (person, direction, amount, paid, due_date, note, closed_at) on public.debts to authenticated;

-- ############################################################################
-- 20261205000000_daret_links.sql
-- ############################################################################
-- =============================================================================
-- Lot F : liaison daret ↔ opérations.
-- - Un tour de daret par ligne (daret_rounds) : cotisation due / payée,
--   cagnotte attendue / reçue (seulement sur MON tour), statuts tenus par la base.
-- - Une opération peut être reliée à la cotisation d'un tour (dépense) OU à la
--   cagnotte d'un tour (revenu), jamais aux deux, ni en même temps à une dette.
-- - darets.last_paid_month et darets.received restent à jour automatiquement.
-- Même rigueur que le lot E : clés composites (id, user_id), RESTRICT, RLS,
-- double authentification, user_id immuable.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Daret : clôture + identifiant composite
-- ---------------------------------------------------------------------------
alter table public.darets
  add column closed_at timestamptz,
  add constraint darets_id_user_unique unique (id, user_id);

-- ---------------------------------------------------------------------------
-- 2. Tours de daret
-- ---------------------------------------------------------------------------
create table public.daret_rounds (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  daret_id          uuid not null,
  round_no          int not null check (round_no between 1 and 100),
  month             date not null check (month = date_trunc('month', month)::date),
  contribution_due  numeric(14, 2) not null check (contribution_due > 0),
  contribution_paid numeric(14, 2) not null default 0,
  pot_due           numeric(14, 2) not null default 0 check (pot_due >= 0),
  pot_received      numeric(14, 2) not null default 0,
  contribution_status text generated always as (
    case when contribution_paid = 0 then 'pending'
         when contribution_paid < contribution_due then 'partial'
         else 'paid' end) stored,
  pot_status text generated always as (
    case when pot_due = 0 then 'none'
         when pot_received = 0 then 'pending'
         when pot_received < pot_due then 'partial'
         else 'received' end) stored,
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Supprimer une daret supprime ses tours… sauf si des opérations y sont
  -- reliées (RESTRICT côté transactions) : jamais d'opération orpheline.
  foreign key (daret_id, user_id) references public.darets (id, user_id) on delete cascade,
  unique (daret_id, round_no),
  unique (id, user_id),
  constraint daret_rounds_contribution_range check (contribution_paid between 0 and contribution_due),
  constraint daret_rounds_pot_range check (pot_received between 0 and pot_due)
);
create index on public.daret_rounds (user_id);

alter table public.daret_rounds enable row level security;
-- Supabase accorde par défaut tous les droits à authenticated : on repart de zéro.
revoke all on public.daret_rounds from anon, authenticated, public;
-- Les tours sont créés et supprimés par la base (fonctions ci-dessous) ;
-- l'utilisateur ne peut que lire, marquer un paiement fait sans compte, ou clôturer.
grant select on public.daret_rounds to authenticated;
grant update (contribution_paid, pot_received, closed_at) on public.daret_rounds to authenticated;
create policy owner_select on public.daret_rounds for select to authenticated
  using (user_id = (select auth.uid()));
create policy owner_update on public.daret_rounds for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mfa_required on public.daret_rounds as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
create trigger set_updated_at before update on public.daret_rounds
  for each row execute function public.set_updated_at();
create trigger prevent_user_id_change before update of user_id on public.daret_rounds
  for each row execute function public.prevent_user_id_change();

-- ---------------------------------------------------------------------------
-- 3. Génération des tours (création d'une daret, changement de ses conditions)
--    SECURITY DEFINER : seule la base écrit les tours, toujours pour le
--    propriétaire de la daret (dont l'insertion a déjà passé la RLS).
-- ---------------------------------------------------------------------------
create or replace function private.generate_daret_rounds(d public.darets)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.daret_rounds (user_id, daret_id, round_no, month, contribution_due, pot_due)
  select d.user_id, d.id, n,
         (d.start_month + make_interval(months => n - 1))::date,
         d.contribution,
         case when n = d.my_turn then d.contribution * d.members else 0 end
    from generate_series(1, d.members) as n;
$$;
revoke all on function private.generate_daret_rounds(public.darets) from public;

create or replace function public.daret_rounds_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.generate_daret_rounds(new);
  return null;
end;
$$;
create trigger daret_rounds_on_insert
  after insert on public.darets
  for each row execute function public.daret_rounds_on_insert();

-- Conditions (cotisation, membres, tour, début) : modifiables tant que rien n'a
-- été payé ni reçu ; les tours sont alors recalculés.
create or replace function public.check_daret_terms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.contribution, new.members, new.my_turn, new.start_month)
     is distinct from (old.contribution, old.members, old.my_turn, old.start_month)
     and exists (select 1 from public.daret_rounds r
                  where r.daret_id = old.id and r.user_id = old.user_id
                    and (r.contribution_paid > 0 or r.pot_received > 0)) then
    raise exception 'daret_terms_locked' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_daret_terms
  before update of contribution, members, my_turn, start_month on public.darets
  for each row execute function public.check_daret_terms();

create or replace function public.regenerate_daret_rounds()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.contribution, new.members, new.my_turn, new.start_month)
     is distinct from (old.contribution, old.members, old.my_turn, old.start_month) then
    delete from public.daret_rounds where daret_id = new.id and user_id = new.user_id;
    perform private.generate_daret_rounds(new);
  end if;
  return null;
end;
$$;
create trigger regenerate_daret_rounds
  after update of contribution, members, my_turn, start_month on public.darets
  for each row execute function public.regenerate_daret_rounds();

-- ---------------------------------------------------------------------------
-- 4. Liens opération → tour (cotisation OU cagnotte), RESTRICT
-- ---------------------------------------------------------------------------
alter table public.transactions
  add column daret_contribution_round_id uuid,
  add column daret_pot_round_id uuid,
  add constraint transactions_daret_contribution_fk foreign key (daret_contribution_round_id, user_id)
    references public.daret_rounds (id, user_id) on delete restrict,
  add constraint transactions_daret_pot_fk foreign key (daret_pot_round_id, user_id)
    references public.daret_rounds (id, user_id) on delete restrict,
  -- Une opération sert à une seule chose : cotisation, cagnotte ou remboursement.
  add constraint transactions_single_link
    check (num_nonnulls(daret_contribution_round_id, daret_pot_round_id, debt_id) <= 1);
create index on public.transactions (daret_contribution_round_id) where daret_contribution_round_id is not null;
create index on public.transactions (daret_pot_round_id) where daret_pot_round_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Garde-fous AVANT écriture d'une opération reliée
-- ---------------------------------------------------------------------------
create or replace function public.check_daret_link()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  r public.daret_rounds%rowtype;
  d public.darets%rowtype;
  old_linked boolean := tg_op = 'UPDATE'
    and (old.daret_contribution_round_id is not null or old.daret_pot_round_id is not null);
  touched boolean;
  round_id uuid;
  is_pot boolean;
  already numeric(14, 2);
begin
  -- Une opération reliée reste à son propriétaire.
  if old_linked and new.user_id is distinct from old.user_id then
    raise exception 'daret_link_user_locked' using errcode = '23514';
  end if;

  -- Ce qui compte pour la daret : lien, montant, sens.
  touched := tg_op = 'INSERT'
    or new.daret_contribution_round_id is distinct from old.daret_contribution_round_id
    or new.daret_pot_round_id is distinct from old.daret_pot_round_id
    or new.amount is distinct from old.amount
    or new.kind is distinct from old.kind;
  if not touched then return new; end if;

  -- Ancien tour (on retire l'opération ou on la modifie) : il ne doit pas être clôturé.
  if old_linked then
    select * into r from public.daret_rounds
     where id = coalesce(old.daret_contribution_round_id, old.daret_pot_round_id) and user_id = old.user_id;
    select * into d from public.darets where id = r.daret_id and user_id = r.user_id;
    if r.closed_at is not null or d.closed_at is not null then
      raise exception 'daret_closed' using errcode = '23514';
    end if;
  end if;

  round_id := coalesce(new.daret_contribution_round_id, new.daret_pot_round_id);
  if round_id is null then return new; end if;
  is_pot := new.daret_pot_round_id is not null;

  select * into r from public.daret_rounds where id = round_id and user_id = new.user_id for update;
  if not found then
    raise exception 'daret_round_not_found' using errcode = '23503';
  end if;
  select * into d from public.darets where id = r.daret_id and user_id = r.user_id;

  -- Cotisation = dépense, cagnotte = revenu.
  if (not is_pot and new.kind <> 'expense') or (is_pot and new.kind <> 'income') then
    raise exception 'daret_kind_mismatch' using errcode = '23514';
  end if;

  if r.closed_at is not null or d.closed_at is not null then
    raise exception 'daret_closed' using errcode = '23514';
  end if;

  -- Montant déjà compté sur ce tour par CETTE opération (modification).
  already := case
    when tg_op = 'UPDATE' and not is_pot and old.daret_contribution_round_id = round_id then old.amount
    when tg_op = 'UPDATE' and is_pot and old.daret_pot_round_id = round_id then old.amount
    else 0 end;

  if is_pot then
    if r.pot_due = 0 then
      raise exception 'daret_pot_not_my_turn' using errcode = '23514';
    end if;
    if r.pot_received - already + new.amount > r.pot_due then
      raise exception 'daret_pot_overpaid' using errcode = '23514';
    end if;
  elsif r.contribution_paid - already + new.amount > r.contribution_due then
    raise exception 'daret_contribution_overpaid' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_daret_link
  before insert or update on public.transactions
  for each row execute function public.check_daret_link();

-- ---------------------------------------------------------------------------
-- 6. Resynchronisation APRÈS écriture (création, modification, suppression —
--    y compris depuis l'historique du lot B).
-- ---------------------------------------------------------------------------
create or replace function public.sync_daret_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Même tour, même rôle : un seul ajustement (écart de montant), pour ne jamais
  -- passer par un état intermédiaire sous le total des opérations reliées.
  if tg_op = 'UPDATE' and old.daret_contribution_round_id = new.daret_contribution_round_id then
    update public.daret_rounds set contribution_paid = contribution_paid - old.amount + new.amount
     where id = new.daret_contribution_round_id and user_id = new.user_id;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.daret_pot_round_id = new.daret_pot_round_id then
    update public.daret_rounds set pot_received = pot_received - old.amount + new.amount
     where id = new.daret_pot_round_id and user_id = new.user_id;
    return new;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    if old.daret_contribution_round_id is not null then
      update public.daret_rounds set contribution_paid = greatest(contribution_paid - old.amount, 0)
       where id = old.daret_contribution_round_id and user_id = old.user_id;
    elsif old.daret_pot_round_id is not null then
      update public.daret_rounds set pot_received = greatest(pot_received - old.amount, 0)
       where id = old.daret_pot_round_id and user_id = old.user_id;
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if new.daret_contribution_round_id is not null then
      update public.daret_rounds set contribution_paid = contribution_paid + new.amount
       where id = new.daret_contribution_round_id and user_id = new.user_id;
    elsif new.daret_pot_round_id is not null then
      update public.daret_rounds set pot_received = pot_received + new.amount
       where id = new.daret_pot_round_id and user_id = new.user_id;
    end if;
    return new;
  end if;
  return old;
end;
$$;
create trigger sync_daret_link
  after insert or update of amount, kind, daret_contribution_round_id, daret_pot_round_id or delete
  on public.transactions
  for each row execute function public.sync_daret_link();

-- ---------------------------------------------------------------------------
-- 7. Règles d'un tour (paiement marqué sans compte, clôture) et report sur la daret
-- ---------------------------------------------------------------------------
create or replace function public.check_daret_round_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  daret_closed timestamptz;
begin
  if new.contribution_paid > old.contribution_paid or new.pot_received > old.pot_received then
    select closed_at into daret_closed from public.darets where id = new.daret_id and user_id = new.user_id;
    if (old.closed_at is not null and new.closed_at is not null) or daret_closed is not null then
      raise exception 'daret_closed' using errcode = '23514';
    end if;
  end if;
  -- Jamais moins que ce que les opérations reliées justifient.
  if new.contribution_paid < (select coalesce(sum(t.amount), 0) from public.transactions t
                               where t.daret_contribution_round_id = new.id and t.user_id = new.user_id)
     or new.pot_received < (select coalesce(sum(t.amount), 0) from public.transactions t
                             where t.daret_pot_round_id = new.id and t.user_id = new.user_id) then
    raise exception 'daret_paid_below_linked' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_daret_round_rules
  before update of contribution_paid, pot_received on public.daret_rounds
  for each row execute function public.check_daret_round_rules();

-- darets.last_paid_month = dernier tour dont la cotisation est entièrement payée ;
-- darets.received = cagnotte de mon tour entièrement reçue.
create or replace function private.sync_daret_summary(p_daret uuid, p_user uuid)
returns void
language sql
set search_path = ''
as $$
  update public.darets d
     set last_paid_month = (select max(r.month) from public.daret_rounds r
                             where r.daret_id = d.id and r.user_id = d.user_id
                               and r.contribution_status = 'paid'),
         received = exists (select 1 from public.daret_rounds r
                             where r.daret_id = d.id and r.user_id = d.user_id
                               and r.pot_status = 'received')
   where d.id = p_daret and d.user_id = p_user
     and (d.last_paid_month, d.received) is distinct from (
       (select max(r.month) from public.daret_rounds r
         where r.daret_id = d.id and r.user_id = d.user_id and r.contribution_status = 'paid'),
       exists (select 1 from public.daret_rounds r
                where r.daret_id = d.id and r.user_id = d.user_id and r.pot_status = 'received'));
$$;
grant execute on function private.sync_daret_summary(uuid, uuid) to authenticated;

create or replace function public.sync_daret_summary()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.sync_daret_summary(new.daret_id, new.user_id);
  return null;
end;
$$;
create trigger sync_daret_summary
  after update of contribution_paid, pot_received on public.daret_rounds
  for each row execute function public.sync_daret_summary();

-- ---------------------------------------------------------------------------
-- 8. Darets existantes : création des tours avec l'état connu
--    (cotisations jusqu'à last_paid_month payées, cagnotte reçue si received).
-- ---------------------------------------------------------------------------
do $$
declare d public.darets;
begin
  for d in select * from public.darets loop
    perform private.generate_daret_rounds(d);
  end loop;
end;
$$;

update public.daret_rounds r
   set contribution_paid = r.contribution_due
  from public.darets d
 where d.id = r.daret_id and d.user_id = r.user_id
   and d.last_paid_month is not null and r.month <= d.last_paid_month;

update public.daret_rounds r
   set pot_received = r.pot_due
  from public.darets d
 where d.id = r.daret_id and d.user_id = r.user_id
   and d.received and r.pot_due > 0;

-- ############################################################################
-- 20261206000000_bank_sms.sql
-- ############################################################################
-- =============================================================================
-- Lot G : rapprochement des messages bancaires et transferts liés.
-- - transactions.transfer_id : un transfert interne = DEUX lignes (une dépense
--   sur le compte de départ, un revenu sur le compte d'arrivée) qui se suivent
--   (montant, date, note) et se suppriment ensemble. Les soldes restent
--   justes ; les totaux du mois les excluent (vue monthly_flows).
-- - transactions.source : 'manual' ou 'bank_sms'.
-- - bank_sync_settings : autorisation, mode, comptes cibles, empreinte du jeton.
-- - bank_notifications : champs comptables extraits d'un SMS (jamais le texte
--   brut), dédoublonnage, application atomique avec anti-doublon ± 48 h.
-- Mêmes protections que les lots E et F : clés composites, RLS propriétaire,
-- double authentification, user_id immuable.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Transferts liés et origine des opérations
-- ---------------------------------------------------------------------------
alter table public.transactions
  add column transfer_id uuid,
  add column source text not null default 'manual' check (source in ('manual', 'bank_sms')),
  add constraint transactions_id_user_unique unique (id, user_id);
create unique index transactions_transfer_leg on public.transactions (transfer_id, kind) where transfer_id is not null;
create index transactions_user_transfer on public.transactions (user_id, transfer_id) where transfer_id is not null;

create or replace function public.check_transfer_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  sister public.transactions%rowtype;
begin
  if tg_op = 'UPDATE' and new.transfer_id is distinct from old.transfer_id then
    raise exception 'transfer_link_locked' using errcode = '23514';
  end if;
  if new.transfer_id is null then return new; end if;

  -- Un transfert n'est ni un remboursement ni une cotisation / cagnotte.
  if num_nonnulls(new.debt_id, new.daret_contribution_round_id, new.daret_pot_round_id) > 0 then
    raise exception 'transfer_not_linkable' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' then
    if new.kind is distinct from old.kind or new.account_id is distinct from old.account_id
       or new.user_id is distinct from old.user_id then
      raise exception 'transfer_leg_locked' using errcode = '23514';
    end if;
    -- Répercussion miroir (profondeur > 1) : les deux jambes restent égales.
    if pg_trigger_depth() > 1 then
      select * into sister from public.transactions
       where transfer_id = new.transfer_id and user_id = new.user_id and id <> new.id;
      if found and sister.amount <> new.amount then
        raise exception 'transfer_amount_mismatch' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  -- Création : uniquement par create_linked_transfer (jamais une jambe isolée).
  if coalesce(current_setting('kounachi.transfer', true), '') <> 'on' then
    raise exception 'transfer_direct_insert' using errcode = '42501';
  end if;
  select * into sister from public.transactions where transfer_id = new.transfer_id and id <> new.id;
  if found then
    if sister.user_id <> new.user_id or sister.account_id = new.account_id
       or sister.kind = new.kind or sister.amount <> new.amount then
      raise exception 'transfer_invalid' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger check_transfer_rules
  before insert or update on public.transactions
  for each row execute function public.check_transfer_rules();

-- Jambe sœur : suit montant, date et note ; supprimée avec sa jumelle.
create or replace function public.mirror_transfer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then
    return null;
  end if;
  if tg_op = 'DELETE' then
    if old.transfer_id is not null then
      delete from public.transactions
       where transfer_id = old.transfer_id and user_id = old.user_id and id <> old.id;
    end if;
    return old;
  end if;
  if new.transfer_id is not null
     and (new.amount, new.occurred_on, new.description) is distinct from (old.amount, old.occurred_on, old.description) then
    update public.transactions
       set amount = new.amount, occurred_on = new.occurred_on, description = new.description
     where transfer_id = new.transfer_id and user_id = new.user_id and id <> new.id;
  end if;
  return new;
end;
$$;
create trigger mirror_transfer
  after update or delete on public.transactions
  for each row execute function public.mirror_transfer();

-- Création atomique d'un transfert (cœur partagé, puis API publique).
create or replace function private.create_linked_transfer_for(
  p_user uuid, p_from uuid, p_to uuid, p_amount numeric, p_occurred_on date,
  p_description text, p_source text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  tid uuid := gen_random_uuid();
  currencies int;
begin
  if p_from is null or p_to is null or p_from = p_to then
    raise exception 'transfer_same_account' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'transfer_amount_invalid' using errcode = '23514';
  end if;
  if (select count(*) from public.accounts where id in (p_from, p_to) and user_id = p_user) <> 2 then
    raise exception 'transfer_account_not_found' using errcode = '23503';
  end if;
  select count(distinct currency) into currencies from public.accounts where id in (p_from, p_to) and user_id = p_user;
  if currencies <> 1 then
    raise exception 'transfer_currency_mismatch' using errcode = '23514';
  end if;

  perform set_config('kounachi.transfer', 'on', true);
  insert into public.transactions (user_id, account_id, kind, amount, occurred_on, description, transfer_id, source)
  values (p_user, p_from, 'expense', p_amount, coalesce(p_occurred_on, current_date), left(coalesce(p_description, ''), 200), tid, p_source);
  insert into public.transactions (user_id, account_id, kind, amount, occurred_on, description, transfer_id, source)
  values (p_user, p_to, 'income', p_amount, coalesce(p_occurred_on, current_date), left(coalesce(p_description, ''), 200), tid, p_source);
  perform set_config('kounachi.transfer', 'off', true);
  return tid;
end;
$$;
revoke all on function private.create_linked_transfer_for(uuid, uuid, uuid, numeric, date, text, text) from public;

-- Appelée par la personne connectée : SECURITY DEFINER contourne la RLS, donc
-- on vérifie nous-mêmes l'identité ET la double authentification.
create or replace function public.create_linked_transfer(
  p_from_account uuid, p_to_account uuid, p_amount numeric,
  p_occurred_on date default null, p_description text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not private.mfa_satisfied() then raise exception 'mfa_required' using errcode = '42501'; end if;
  return private.create_linked_transfer_for(uid, p_from_account, p_to_account, p_amount, p_occurred_on, p_description, 'manual');
end;
$$;
revoke all on function public.create_linked_transfer(uuid, uuid, numeric, date, text) from public, anon;
grant execute on function public.create_linked_transfer(uuid, uuid, numeric, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Totaux du mois sans les transferts internes (vue soumise à la RLS)
-- ---------------------------------------------------------------------------
create view public.monthly_flows with (security_invoker = true) as
select t.user_id,
       date_trunc('month', t.occurred_on)::date as month,
       a.currency,
       coalesce(sum(t.amount) filter (where t.kind = 'income'), 0)::numeric(14, 2) as income,
       coalesce(sum(t.amount) filter (where t.kind = 'expense'), 0)::numeric(14, 2) as expense
  from public.transactions t
  join public.accounts a on a.id = t.account_id and a.user_id = t.user_id
 where t.transfer_id is null
   and not a.archived            -- comptes archivés : hors totaux (lot C)
 group by t.user_id, date_trunc('month', t.occurred_on), a.currency;
revoke all on public.monthly_flows from anon, public;
grant select on public.monthly_flows to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Préférences des messages bancaires
-- ---------------------------------------------------------------------------
create table public.bank_sync_settings (
  user_id                 uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled                 boolean not null default false,
  auto_apply              boolean not null default false,
  default_bank_account_id uuid,
  cash_account_id         uuid,
  -- Empreinte SHA-256 (hex) du jeton : le jeton lui-même n'est jamais stocké.
  webhook_token_hash      text check (webhook_token_hash ~ '^[0-9a-f]{64}$'),
  token_created_at        timestamptz,
  updated_at              timestamptz not null default now(),
  foreign key (default_bank_account_id, user_id) references public.accounts (id, user_id) on delete set null (default_bank_account_id),
  foreign key (cash_account_id, user_id) references public.accounts (id, user_id) on delete set null (cash_account_id)
);
create unique index bank_sync_settings_token on public.bank_sync_settings (webhook_token_hash) where webhook_token_hash is not null;

-- ---------------------------------------------------------------------------
-- 4. Boîte de rapprochement : champs extraits seulement, jamais le SMS brut
-- ---------------------------------------------------------------------------
create table public.bank_notifications (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dedup_hash             text not null check (dedup_hash ~ '^[0-9a-f]{64}$'),
  bank_label             text not null default '' check (char_length(bank_label) <= 40),
  operation_kind         text not null check (operation_kind in ('withdrawal', 'income', 'expense')),
  amount                 numeric(14, 2) not null check (amount > 0),
  currency               text not null default 'MAD' check (currency ~ '^[A-Z]{3}$'),
  occurred_at            timestamptz not null default now(),
  merchant_or_ref        text not null default '' check (char_length(merchant_or_ref) <= 80),
  account_id             uuid,
  target_account_id      uuid,
  status                 text not null default 'pending'
                           check (status in ('pending', 'applied', 'duplicate_ignored', 'dismissed')),
  matched_transaction_id uuid,
  created_at             timestamptz not null default now(),
  unique (user_id, dedup_hash),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete set null (account_id),
  foreign key (target_account_id, user_id) references public.accounts (id, user_id) on delete set null (target_account_id),
  foreign key (matched_transaction_id, user_id) references public.transactions (id, user_id)
    on delete set null (matched_transaction_id)
);
create index bank_notifications_pending on public.bank_notifications (user_id, created_at desc) where status = 'pending';

-- RLS, double authentification, user_id immuable — comme toutes les tables privées.
do $$
declare t text;
begin
  foreach t in array array['bank_sync_settings', 'bank_notifications']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('create policy owner_select on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy owner_insert on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy owner_update on public.%I for update to authenticated
                      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy owner_delete on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy mfa_required on public.%I as restrictive for all to authenticated
                      using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()))', t);
    execute format('create trigger prevent_user_id_change before update of user_id on public.%I
                      for each row execute function public.prevent_user_id_change()', t);
  end loop;
end;
$$;
create trigger set_updated_at before update on public.bank_sync_settings
  for each row execute function public.set_updated_at();

-- Droits par colonne. L'empreinte du jeton s'écrit mais ne se relit jamais.
grant select (user_id, enabled, auto_apply, default_bank_account_id, cash_account_id, token_created_at, updated_at)
  on public.bank_sync_settings to authenticated;
grant insert (user_id, enabled, auto_apply, default_bank_account_id, cash_account_id, webhook_token_hash, token_created_at)
  on public.bank_sync_settings to authenticated;
grant update (enabled, auto_apply, default_bank_account_id, cash_account_id, webhook_token_hash, token_created_at)
  on public.bank_sync_settings to authenticated;

grant select on public.bank_notifications to authenticated;
grant insert (user_id, dedup_hash, bank_label, operation_kind, amount, currency, occurred_at, merchant_or_ref,
              account_id, target_account_id) on public.bank_notifications to authenticated;
grant update (status, account_id, target_account_id) on public.bank_notifications to authenticated;
grant delete on public.bank_notifications to authenticated;

-- Une notification n'est « appliquée » ou « doublon » que par apply_bank_notification ;
-- la personne peut seulement l'ignorer, la remettre en attente, ou changer ses comptes.
create or replace function public.check_bank_notification_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('kounachi.bank_apply', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' and new.status <> 'pending' then
    raise exception 'bank_notification_status_locked' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status
     and (new.status not in ('pending', 'dismissed') or old.status not in ('pending', 'dismissed')) then
    raise exception 'bank_notification_status_locked' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger check_bank_notification_rules
  before insert or update on public.bank_notifications
  for each row execute function public.check_bank_notification_rules();

-- ---------------------------------------------------------------------------
-- 5. Application atomique d'une notification (anti-doublon ± 48 h)
-- ---------------------------------------------------------------------------
create or replace function private.apply_bank_notification_for(p_user uuid, p_notification_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.bank_sync_settings%rowtype;
  n public.bank_notifications%rowtype;
  acc uuid;
  target uuid;
  day date;
  dup uuid;
  tx uuid;
  tid uuid;
  label text;
begin
  select * into s from public.bank_sync_settings where user_id = p_user;
  if not found or not s.enabled then
    raise exception 'bank_sync_disabled' using errcode = '42501';
  end if;

  select * into n from public.bank_notifications where id = p_notification_id and user_id = p_user for update;
  if not found then
    raise exception 'bank_notification_not_found' using errcode = '23503';
  end if;
  if n.status <> 'pending' then
    return n.status; -- déjà traitée : rien à refaire (idempotent)
  end if;

  acc := coalesce(n.account_id, s.default_bank_account_id);
  if acc is null then
    raise exception 'bank_account_missing' using errcode = '23514';
  end if;
  if n.operation_kind = 'withdrawal' then
    target := coalesce(n.target_account_id, s.cash_account_id);
    if target is null then
      raise exception 'cash_account_missing' using errcode = '23514';
    end if;
  end if;

  day := (n.occurred_at at time zone 'Africa/Casablanca')::date;
  label := left(nullif(btrim(concat_ws(' · ', nullif(n.bank_label, ''), nullif(n.merchant_or_ref, ''))), ''), 200);

  -- Anti-doublon : même compte, même montant exact, même sens (ou transfert
  -- déjà saisi pour un retrait), à ± 48 h, pas déjà rapproché d'un autre SMS.
  select t.id into dup
    from public.transactions t
   where t.user_id = p_user
     and t.account_id = acc
     and t.amount = n.amount
     and t.kind = case when n.operation_kind = 'income' then 'income' else 'expense' end
     and t.occurred_on between day - 2 and day + 2
     and (case when n.operation_kind = 'withdrawal' then t.transfer_id is not null else t.transfer_id is null end)
     and not exists (select 1 from public.bank_notifications b
                      where b.user_id = p_user and b.matched_transaction_id = t.id and b.id <> n.id)
   order by abs(t.occurred_on - day), t.created_at
   limit 1;

  perform set_config('kounachi.bank_apply', 'on', true);
  if dup is not null then
    update public.bank_notifications
       set status = 'duplicate_ignored', matched_transaction_id = dup, account_id = acc, target_account_id = target
     where id = n.id;
    perform set_config('kounachi.bank_apply', 'off', true);
    return 'duplicate_ignored';
  end if;

  if n.operation_kind = 'withdrawal' then
    tid := private.create_linked_transfer_for(p_user, acc, target, n.amount, day, coalesce(label, 'GAB'), 'bank_sms');
    select t.id into tx from public.transactions t where t.transfer_id = tid and t.kind = 'expense';
  else
    insert into public.transactions (user_id, account_id, kind, amount, occurred_on, description, source)
    values (p_user, acc, case when n.operation_kind = 'income' then 'income' else 'expense' end,
            n.amount, day, coalesce(label, ''), 'bank_sms')
    returning id into tx;
  end if;

  update public.bank_notifications
     set status = 'applied', matched_transaction_id = tx, account_id = acc, target_account_id = target
   where id = n.id;
  perform set_config('kounachi.bank_apply', 'off', true);
  return 'applied';
end;
$$;
revoke all on function private.apply_bank_notification_for(uuid, uuid) from public;

create or replace function public.apply_bank_notification(p_notification_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not private.mfa_satisfied() then raise exception 'mfa_required' using errcode = '42501'; end if;
  return private.apply_bank_notification_for(uid, p_notification_id);
end;
$$;
revoke all on function public.apply_bank_notification(uuid) from public, anon;
grant execute on function public.apply_bank_notification(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Réception depuis le téléphone (Raccourcis iOS, MacroDroid / Tasker)
--    Le jeton personnel remplace la session : on retrouve la personne par
--    l'empreinte SHA-256 de son jeton. Seuls les champs extraits arrivent ici.
-- ---------------------------------------------------------------------------
create or replace function public.ingest_bank_notification(
  p_token text, p_dedup_hash text, p_bank_label text, p_operation_kind text,
  p_amount numeric, p_currency text, p_occurred_at timestamptz, p_merchant_or_ref text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.bank_sync_settings%rowtype;
  nid uuid;
begin
  if p_token is null or char_length(p_token) < 32 then
    raise exception 'bank_token_invalid' using errcode = '28000';
  end if;
  select * into s from public.bank_sync_settings
   where webhook_token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');
  if not found then
    raise exception 'bank_token_invalid' using errcode = '28000';
  end if;
  if not s.enabled then
    raise exception 'bank_sync_disabled' using errcode = '42501';
  end if;

  insert into public.bank_notifications
    (user_id, dedup_hash, bank_label, operation_kind, amount, currency, occurred_at, merchant_or_ref,
     account_id, target_account_id)
  values (s.user_id, p_dedup_hash, left(coalesce(p_bank_label, ''), 40), p_operation_kind, p_amount,
          coalesce(nullif(p_currency, ''), 'MAD'), coalesce(p_occurred_at, now()), left(coalesce(p_merchant_or_ref, ''), 80),
          s.default_bank_account_id, case when p_operation_kind = 'withdrawal' then s.cash_account_id end)
  on conflict (user_id, dedup_hash) do nothing
  returning id into nid;

  if nid is null then
    return 'duplicate';            -- renvoi identique : ignoré en silence
  end if;
  if s.auto_apply then
    return private.apply_bank_notification_for(s.user_id, nid);
  end if;
  return 'pending';
end;
$$;
revoke all on function public.ingest_bank_notification(text, text, text, text, numeric, text, timestamptz, text) from public;
grant execute on function public.ingest_bank_notification(text, text, text, text, numeric, text, timestamptz, text) to anon, authenticated;

-- ############################################################################
-- 20261207000000_bank_ingest_rate_limit.sql
-- ############################################################################
-- =============================================================================
-- Lot G (suite) : limitation de débit de /api/bank-notifications/ingest.
-- Comme le plafond de l'assistant, la règle vit dans la base : elle tient
-- quel que soit le nombre d'instances du serveur.
-- - Jeton valide : 30 requêtes / minute et 200 / heure par personne.
-- - Jeton invalide ou absent : 10 essais / 15 minutes par IP, puis refus.
--   (Une IP partagée — réseau mobile, NAT — n'est jamais bloquée pour les
--   jetons valides : seuls les mauvais essais y sont comptés.)
-- Seules des empreintes SHA-256 sont stockées : ni jeton, ni IP, ni SMS.
-- La garde ne touche jamais à bank_notifications.
-- =============================================================================

create table private.bank_ingest_hits (
  id      bigint generated always as identity primary key,
  bucket  text not null check (bucket in ('user', 'ip_fail')),
  key     text not null check (char_length(key) between 1 and 80),
  at      timestamptz not null default now()
);
create index bank_ingest_hits_lookup on private.bank_ingest_hits (bucket, key, at desc);
revoke all on private.bank_ingest_hits from public, anon, authenticated;

-- Secondes avant qu'une place se libère dans la fenêtre : il faut attendre que
-- le p_limit-ième passage le plus récent sorte de la fenêtre.
create or replace function private.bank_ingest_retry_after(
  p_bucket text, p_key text, p_window interval, p_limit int, p_now timestamptz
)
returns int
language sql
stable
set search_path = ''
as $$
  select greatest(1, ceil(extract(epoch from (h.at + p_window - p_now)))::int)
    from private.bank_ingest_hits h
   where h.bucket = p_bucket and h.key = p_key and h.at > p_now - p_window
   order by h.at desc
  offset p_limit - 1
   limit 1;
$$;

-- Cœur de la garde, avec une horloge explicite (testable) ; jamais exposé.
create or replace function private.bank_ingest_guard_at(p_token_hash text, p_ip_hash text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid;
  minute_hits int;
  hour_hits int;
  ip_fails int;
begin
  if p_token_hash is not null and p_token_hash !~ '^[0-9a-f]{64}$' then p_token_hash := null; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then p_ip_hash := repeat('0', 64); end if;

  -- Ménage : rien n'est gardé plus d'une heure.
  delete from private.bank_ingest_hits where at < p_now - interval '1 hour';

  if p_token_hash is not null then
    select user_id into uid from public.bank_sync_settings where webhook_token_hash = p_token_hash;
  end if;
  -- Requêtes simultanées d'une même clé : comptées l'une après l'autre.
  perform pg_advisory_xact_lock(hashtextextended('bank_ingest:' || coalesce(uid::text, p_ip_hash), 0));

  if uid is null then
    -- Mauvais jeton : 10 essais par 15 minutes depuis une même IP.
    select count(*) into ip_fails from private.bank_ingest_hits
     where bucket = 'ip_fail' and key = p_ip_hash and at > p_now - interval '15 minutes';
    if ip_fails >= 10 then
      return jsonb_build_object('allowed', false, 'reason', 'ip',
        'retry_after', private.bank_ingest_retry_after('ip_fail', p_ip_hash, interval '15 minutes', 10, p_now));
    end if;
    insert into private.bank_ingest_hits (bucket, key, at) values ('ip_fail', p_ip_hash, p_now);
    return jsonb_build_object('allowed', true, 'token_valid', false);
  end if;

  select count(*) filter (where at > p_now - interval '1 minute'), count(*)
    into minute_hits, hour_hits
    from private.bank_ingest_hits
   where bucket = 'user' and key = uid::text and at > p_now - interval '1 hour';
  if minute_hits >= 30 then
    return jsonb_build_object('allowed', false, 'reason', 'minute',
      'retry_after', private.bank_ingest_retry_after('user', uid::text, interval '1 minute', 30, p_now));
  end if;
  if hour_hits >= 200 then
    return jsonb_build_object('allowed', false, 'reason', 'hour',
      'retry_after', private.bank_ingest_retry_after('user', uid::text, interval '1 hour', 200, p_now));
  end if;
  insert into private.bank_ingest_hits (bucket, key, at) values ('user', uid::text, p_now);
  return jsonb_build_object('allowed', true, 'token_valid', true);
end;
$$;
revoke all on function private.bank_ingest_guard_at(text, text, timestamptz) from public;
revoke all on function private.bank_ingest_retry_after(text, text, interval, int, timestamptz) from public;

-- Appelée par la route (client « anon ») avec les empreintes SHA-256 du jeton
-- et de l'IP, AVANT toute lecture du message.
create or replace function public.bank_ingest_guard(p_token_hash text, p_ip_hash text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.bank_ingest_guard_at(p_token_hash, p_ip_hash, now());
$$;
revoke all on function public.bank_ingest_guard(text, text) from public;
grant execute on function public.bank_ingest_guard(text, text) to anon, authenticated;

-- ############################################################################
-- 20261208000000_savings_budgets.sql
-- ############################################################################
-- =============================================================================
-- Lot H : épargne par objectifs, plafonds de dépenses, pilotage du mois.
-- - goals (existante, lot E) étendue : auto_save_pct (0–50 %), compte support,
--   statut dérivé (active / completed / archived).
-- - transactions.savings_goal_id : une opération alimente (revenu) ou puise
--   (dépense) dans un objectif ; saved_amount est tenu à jour par la base.
--   Combinable avec une cagnotte de daret (daret_pot_round_id), jamais avec
--   une dette ni une cotisation.
-- - category_budgets : plafond mensuel permanent par catégorie de dépense.
-- - monthly_flows / category_spending_summary : ni transferts internes, ni
--   comptes archivés (lot C), ni remboursements de dettes / prêts (lot I).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Objectifs : épargne automatique suggérée, compte support, statut
-- ---------------------------------------------------------------------------
alter table public.goals
  add column auto_save_pct int check (auto_save_pct between 0 and 50),
  add column account_id uuid,
  add constraint goals_id_user_unique unique (id, user_id),
  add constraint goals_account_fk foreign key (account_id, user_id)
    references public.accounts (id, user_id) on delete set null (account_id),
  add column status text generated always as (
    case when closed_at is not null then 'archived'
         when saved_amount >= target_amount then 'completed'
         else 'active' end) stored;

grant insert (auto_save_pct, account_id) on public.goals to authenticated;
grant update (auto_save_pct, account_id) on public.goals to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Lien opération → objectif
-- ---------------------------------------------------------------------------
alter table public.transactions
  add column savings_goal_id uuid,
  add constraint transactions_savings_goal_fk foreign key (savings_goal_id, user_id)
    references public.goals (id, user_id) on delete set null (savings_goal_id),
  -- Une cagnotte de daret peut alimenter un objectif ; une dette ou une
  -- cotisation, non.
  add constraint transactions_savings_link
    check (savings_goal_id is null or (debt_id is null and daret_contribution_round_id is null));
create index on public.transactions (savings_goal_id) where savings_goal_id is not null;

-- Garde-fous AVANT écriture : objectif à soi (clé composite) et non archivé.
create or replace function public.check_savings_link()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  touched boolean;
begin
  if new.savings_goal_id is null then return new; end if;
  touched := tg_op = 'INSERT'
    or new.savings_goal_id is distinct from old.savings_goal_id
    or new.amount is distinct from old.amount
    or new.kind is distinct from old.kind;
  if touched and exists (select 1 from public.goals g
                          where g.id = new.savings_goal_id and g.user_id = new.user_id and g.closed_at is not null) then
    raise exception 'goal_closed' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_savings_link
  before insert or update on public.transactions
  for each row execute function public.check_savings_link();

-- Resynchronisation APRÈS écriture : revenu = versement, dépense = retrait.
-- Symétrique et exacte : un retrait plus grand que le mis de côté est REFUSÉ
-- (contrainte saved_amount >= 0), au lieu d'être tronqué — sinon le supprimer
-- ensuite « rendrait » de l'argent qui n'a jamais été là. Le mis de côté ne
-- dépasse pas non plus le visé (contrainte goals_saved_le_target du lot E).
create or replace function public.sync_savings_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Même objectif : un seul ajustement (écart), sans étape intermédiaire.
  if tg_op = 'UPDATE' and old.savings_goal_id = new.savings_goal_id then
    update public.goals
       set saved_amount = saved_amount
             - case when old.kind = 'income' then old.amount else -old.amount end
             + case when new.kind = 'income' then new.amount else -new.amount end
     where id = new.savings_goal_id and user_id = new.user_id;
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.savings_goal_id is not null then
    update public.goals
       set saved_amount = saved_amount - case when old.kind = 'income' then old.amount else -old.amount end
     where id = old.savings_goal_id and user_id = old.user_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.savings_goal_id is not null then
    update public.goals
       set saved_amount = saved_amount + case when new.kind = 'income' then new.amount else -new.amount end
     where id = new.savings_goal_id and user_id = new.user_id;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger sync_savings_link
  after insert or update of amount, kind, savings_goal_id or delete on public.transactions
  for each row execute function public.sync_savings_link();

-- ---------------------------------------------------------------------------
-- 3. Plafonds mensuels par catégorie de dépense
-- ---------------------------------------------------------------------------
create table public.category_budgets (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id   uuid not null,
  monthly_limit numeric(14, 2) not null check (monthly_limit > 0 and monthly_limit <= 1e11),
  created_at    timestamptz not null default now(),
  unique (user_id, category_id),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete cascade
);

alter table public.category_budgets enable row level security;
revoke all on public.category_budgets from anon, authenticated, public;
grant select, delete on public.category_budgets to authenticated;
grant insert (user_id, category_id, monthly_limit) on public.category_budgets to authenticated;
grant update (monthly_limit) on public.category_budgets to authenticated;
create policy owner_select on public.category_budgets for select to authenticated using (user_id = (select auth.uid()));
create policy owner_insert on public.category_budgets for insert to authenticated with check (user_id = (select auth.uid()));
create policy owner_update on public.category_budgets for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy owner_delete on public.category_budgets for delete to authenticated using (user_id = (select auth.uid()));
create policy mfa_required on public.category_budgets as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
create trigger prevent_user_id_change before update of user_id on public.category_budgets
  for each row execute function public.prevent_user_id_change();

-- Un plafond ne vaut que pour une catégorie de dépense.
create or replace function public.check_category_budget()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.categories c
                  where c.id = new.category_id and c.user_id = new.user_id and c.kind = 'expense') then
    raise exception 'budget_category_kind' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_category_budget
  before insert on public.category_budgets
  for each row execute function public.check_category_budget();

-- ---------------------------------------------------------------------------
-- 4. Totaux de consommation courante (vues soumises à la RLS)
--    Exclus : transferts internes, comptes archivés, remboursements de dettes
--    et de prêts (déplacements d'argent, pas de la consommation).
-- ---------------------------------------------------------------------------
create or replace view public.monthly_flows with (security_invoker = true) as
select t.user_id,
       date_trunc('month', t.occurred_on)::date as month,
       a.currency,
       coalesce(sum(t.amount) filter (where t.kind = 'income'), 0)::numeric(14, 2) as income,
       coalesce(sum(t.amount) filter (where t.kind = 'expense'), 0)::numeric(14, 2) as expense
  from public.transactions t
  join public.accounts a on a.id = t.account_id and a.user_id = t.user_id
 where t.transfer_id is null
   and t.debt_id is null           -- remboursements de dettes / prêts (lot I)
   and not a.archived              -- comptes archivés : hors totaux (lot C)
 group by t.user_id, date_trunc('month', t.occurred_on), a.currency;

create view public.category_spending_summary with (security_invoker = true) as
select t.user_id,
       date_trunc('month', t.occurred_on)::date as month,
       t.category_id,
       a.currency,
       sum(t.amount)::numeric(14, 2) as spent,
       count(*)::int as operations
  from public.transactions t
  join public.accounts a on a.id = t.account_id and a.user_id = t.user_id
 where t.kind = 'expense'
   and t.transfer_id is null
   and t.debt_id is null
   and not a.archived
 group by t.user_id, date_trunc('month', t.occurred_on), t.category_id, a.currency;
revoke all on public.category_spending_summary from anon, public;
grant select on public.category_spending_summary to authenticated;

-- ############################################################################
-- 20261209000000_debts_loans.sql
-- ############################################################################
-- =============================================================================
-- Lot I : prêts empruntés et accordés.
-- debts (lot E) est étendue plutôt que dupliquée : « je dois » = emprunté,
-- « on me doit » = prêté. Les remboursements reliés (debt_id) et leur
-- resynchronisation existent déjà (sync_debt_repayment) ; on ajoute :
-- - mensualité et jour d'échéance (charges récurrentes connues) ;
-- - compte habituel du prêt ;
-- - reste dû et statut DÉRIVÉS par la base : un remboursement supprimé ou
--   réduit dans l'historique (lot B) fait repasser « soldé » à « en cours ».
-- Les remboursements sont déjà exclus des totaux du mois (vue monthly_flows,
-- lot H) : ce sont des déplacements d'argent, pas de la consommation.
-- =============================================================================

alter table public.debts
  add column monthly_installment numeric(14, 2) check (monthly_installment >= 0),
  add column due_day int check (due_day between 1 and 31),
  add column account_id uuid,
  add constraint debts_account_fk foreign key (account_id, user_id)
    references public.accounts (id, user_id) on delete set null (account_id),
  add column remaining_amount numeric(14, 2) generated always as (greatest(0, amount - paid)) stored,
  add column status text generated always as (
    case when closed_at is not null then 'archived'
         when paid >= amount then 'paid_off'
         else 'active' end) stored;

grant insert (monthly_installment, due_day, account_id) on public.debts to authenticated;
grant update (monthly_installment, due_day, account_id) on public.debts to authenticated;

-- ############################################################################
-- 20261210000000_offaccount_repayments.sql
-- ############################################################################
-- =============================================================================
-- Lot I (suite) : remboursements de prêts « hors compte » traçables et annulables.
-- Jusqu'ici, un remboursement sans compte augmentait seulement debts.paid :
-- impossible de le retrouver ni de l'annuler. Désormais :
-- - chaque versement hors compte est une ligne de debt_offaccount_repayments
--   (propriétaire, montant > 0, date, note, création) ;
-- - debts.paid n'est plus écrit que par la base (remboursements reliés à une
--   opération ET versements hors compte) : jamais directement ;
-- - créer / modifier / supprimer un versement hors compte resynchronise le
--   remboursé, donc le reste dû et le statut (paid_off ↔ active) ;
-- - rien ne touche aux comptes ni à monthly_flows (aucune opération).
-- =============================================================================

create table public.debt_offaccount_repayments (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  debt_id     uuid not null,
  amount      numeric(14, 2) not null check (amount > 0),
  occurred_on date not null default current_date,
  note        text not null default '' check (char_length(note) <= 200),
  created_at  timestamptz not null default now(),
  foreign key (debt_id, user_id) references public.debts (id, user_id) on delete cascade
);
create index on public.debt_offaccount_repayments (debt_id);
create index on public.debt_offaccount_repayments (user_id);

-- Reprise de l'existant : la part du remboursé non justifiée par une opération
-- reliée devient un versement hors compte (avant la création des
-- déclencheurs : rien n'est compté deux fois).
insert into public.debt_offaccount_repayments (user_id, debt_id, amount, occurred_on, note)
select d.user_id, d.id, d.paid - coalesce(l.total, 0), coalesce(d.updated_at, d.created_at)::date, ''
  from public.debts d
  left join (select debt_id, user_id, sum(amount) as total
               from public.transactions where debt_id is not null group by debt_id, user_id) l
         on l.debt_id = d.id and l.user_id = d.user_id
 where d.paid - coalesce(l.total, 0) > 0;

alter table public.debt_offaccount_repayments enable row level security;
revoke all on public.debt_offaccount_repayments from anon, authenticated, public;
grant select, delete on public.debt_offaccount_repayments to authenticated;
grant insert (user_id, debt_id, amount, occurred_on, note) on public.debt_offaccount_repayments to authenticated;
grant update (amount, occurred_on, note) on public.debt_offaccount_repayments to authenticated;
create policy owner_select on public.debt_offaccount_repayments for select to authenticated using (user_id = (select auth.uid()));
create policy owner_insert on public.debt_offaccount_repayments for insert to authenticated with check (user_id = (select auth.uid()));
create policy owner_update on public.debt_offaccount_repayments for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy owner_delete on public.debt_offaccount_repayments for delete to authenticated using (user_id = (select auth.uid()));
create policy mfa_required on public.debt_offaccount_repayments as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
create trigger prevent_user_id_change before update of user_id on public.debt_offaccount_repayments
  for each row execute function public.prevent_user_id_change();

-- ---------------------------------------------------------------------------
-- Garde-fous AVANT écriture d'un versement hors compte
-- ---------------------------------------------------------------------------
create or replace function public.check_offaccount_repayment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  d public.debts%rowtype;
  delta numeric(14, 2);
begin
  -- Montant initial d'une dette créée déjà en partie remboursée : déjà compté.
  if coalesce(current_setting('kounachi.debt_initial', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' and new.debt_id is distinct from old.debt_id then
    raise exception 'debt_link_locked' using errcode = '23514';
  end if;
  select * into d from public.debts where id = new.debt_id and user_id = new.user_id for update;
  if not found then
    raise exception 'debt_not_found' using errcode = '23503';
  end if;
  delta := new.amount - case when tg_op = 'UPDATE' then old.amount else 0 end;
  if delta > 0 and d.closed_at is not null then
    raise exception 'debt_closed' using errcode = '23514';
  end if;
  if d.paid + delta > d.amount then
    raise exception 'debt_overpaid' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_offaccount_repayment
  before insert or update on public.debt_offaccount_repayments
  for each row execute function public.check_offaccount_repayment();

-- Resynchronisation APRÈS écriture : seul debts.paid bouge (donc le reste dû
-- et le statut, colonnes calculées) — aucun compte, aucune opération.
create or replace function public.sync_offaccount_repayment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('kounachi.debt_initial', true), '') = 'on' then return new; end if;
  perform set_config('kounachi.debt_sync', 'on', true);
  if tg_op = 'INSERT' then
    update public.debts set paid = paid + new.amount where id = new.debt_id and user_id = new.user_id;
  elsif tg_op = 'UPDATE' then
    update public.debts set paid = paid - old.amount + new.amount where id = new.debt_id and user_id = new.user_id;
  else
    update public.debts set paid = greatest(paid - old.amount, 0) where id = old.debt_id and user_id = old.user_id;
  end if;
  perform set_config('kounachi.debt_sync', 'off', true);
  return coalesce(new, old);
end;
$$;
create trigger sync_offaccount_repayment
  after insert or update of amount or delete on public.debt_offaccount_repayments
  for each row execute function public.sync_offaccount_repayment();

-- ---------------------------------------------------------------------------
-- Remboursements reliés (lot E) : même mécanisme, marqué comme écriture de la base.
-- ---------------------------------------------------------------------------
create or replace function public.sync_debt_repayment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  d public.debts%rowtype;
  delta numeric(14, 2);
begin
  -- Le lien d'une opération à sa dette ne change pas après coup.
  if tg_op = 'UPDATE' and new.debt_id is distinct from old.debt_id then
    raise exception 'debt_link_locked' using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    if old.debt_id is null then return old; end if;
    perform set_config('kounachi.debt_sync', 'on', true);
    update public.debts
       set paid = greatest(paid - old.amount, 0)
     where id = old.debt_id and user_id = old.user_id;
    perform set_config('kounachi.debt_sync', 'off', true);
    return old;
  end if;

  if new.debt_id is null then return new; end if;

  select * into d from public.debts where id = new.debt_id and user_id = new.user_id for update;
  if not found then
    raise exception 'debt_not_found' using errcode = '23503';
  end if;

  -- « Je dois » se rembourse par une dépense, « on me doit » par un revenu.
  if (d.direction = 'i_owe' and new.kind <> 'expense') or (d.direction = 'owed_to_me' and new.kind <> 'income') then
    raise exception 'debt_kind_mismatch' using errcode = '23514';
  end if;

  delta := new.amount - case when tg_op = 'UPDATE' then old.amount else 0 end;
  if delta > 0 and d.closed_at is not null then
    raise exception 'debt_closed' using errcode = '23514';
  end if;
  if d.paid + delta > d.amount then
    raise exception 'debt_overpaid' using errcode = '23514';
  end if;

  if delta <> 0 then
    perform set_config('kounachi.debt_sync', 'on', true);
    update public.debts set paid = paid + delta where id = d.id and user_id = d.user_id;
    perform set_config('kounachi.debt_sync', 'off', true);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- debts.paid : jamais écrit directement (seulement par les deux mécanismes
-- ci-dessus). Les règles du lot E (dette clôturée…) passent avant.
-- ---------------------------------------------------------------------------
create or replace function public.guard_debt_paid()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.paid is distinct from old.paid and coalesce(current_setting('kounachi.debt_sync', true), '') <> 'on' then
    raise exception 'debt_paid_managed' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_debt_paid
  before update of paid on public.debts
  for each row execute function public.guard_debt_paid();

-- Une dette créée « déjà en partie remboursée » : ce montant initial devient
-- un versement hors compte (traçable et annulable), sans être compté deux fois.
create or replace function public.debt_initial_paid()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.paid > 0 then
    perform set_config('kounachi.debt_initial', 'on', true);
    insert into public.debt_offaccount_repayments (user_id, debt_id, amount, occurred_on, note)
    values (new.user_id, new.id, new.paid, current_date, '');
    perform set_config('kounachi.debt_initial', 'off', true);
  end if;
  return null;
end;
$$;
create trigger debt_initial_paid
  after insert on public.debts
  for each row execute function public.debt_initial_paid();

-- ----------------------------------------------------------------------------
-- Suivi des migrations (même table que la CLI Supabase).
-- ----------------------------------------------------------------------------
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text
);
insert into supabase_migrations.schema_migrations (version, name) values
  ('20261128000000', 'multi_user_foundation'),
  ('20261129000000', 'level1_hardening'),
  ('20261130000000', 'morocco'),
  ('20261201000000', 'carnet'),
  ('20261202000000', 'editing_rules'),
  ('20261203000000', 'category_names'),
  ('20261204000000', 'goals_debts_editing'),
  ('20261205000000', 'daret_links'),
  ('20261206000000', 'bank_sms'),
  ('20261207000000', 'bank_ingest_rate_limit'),
  ('20261208000000', 'savings_budgets'),
  ('20261209000000', 'debts_loans'),
  ('20261210000000', 'offaccount_repayments')
on conflict (version) do nothing;

commit;

select 'Kounachi : 13 migrations appliquées.' as resultat;
