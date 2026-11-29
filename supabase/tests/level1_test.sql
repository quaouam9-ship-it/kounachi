-- Tests du niveau 1 : plafond de l'assistant IA et double authentification.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

-- ---------------------------------------------------------------------------
-- Plafond quotidien de l'assistant
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated","aal":"aal1"}', true);

insert into public.ai_requests (user_id)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' from generate_series(1, 30);

select is((select count(*)::int from public.ai_requests), 30, '30 questions acceptées sur 24 h');

select throws_ok(
  $$ insert into public.ai_requests (user_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') $$,
  'P0001',
  'ai_daily_limit_reached',
  'la 31e question est refusée par la base'
);

select throws_ok(
  $$ insert into public.ai_requests (user_id, created_at)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '2 days') $$,
  'P0001',
  'ai_daily_limit_reached',
  'un horodatage antidaté ne contourne pas le plafond'
);

delete from public.ai_requests;
select is(
  (select count(*)::int from public.ai_requests),
  30,
  'impossible d''effacer son compteur pour réinitialiser le plafond'
);

-- Le plafond de A n'affecte pas B.
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated","aal":"aal1"}', true);
select lives_ok(
  $$ insert into public.ai_requests (user_id) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') $$,
  'le plafond est propre à chaque utilisateur'
);

-- ---------------------------------------------------------------------------
-- Double authentification : B active un facteur TOTP
-- ---------------------------------------------------------------------------
insert into public.accounts (name) values ('Compte B');

reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values (gen_random_uuid(), 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'tel', 'totp', 'verified', now(), now(), 'x');
set local role authenticated;

-- Session mot de passe seul (aal1) : plus aucun accès.
select is((select count(*)::int from public.accounts), 0, 'aal1 + facteur actif : aucune donnée lisible');
select throws_ok(
  $$ insert into public.accounts (name) values ('sans code') $$,
  '42501',
  null,
  'aal1 + facteur actif : aucune écriture possible'
);
select is((select count(*)::int from public.profiles), 0, 'aal1 + facteur actif : profil illisible');

-- Session avec code (aal2) : accès rétabli.
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated","aal":"aal2"}', true);
select is((select count(*)::int from public.accounts), 1, 'aal2 : les données sont accessibles');

-- A, sans facteur, n'est pas affecté par l'activation de B.
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::int from public.profiles), 1, 'sans facteur, une session aal1 suffit');

select * from finish();
rollback;
