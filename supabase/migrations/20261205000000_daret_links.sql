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
