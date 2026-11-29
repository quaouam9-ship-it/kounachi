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
