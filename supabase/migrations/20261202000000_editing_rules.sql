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
