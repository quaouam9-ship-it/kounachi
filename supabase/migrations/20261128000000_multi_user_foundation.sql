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
