-- Lot E : modification / clôture des objectifs et des dettes, remboursements reliés.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, currency) values ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'MAD');
insert into public.goals (name, kind, target_amount, saved_amount) values ('Aïd', 'aid_adha', 4000, 1000);
insert into public.debts (person, direction, amount) values ('Hanout', 'i_owe', 100);

-- ---------------------------------------------------------------------------
-- Objectifs
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.goals (name, target_amount, saved_amount) values ('Trop', 100, 150) $$,
  '23514', null, 'le mis de côté ne peut pas dépasser le montant visé'
);
select throws_ok(
  $$ update public.goals set target_amount = 500 where name = 'Aïd' $$,
  '23514', null, 'le montant visé ne peut pas descendre sous le mis de côté'
);
update public.goals set closed_at = now() where name = 'Aïd';
select throws_ok(
  $$ update public.goals set saved_amount = 1200 where name = 'Aïd' $$,
  '23514', 'goal_closed', 'on ne met plus de côté sur un objectif clôturé'
);
update public.goals set closed_at = null where name = 'Aïd';
select lives_ok(
  $$ update public.goals set saved_amount = 1200 where name = 'Aïd' $$,
  'après réouverture, on peut de nouveau mettre de côté'
);
select throws_ok(
  $$ update public.goals set kind = 'ramadan' where name = 'Aïd' $$,
  '42501', null, 'le type d''objectif n''est pas modifiable'
);
select throws_ok(
  $$ update public.goals set created_at = now() where name = 'Aïd' $$,
  '42501', null, 'la date de création d''un objectif n''est pas modifiable'
);

-- ---------------------------------------------------------------------------
-- Dettes : remboursements reliés, montant remboursé tenu par la base
-- ---------------------------------------------------------------------------
insert into public.transactions (id, account_id, kind, amount, debt_id)
values ('a0000000-0000-0000-0000-0000000000f1', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 30,
        (select id from public.debts where person = 'Hanout'));
select is((select paid from public.debts where person = 'Hanout'), 30.00::numeric, 'un remboursement relié augmente le remboursé');

update public.transactions set amount = 50 where id = 'a0000000-0000-0000-0000-0000000000f1';
select is((select paid from public.debts where person = 'Hanout'), 50.00::numeric, 'augmenter le remboursement relié ajuste le remboursé');

update public.transactions set amount = 20 where id = 'a0000000-0000-0000-0000-0000000000f1';
select is((select paid from public.debts where person = 'Hanout'), 20.00::numeric, 'diminuer le remboursement relié ajuste le remboursé');

select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, debt_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 81, (select id from public.debts where person = 'Hanout')) $$,
  '23514', 'debt_overpaid', 'un remboursement ne peut pas dépasser le reste dû'
);
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, debt_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'income', 10, (select id from public.debts where person = 'Hanout')) $$,
  '23514', 'debt_kind_mismatch', '« je dois » se rembourse par une dépense, pas par un revenu'
);
select throws_ok(
  $$ update public.transactions set debt_id = null where id = 'a0000000-0000-0000-0000-0000000000f1' $$,
  '23514', 'debt_link_locked', 'le lien d''un remboursement à sa dette ne change pas'
);
select throws_ok(
  $$ delete from public.debts where person = 'Hanout' $$,
  '23503', null, 'une dette avec un remboursement relié ne peut pas être supprimée'
);
select throws_ok(
  $$ update public.debts set amount = 10 where person = 'Hanout' $$,
  '23514', null, 'le montant d''une dette ne peut pas descendre sous le remboursé'
);

delete from public.transactions where id = 'a0000000-0000-0000-0000-0000000000f1';
select is((select paid from public.debts where person = 'Hanout'), 0.00::numeric, 'supprimer le remboursement relié diminue le remboursé');
select lives_ok($$ delete from public.debts where person = 'Hanout' $$, 'sans remboursement relié, la dette peut être supprimée');

-- Dette clôturée : plus aucun remboursement (relié ou sans compte).
insert into public.debts (person, direction, amount) values ('Cousin', 'owed_to_me', 200);
update public.debts set closed_at = now() where person = 'Cousin';
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, debt_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'income', 50, (select id from public.debts where person = 'Cousin')) $$,
  '23514', 'debt_closed', 'pas de remboursement relié sur une dette clôturée'
);
select throws_ok(
  $$ update public.debts set paid = 50 where person = 'Cousin' $$,
  '23514', 'debt_closed', 'pas de remboursement sans compte sur une dette clôturée'
);
select throws_ok(
  $$ update public.debts set created_at = now() where person = 'Cousin' $$,
  '42501', null, 'la date de création d''une dette n''est pas modifiable'
);

-- ---------------------------------------------------------------------------
-- Isolation : B ne peut ni relier, ni clôturer, ni rouvrir les données de A
-- ---------------------------------------------------------------------------
-- B connaît l'identifiant réel de la dette de A (pire cas).
select set_config('test.debt_a', (select id::text from public.debts where person = 'Cousin'), true);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
insert into public.accounts (id, name) values ('b0000000-0000-0000-0000-0000000000b1', 'Compte B');
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, debt_id)
     values ('b0000000-0000-0000-0000-0000000000b1', 'income', 5, current_setting('test.debt_a')::uuid) $$,
  '23503', null, 'B ne peut pas relier une opération à la dette de A, même avec son identifiant'
);
update public.debts set closed_at = null where person = 'Cousin';
update public.goals set closed_at = now() where name = 'Aïd';

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is(
  (select (closed_at is not null)::text from public.debts where person = 'Cousin'),
  'true',
  'B ne peut pas rouvrir la dette de A'
);
select is(
  (select (closed_at is null)::text from public.goals where name = 'Aïd'),
  'true',
  'B ne peut pas clôturer l''objectif de A'
);

select * from finish();
rollback;
