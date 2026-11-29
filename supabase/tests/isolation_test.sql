-- Tests d'isolation au niveau base de données (pgTAP).
-- Lancer avec : npx supabase test db   (nécessite `npx supabase start`)
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

-- ---------------------------------------------------------------------------
-- 1. Garde-fou structurel : aucune table de public sans RLS.
--    Toute nouvelle table oubliée fera échouer ce test.
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'RLS est activée sur toutes les tables du schéma public'
);

select is(
  (select count(*)::int
     from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'),
  0,
  'le rôle anon n''a aucun privilège sur les tables privées'
);

-- ---------------------------------------------------------------------------
-- Deux utilisateurs : A (« moi ») et B (« maman »)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local', '{"display_name":"A"}'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local', '{"display_name":"B"}');

select is(
  (select count(*)::int from public.profiles
    where user_id in ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')),
  2,
  'un profil est créé automatiquement pour chaque utilisateur'
);


-- ---------------------------------------------------------------------------
-- A crée ses données
-- ---------------------------------------------------------------------------
-- Se faire passer pour A (même mécanisme que PostgREST avec un JWT).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name) values ('a0000000-0000-0000-0000-000000000001', 'Compte A');
insert into public.transactions (account_id, kind, amount, description)
values ('a0000000-0000-0000-0000-000000000001', 'expense', 42.50, 'Courses A');
insert into public.goals (name, target_amount) values ('Vacances A', 1000);
insert into public.ai_conversations (id, title) values ('a0000000-0000-0000-0000-0000000000c1', 'Privé A');
insert into public.ai_messages (conversation_id, role, content)
values ('a0000000-0000-0000-0000-0000000000c1', 'user', 'secret de A');

select is((select count(*)::int from public.accounts), 1, 'A voit son compte');

-- ---------------------------------------------------------------------------
-- B ne voit rien de A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);

select is((select count(*)::int from public.accounts), 0, 'B ne voit pas les comptes de A');
select is((select count(*)::int from public.transactions), 0, 'B ne voit pas les transactions de A');
select is((select count(*)::int from public.goals), 0, 'B ne voit pas les objectifs de A');
select is((select count(*)::int from public.ai_conversations), 0, 'B ne voit pas les conversations IA de A');
select is((select count(*)::int from public.ai_messages), 0, 'B ne voit pas les messages IA de A');
select is((select count(*)::int from public.profiles), 1, 'B ne voit que son propre profil');
select is((select count(*)::int from public.user_settings), 1, 'B ne voit que ses propres paramètres');
select is(
  (select count(*)::int from public.categories where user_id <> auth.uid()),
  0,
  'B ne voit pas les catégories de A'
);

-- B tente de modifier / supprimer les données de A. Les requêtes « réussissent »
-- mais n'affectent aucune ligne (la RLS les rend invisibles). On vérifie
-- ensuite, en tant que A, que rien n'a changé.
update public.accounts set name = 'piraté' where id = 'a0000000-0000-0000-0000-000000000001';
delete from public.transactions;
delete from public.ai_messages;
update public.profiles set display_name = 'piraté' where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is(
  (select name from public.accounts where id = 'a0000000-0000-0000-0000-000000000001'),
  'Compte A',
  'B ne peut pas modifier le compte de A'
);
select is(
  (select count(*)::int from public.transactions) + (select count(*)::int from public.ai_messages),
  2,
  'B ne peut pas supprimer les transactions ni les messages IA de A'
);
select is(
  (select display_name from public.profiles),
  'A',
  'B ne peut pas modifier le profil de A'
);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);

-- B ne peut pas écrire au nom de A.
select throws_ok(
  $$ insert into public.accounts (user_id, name)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'injecté') $$,
  '42501',
  null,
  'B ne peut pas créer de compte au nom de A'
);

-- B ne peut pas rattacher sa transaction au compte de A (FK composite).
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount)
     values ('a0000000-0000-0000-0000-000000000001', 'income', 1) $$,
  '23503',
  null,
  'B ne peut pas utiliser le compte de A dans sa transaction'
);

-- B ne peut pas injecter un message dans la conversation de A.
select throws_ok(
  $$ insert into public.ai_messages (conversation_id, role, content)
     values ('a0000000-0000-0000-0000-0000000000c1', 'user', 'injection') $$,
  '23503',
  null,
  'B ne peut pas écrire dans la conversation IA de A'
);

-- B ne peut pas « donner » une de ses lignes à A.
insert into public.accounts (id, name) values ('b0000000-0000-0000-0000-000000000001', 'Compte B');
select throws_ok(
  $$ update public.accounts set user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
     where id = 'b0000000-0000-0000-0000-000000000001' $$,
  '42501',
  null,
  'le user_id d''une ligne est immuable'
);

-- ---------------------------------------------------------------------------
-- Un visiteur non connecté n'a accès à rien
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(
  $$ select * from public.accounts $$,
  '42501',
  null,
  'anon ne peut pas lire les comptes'
);

-- ---------------------------------------------------------------------------
-- Suppression du compte B : les données de A sont intactes
-- ---------------------------------------------------------------------------
reset role;
delete from auth.users where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
  (select count(*)::int from public.accounts where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
  0,
  'la suppression de B efface toutes ses données'
);
select is(
  (select count(*)::int from public.transactions where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  + (select count(*)::int from public.ai_messages where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  2,
  'la suppression de B n''affecte pas les données de A'
);

select * from finish();
rollback;
