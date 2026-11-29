-- Lot D : gestion des catégories (créer, renommer, masquer, noms en double).
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

-- L'identifiant est toujours attribué par la base (pas de droit sur la colonne id).
insert into public.categories (name, kind) values ('Cadeaux', 'expense');
insert into public.accounts (id, name) values ('a0000000-0000-0000-0000-0000000000a1', 'Banque');

select throws_ok(
  $$ insert into public.categories (id, name, kind) values (gen_random_uuid(), 'Autre', 'expense') $$,
  '42501', null, 'impossible de choisir soi-même l''identifiant d''une catégorie'
);
select throws_ok(
  $$ insert into public.categories (name, kind) values ('cadeaux', 'expense') $$,
  '23505', null, 'doublon refusé même avec d''autres majuscules'
);
select throws_ok(
  $$ insert into public.categories (name, kind) values ('  CADEAUX ', 'expense') $$,
  '23505', null, 'doublon refusé même avec des espaces en trop'
);
select lives_ok(
  $$ insert into public.categories (name, kind) values ('Cadeaux', 'income') $$,
  'le même nom est permis pour une dépense et pour un revenu'
);
select throws_ok(
  $$ insert into public.categories (name, kind) values ('   ', 'expense') $$,
  '23514', null, 'un nom vide (espaces seulement) est refusé'
);
select throws_ok(
  $$ update public.categories set name = 'courses & HANOUT' where name = 'Cadeaux' and kind = 'expense' $$,
  '23505', null, 'renommer vers le nom d''une autre catégorie (casse différente) est refusé'
);

-- Une catégorie créée s'utilise sur une opération du même type, pas de l'autre.
select lives_ok(
  $$ insert into public.transactions (account_id, kind, amount, category_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 150, (select id from public.categories where name = 'Cadeaux' and kind = 'expense')) $$,
  'ma catégorie de dépense s''utilise sur une dépense'
);
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, category_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'income', 150, (select id from public.categories where name = 'Cadeaux' and kind = 'expense')) $$,
  '23514', 'category_kind_mismatch', 'mais pas sur un revenu'
);

-- Rétablir le nom d'origine d'une catégorie par défaut : autorisé, la clé reste.
update public.categories set name = 'Mes courses' where key = 'groceries';
update public.categories set name = 'Courses & hanout' where key = 'groceries';
select is(
  (select name || '/' || key from public.categories where key = 'groceries'),
  'Courses & hanout/groceries',
  'renommer puis rétablir le nom d''origine garde la clé'
);

-- B ne peut pas créer de catégorie au nom de A.
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
select throws_ok(
  $$ insert into public.categories (user_id, name, kind) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Piège', 'expense') $$,
  '42501', null, 'impossible de créer une catégorie au nom d''une autre personne'
);

select * from finish();
rollback;
