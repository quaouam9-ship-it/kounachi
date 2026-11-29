-- Lot H : objectifs reliés aux opérations, cagnotte → objectif, plafonds, totaux.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, type, currency) values
  ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'checking', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a2', 'Épargne', 'savings', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a3', 'Ancien', 'checking', 'MAD');
insert into public.goals (name, kind, target_amount, saved_amount, auto_save_pct, account_id)
values ('Aïd', 'aid_adha', 4000, 0, 10, 'a0000000-0000-0000-0000-0000000000a2');
select set_config('test.g', (select id::text from public.goals where name = 'Aïd'), true);

-- ---------------------------------------------------------------------------
-- Objectifs étendus
-- ---------------------------------------------------------------------------
select throws_ok($$ insert into public.goals (name, target_amount, auto_save_pct) values ('Trop', 100, 60) $$,
                 '23514', null, 'épargne automatique : 50 % au plus');
select is((select status from public.goals where name = 'Aïd'), 'active', 'statut dérivé : en cours');

-- ---------------------------------------------------------------------------
-- Versements et retraits reliés
-- ---------------------------------------------------------------------------
insert into public.transactions (id, account_id, kind, amount, occurred_on, savings_goal_id)
values ('a0000000-0000-0000-0000-0000000000c1', 'a0000000-0000-0000-0000-0000000000a2', 'income', 1000, '2026-11-10',
        current_setting('test.g')::uuid);
select is((select saved_amount from public.goals where name = 'Aïd'), 1000.00::numeric, 'un revenu relié alimente l''objectif');
update public.transactions set amount = 1500 where id = 'a0000000-0000-0000-0000-0000000000c1';
select is((select saved_amount from public.goals where name = 'Aïd'), 1500.00::numeric, 'modifier le montant (lot B) resynchronise');
insert into public.transactions (id, account_id, kind, amount, occurred_on, savings_goal_id)
values ('a0000000-0000-0000-0000-0000000000c2', 'a0000000-0000-0000-0000-0000000000a2', 'expense', 400, '2026-11-12',
        current_setting('test.g')::uuid);
select is((select saved_amount from public.goals where name = 'Aïd'), 1100.00::numeric, 'une dépense reliée puise dans l''objectif');
delete from public.transactions where id = 'a0000000-0000-0000-0000-0000000000c2';
select is((select saved_amount from public.goals where name = 'Aïd'), 1500.00::numeric, 'supprimer le retrait rend l''argent à l''objectif');
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, occurred_on, savings_goal_id)
            values ('a0000000-0000-0000-0000-0000000000a2', 'expense', 9000, '2026-11-13', %L) $$, current_setting('test.g')),
  '23514', null, 'un retrait plus grand que le mis de côté est refusé (jamais sous 0)'
);

select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, savings_goal_id) values ('a0000000-0000-0000-0000-0000000000a2', 'income', 3000, %L) $$,
         current_setting('test.g')),
  '23514', null, 'jamais plus de mis de côté que de visé (contrainte du lot E)'
);
insert into public.debts (person, direction, amount) values ('Hanout', 'i_owe', 100);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, savings_goal_id, debt_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, %L, (select id from public.debts where person = 'Hanout')) $$,
         current_setting('test.g')),
  '23514', null, 'un remboursement de dette n''alimente pas un objectif (contrainte transactions_savings_link)'
);

-- Transfert lié vers le compte d'épargne : la jambe d'arrivée alimente l'objectif.
select set_config('test.t', public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1',
  'a0000000-0000-0000-0000-0000000000a2', 500, '2026-11-15', 'Épargne Aïd')::text, true);
update public.transactions set savings_goal_id = current_setting('test.g')::uuid
 where transfer_id = current_setting('test.t')::uuid and kind = 'income';
select is((select saved_amount from public.goals where name = 'Aïd'), 2000.00::numeric, 'un transfert vers le compte support alimente l''objectif');

-- Cagnotte de daret fléchée vers un objectif.
insert into public.darets (name, contribution, members, my_turn, start_month) values ('Voisines', 100, 2, 1, '2026-11-01');
insert into public.transactions (account_id, kind, amount, occurred_on, daret_pot_round_id, savings_goal_id)
values ('a0000000-0000-0000-0000-0000000000a1', 'income', 200, '2026-11-20',
        (select r.id from public.daret_rounds r join public.darets d on d.id = r.daret_id where d.name = 'Voisines' and r.round_no = 1),
        current_setting('test.g')::uuid);
select results_eq(
  $$ select (select saved_amount from public.goals where name = 'Aïd'),
            (select pot_status from public.daret_rounds r join public.darets d on d.id = r.daret_id where d.name = 'Voisines' and r.round_no = 1) $$,
  $$ values (2200.00::numeric, 'received') $$,
  'la cagnotte encaissée compte pour la daret ET alimente l''objectif'
);

