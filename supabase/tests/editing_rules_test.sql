-- Lot A : règles de la base pour l'édition, l'archivage et les catégories.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

-- ---------------------------------------------------------------------------
-- Catégories
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.categories where key is not null),
  21,
  'un nouvel utilisateur reçoit 21 catégories par défaut, toutes avec une clé'
);

insert into public.accounts (id, name, currency) values
  ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a2', 'Ancien compte', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a3', 'Compte vide', 'MAD');
insert into public.transactions (id, account_id, kind, amount, category_id) values
  ('a0000000-0000-0000-0000-0000000000f1', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 70.60,
   (select id from public.categories where key = 'groceries')),
  ('a0000000-0000-0000-0000-0000000000f2', 'a0000000-0000-0000-0000-0000000000a2', 'expense', 10,
   null);

select lives_ok(
  $$ update public.categories set name = 'Mes courses' where key = 'groceries' $$,
  'on peut renommer sa catégorie'
);
select lives_ok(
  $$ update public.categories set hidden = true where key = 'groceries' $$,
  'on peut masquer sa catégorie'
);
select is(
  (select c.key from public.transactions t join public.categories c on c.id = t.category_id
    where t.id = 'a0000000-0000-0000-0000-0000000000f1'),
  'groceries',
  'renommer et masquer ne touchent pas l''historique : la transaction garde sa catégorie'
);
select throws_ok(
  $$ update public.categories set key = 'salary' where key = 'groceries' $$,
  '42501', null, 'la clé d''une catégorie ne peut pas être modifiée'
);
select throws_ok(
  $$ update public.categories set kind = 'income' where key = 'groceries' $$,
  '42501', null, 'le type d''une catégorie ne peut pas être modifié'
);
select throws_ok(
  $$ insert into public.categories (name, kind, key) values ('Pirate', 'expense', 'zakat') $$,
  '42501', null, 'impossible de créer une catégorie avec une clé'
);
select lives_ok(
  $$ insert into public.categories (name, kind) values ('Cadeaux', 'expense') $$,
  'on peut créer sa propre catégorie'
);
select throws_ok(
  $$ insert into public.categories (name, kind) values ('Cadeaux', 'expense') $$,
  '23505', null, 'deux catégories du même type ne peuvent pas avoir le même nom'
);

-- ---------------------------------------------------------------------------
-- Transactions : type de catégorie et comptes archivés
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, category_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'income', 5, (select id from public.categories where key = 'groceries')) $$,
  '23514', 'category_kind_mismatch', 'un revenu ne peut pas avoir une catégorie de dépense'
);
select throws_ok(
  $$ update public.transactions set kind = 'income' where id = 'a0000000-0000-0000-0000-0000000000f1' $$,
  '23514', 'category_kind_mismatch', 'changer le type d''une transaction doit rester cohérent avec sa catégorie'
);

update public.accounts set archived = true where id = 'a0000000-0000-0000-0000-0000000000a2';
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount)
     values ('a0000000-0000-0000-0000-0000000000a2', 'expense', 5) $$,
  '23514', 'account_archived', 'pas de nouvelle opération dans un compte archivé'
);
select throws_ok(
  $$ update public.transactions set account_id = 'a0000000-0000-0000-0000-0000000000a2'
      where id = 'a0000000-0000-0000-0000-0000000000f1' $$,
  '23514', 'account_archived', 'impossible de déplacer une opération vers un compte archivé'
);
select lives_ok(
  $$ update public.transactions set amount = 12, description = 'corrigé'
      where id = 'a0000000-0000-0000-0000-0000000000f2' $$,
  'on peut corriger une ancienne opération d''un compte archivé'
);

-- ---------------------------------------------------------------------------
-- Comptes : devise figée dès qu'il y a des transactions
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update public.accounts set currency = 'EUR' where id = 'a0000000-0000-0000-0000-0000000000a1' $$,
  '23514', 'account_currency_locked', 'la devise d''un compte avec des transactions est figée'
);
select lives_ok(
  $$ update public.accounts set currency = 'EUR' where id = 'a0000000-0000-0000-0000-0000000000a3' $$,
  'la devise d''un compte vide peut changer'
);

-- ---------------------------------------------------------------------------
-- Dettes : sens figé après un remboursement
-- ---------------------------------------------------------------------------
insert into public.debts (id, person, direction, amount, paid) values
  ('a0000000-0000-0000-0000-0000000000d1', 'Hanout', 'i_owe', 100, 20),
  ('a0000000-0000-0000-0000-0000000000d2', 'Cousin', 'i_owe', 100, 0);
select throws_ok(
  $$ update public.debts set direction = 'owed_to_me' where id = 'a0000000-0000-0000-0000-0000000000d1' $$,
  '23514', 'debt_direction_locked', 'le sens d''une dette déjà en partie remboursée est figé'
);
select lives_ok(
  $$ update public.debts set direction = 'owed_to_me' where id = 'a0000000-0000-0000-0000-0000000000d2' $$,
  'le sens d''une dette sans remboursement peut être corrigé'
);

-- ---------------------------------------------------------------------------
-- Isolation : B ne peut ni renommer, ni masquer, ni archiver les données de A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
update public.categories set name = 'piraté', hidden = false where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.accounts set archived = true, name = 'piraté' where id = 'a0000000-0000-0000-0000-0000000000a1';
update public.transactions set amount = 1 where id = 'a0000000-0000-0000-0000-0000000000f1';

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is(
  (select name || '/' || hidden::text from public.categories where key = 'groceries'),
  'Mes courses/true',
  'B ne peut ni renommer ni ré-afficher la catégorie de A'
);
select is(
  (select name || '/' || archived::text from public.accounts where id = 'a0000000-0000-0000-0000-0000000000a1'),
  'Banque/false',
  'B ne peut ni renommer ni archiver le compte de A'
);
select is(
  (select amount from public.transactions where id = 'a0000000-0000-0000-0000-0000000000f1'),
  70.60::numeric,
  'B ne peut pas modifier la transaction de A'
);

-- ---------------------------------------------------------------------------
-- Double authentification : sans code, aucune modification possible
-- ---------------------------------------------------------------------------
reset role;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values (gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'tel', 'totp', 'verified', now(), now(), 'x');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated","aal":"aal1"}', true);
update public.accounts set name = 'sans code' where id = 'a0000000-0000-0000-0000-0000000000a1';
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated","aal":"aal2"}', true);
select is(
  (select name from public.accounts where id = 'a0000000-0000-0000-0000-0000000000a1'),
  'Banque',
  'avec la double authentification activée, une session sans code ne modifie rien'
);

select * from finish();
rollback;
