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
