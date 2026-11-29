-- Lot G (suite) : limitation de débit de la réception des SMS bancaires.
-- L'horloge est explicite (private.bank_ingest_guard_at) : on peut vérifier la
-- réouverture des fenêtres sans attendre.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into auth.users (id, email) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local');
insert into public.bank_sync_settings (user_id, enabled, webhook_token_hash)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true, repeat('a', 64));

select set_config('t.tok', repeat('a', 64), true);    -- empreinte du bon jeton
select set_config('t.bad', repeat('b', 64), true);    -- empreinte d'un mauvais jeton
select set_config('t.ip', repeat('c', 64), true);     -- empreinte d'une IP
create temp table notif_before as select count(*) as n from public.bank_notifications;

-- ---------------------------------------------------------------------------
-- 30 requêtes / minute par personne
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from generate_series(1, 30) i
    where (private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'),
             '2026-11-29 12:00:00+00'::timestamptz + make_interval(secs => i))->>'allowed')::boolean),
  30, 'les 30 premières requêtes de la minute passent');
select is(private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:00:40+00')->>'reason',
          'minute', 'la 31e de la minute est refusée');
select is((private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:00:40+00')->>'retry_after')::int,
          21, 'Retry-After = temps avant que la plus ancienne sorte de la fenêtre (12:01:01 − 12:00:40)');
select is((private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:01:02+00')->>'allowed')::boolean,
          true, 'après la fenêtre, de nouveau accepté');

-- ---------------------------------------------------------------------------
-- 200 requêtes / heure par personne
-- ---------------------------------------------------------------------------
insert into private.bank_ingest_hits (bucket, key, at)
select 'user', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2026-11-29 11:10:00+00'::timestamptz + make_interval(secs => i)
  from generate_series(1, 169) i;    -- 31 déjà comptées + 169 = 200 dans l'heure
select is(private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:02:30+00')->>'reason',
          'hour', 'au-delà de 200 dans l''heure, refusé même si la minute est libre');
select is((private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:02:30+00')->>'retry_after')::int,
          451, 'Retry-After horaire : jusqu''à 12:10:01, quand la plus ancienne (11:10:01) sort');
select is((private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:11:30+00')->>'allowed')::boolean,
          true, 'la fenêtre horaire se rouvre d''elle-même');
select is((select count(*)::int from private.bank_ingest_hits where at < '2026-11-29 11:11:30+00'), 0,
          'rien n''est gardé plus d''une heure');

-- ---------------------------------------------------------------------------
-- Mauvais jetons : 10 essais / 15 minutes par IP
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from generate_series(1, 10) i
    where private.bank_ingest_guard_at(current_setting('t.bad'), current_setting('t.ip'),
             '2026-11-29 12:20:00+00'::timestamptz + make_interval(secs => i))->>'token_valid' = 'false'),
  10, 'les 10 premiers mauvais essais reçoivent « jeton invalide » (401)');
select is(private.bank_ingest_guard_at(current_setting('t.bad'), current_setting('t.ip'), '2026-11-29 12:21:00+00')->>'reason',
          'ip', 'le 11e mauvais essai depuis cette IP est refusé (429)');
select is(private.bank_ingest_guard_at(null, current_setting('t.ip'), '2026-11-29 12:21:00+00')->>'reason',
          'ip', 'sans jeton du tout : même garde par IP');
select is((private.bank_ingest_guard_at(current_setting('t.bad'), current_setting('t.ip'), '2026-11-29 12:21:00+00')->>'retry_after')::int,
          841, 'Retry-After IP : jusqu''à 12:35:01');
select is((private.bank_ingest_guard_at(current_setting('t.tok'), current_setting('t.ip'), '2026-11-29 12:21:00+00')->>'allowed')::boolean,
          true, 'un bon jeton depuis la même IP (réseau mobile partagé) n''est pas bloqué');
select is(private.bank_ingest_guard_at(current_setting('t.bad'), repeat('d', 64), '2026-11-29 12:21:00+00')->>'token_valid',
          'false', 'une autre IP n''est pas touchée');
select is(private.bank_ingest_guard_at(current_setting('t.bad'), current_setting('t.ip'), '2026-11-29 12:36:00+00')->>'token_valid',
          'false', 'après 15 minutes, les essais reprennent');

-- ---------------------------------------------------------------------------
-- Confidentialité et droits
-- ---------------------------------------------------------------------------
select is((select count(*)::int from private.bank_ingest_hits
            where not (key ~ '^[0-9a-f]{64}$' or key ~ '^[0-9a-f-]{36}$')), 0,
          'seules des empreintes ou des identifiants sont gardés (ni jeton, ni IP, ni SMS)');
select is((select count(*) from public.bank_notifications), (select n from notif_before),
          'la garde ne touche jamais aux notifications');

set local role anon;
select lives_ok($$ select public.bank_ingest_guard(repeat('e', 64), repeat('f', 64)) $$,
                'la route (anon) peut appeler la garde');
select throws_ok($$ select * from private.bank_ingest_hits $$, '42501', null, 'anon ne lit pas les compteurs');
select throws_ok($$ select private.bank_ingest_guard_at(repeat('a', 64), repeat('c', 64), now() - interval '1 day') $$,
                 '42501', null, 'anon ne choisit pas l''horloge de la garde');

select * from finish();
rollback;
