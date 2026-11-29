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