update public.goals set target_amount = 2200 where name = 'Aïd';
select is((select status from public.goals where name = 'Aïd'), 'completed', 'statut dérivé : atteint');
update public.goals set closed_at = now() where name = 'Aïd';
select is((select status from public.goals where name = 'Aïd'), 'archived', 'statut dérivé : archivé');
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, savings_goal_id) values ('a0000000-0000-0000-0000-0000000000a2', 'expense', 10, %L) $$,
         current_setting('test.g')),
  '23514', 'goal_closed', 'rien ne se relie à un objectif archivé'
);
update public.goals set closed_at = null, target_amount = 4000 where name = 'Aïd';

-- ---------------------------------------------------------------------------
-- Plafonds de dépenses
-- ---------------------------------------------------------------------------
select set_config('test.cat', (select id::text from public.categories where kind = 'expense' order by name limit 1), true);
select set_config('test.inc', (select id::text from public.categories where kind = 'income' order by name limit 1), true);
select lives_ok(
  format($$ insert into public.category_budgets (category_id, monthly_limit) values (%L, 1000) $$, current_setting('test.cat')),
  'plafond mensuel sur une catégorie de dépense'
);
select throws_ok(
  format($$ insert into public.category_budgets (category_id, monthly_limit) values (%L, 500) $$, current_setting('test.inc')),
  '23514', 'budget_category_kind', 'pas de plafond sur une catégorie de revenu'
);
select throws_ok(
  format($$ insert into public.category_budgets (category_id, monthly_limit) values (%L, 800) $$, current_setting('test.cat')),
  '23505', null, 'un seul plafond par catégorie'
);
select throws_ok(
  format($$ update public.category_budgets set monthly_limit = 0 where category_id = %L $$, current_setting('test.cat')),
  '23514', null, 'plafond strictement positif'
);

-- ---------------------------------------------------------------------------
-- Totaux de consommation : ni transferts, ni comptes archivés, ni dettes
-- ---------------------------------------------------------------------------
insert into public.transactions (account_id, kind, amount, occurred_on, category_id) values
  ('a0000000-0000-0000-0000-0000000000a1', 'expense', 300, '2026-11-21', current_setting('test.cat')::uuid),
  ('a0000000-0000-0000-0000-0000000000a3', 'expense', 999, '2026-11-21', current_setting('test.cat')::uuid);
insert into public.transactions (account_id, kind, amount, occurred_on, category_id, debt_id)
values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 50, '2026-11-22', current_setting('test.cat')::uuid,
        (select id from public.debts where person = 'Hanout'));
update public.accounts set archived = true where id = 'a0000000-0000-0000-0000-0000000000a3';
select is(
  (select spent from public.category_spending_summary where month = '2026-11-01' and category_id = current_setting('test.cat')::uuid),
  300.00::numeric, 'dépenses par catégorie : sans compte archivé ni remboursement de dette');
select results_eq(
  $$ select income, expense from public.monthly_flows where month = '2026-11-01' and currency = 'MAD' $$,
  $$ values (1700.00::numeric, 300.00::numeric) $$,
  'totaux du mois : versements et cagnotte comptés, transfert, dette et compte archivé exclus'
);
select is((select debts.paid from public.debts where person = 'Hanout'), 50.00::numeric,
          'le remboursement reste compté sur la dette (lot E)');

-- Suppression d'un objectif : les opérations restent, le lien est retiré.
delete from public.goals where name = 'Aïd';
select is((select count(*)::int from public.transactions where savings_goal_id is not null), 0, 'lien retiré (ON DELETE SET NULL)');
select is((select count(*)::int from public.transactions where id = 'a0000000-0000-0000-0000-0000000000c1'), 1, 'l''opération est conservée');

-- ---------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------
insert into public.goals (name, target_amount) values ('Rentrée', 3000);
select set_config('test.g2', (select id::text from public.goals where name = 'Rentrée'), true);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
insert into public.accounts (id, name, currency) values ('b0000000-0000-0000-0000-0000000000b1', 'Banque B', 'MAD');
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, savings_goal_id) values ('b0000000-0000-0000-0000-0000000000b1', 'income', 10, %L) $$,
         current_setting('test.g2')),
  '23503', null, 'B ne peut pas alimenter l''objectif de A'
);
select is((select count(*)::int from public.category_budgets), 0, 'B ne voit pas les plafonds de A');
select is((select count(*)::int from public.category_spending_summary), 0, 'B ne voit pas les dépenses de A');
select throws_ok(
  format($$ insert into public.category_budgets (category_id, monthly_limit) values (%L, 100) $$, current_setting('test.cat')),
  '23514', 'budget_category_kind', 'B ne peut pas plafonner une catégorie de A (introuvable pour B)'
);

select * from finish();
rollback;
