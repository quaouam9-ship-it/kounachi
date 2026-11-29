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
