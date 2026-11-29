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
