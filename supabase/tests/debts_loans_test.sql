-- Lot I : prêts empruntés / accordés — reste dû et statut dérivés, mensualité,
-- remboursements partiels resynchronisés, exclusion des totaux du mois.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, currency) values ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'MAD');
insert into public.debts (person, direction, amount, monthly_installment, due_day, account_id)
values ('Cousin Karim', 'i_owe', 1000, 200, 5, 'a0000000-0000-0000-0000-0000000000a1');
select set_config('test.d', (select id::text from public.debts where person = 'Cousin Karim'), true);

select results_eq(
  $$ select status, remaining_amount, monthly_installment, due_day from public.debts where person = 'Cousin Karim' $$,
  $$ values ('active', 1000.00::numeric, 200.00::numeric, 5) $$,
  'emprunt : en cours, reste dû = montant, mensualité et jour d''échéance'
);
select throws_ok($$ update public.debts set due_day = 0 where person = 'Cousin Karim' $$, '23514', null, 'jour d''échéance entre 1 et 31');
select throws_ok($$ update public.debts set monthly_installment = -1 where person = 'Cousin Karim' $$, '23514', null, 'mensualité positive ou nulle');

-- Remboursements partiels reliés.
insert into public.transactions (id, account_id, kind, amount, occurred_on, debt_id)
values ('a0000000-0000-0000-0000-0000000000c1', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 400, '2026-11-05', current_setting('test.d')::uuid);
select results_eq(
  $$ select paid, remaining_amount, status from public.debts where person = 'Cousin Karim' $$,
  $$ values (400.00::numeric, 600.00::numeric, 'active') $$,
  'remboursement partiel : reste 600, toujours en cours'
);
insert into public.transactions (id, account_id, kind, amount, occurred_on, debt_id)
values ('a0000000-0000-0000-0000-0000000000c2', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 600, '2026-11-20', current_setting('test.d')::uuid);
select results_eq(
  $$ select remaining_amount, status from public.debts where person = 'Cousin Karim' $$,
  $$ values (0.00::numeric, 'paid_off') $$,
  'reste dû à 0 : soldé automatiquement'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, debt_id) values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 1, %L) $$, current_setting('test.d')),
  '23514', 'debt_overpaid', 'on ne rembourse pas plus que le montant'
);

-- Historique (lot B) : réduire ou supprimer un remboursement fait repasser en cours.
update public.transactions set amount = 500 where id = 'a0000000-0000-0000-0000-0000000000c2';
select results_eq(
  $$ select remaining_amount, status from public.debts where person = 'Cousin Karim' $$,
  $$ values (100.00::numeric, 'active') $$,
  'réduire un remboursement : de nouveau en cours'
);
delete from public.transactions where id = 'a0000000-0000-0000-0000-0000000000c1';
select results_eq(
  $$ select paid, remaining_amount, status from public.debts where person = 'Cousin Karim' $$,
  $$ values (500.00::numeric, 500.00::numeric, 'active') $$,
  'supprimer un remboursement : reste dû recalculé'
);

-- Prêt accordé : remboursé par des revenus.
insert into public.debts (person, direction, amount) values ('Voisine Samira', 'owed_to_me', 300);
insert into public.transactions (account_id, kind, amount, occurred_on, debt_id)
values ('a0000000-0000-0000-0000-0000000000a1', 'income', 300, '2026-11-21', (select id from public.debts where person = 'Voisine Samira'));
select is((select status from public.debts where person = 'Voisine Samira'), 'paid_off', 'prêt accordé remboursé : soldé');
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, debt_id)
     values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, (select id from public.debts where person = 'Voisine Samira')) $$,
  '23514', 'debt_kind_mismatch', 'un prêt accordé se rembourse par un revenu'
);

update public.debts set closed_at = now() where person = 'Voisine Samira';
select is((select status from public.debts where person = 'Voisine Samira'), 'archived', 'clôturé : archivé');
select throws_ok($$ update public.debts set remaining_amount = 0 where person = 'Cousin Karim' $$, '428C9', null,
                 'le reste dû est calculé par la base, jamais saisi');

-- Totaux du mois : remboursements exclus (déplacements d'argent).
insert into public.transactions (account_id, kind, amount, occurred_on) values
  ('a0000000-0000-0000-0000-0000000000a1', 'income', 5000, '2026-11-01'),
  ('a0000000-0000-0000-0000-0000000000a1', 'expense', 700, '2026-11-02');
select results_eq(
  $$ select income, expense from public.monthly_flows where month = '2026-11-01' and currency = 'MAD' $$,
  $$ values (5000.00::numeric, 700.00::numeric) $$,
  'revenus et dépenses du mois sans les remboursements de prêts'
);

-- Compte du prêt : jamais celui d'un autre.
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
select is((select count(*)::int from public.debts), 0, 'B ne voit aucun prêt de A');
select throws_ok(
  $$ insert into public.debts (person, direction, amount, account_id) values ('X', 'i_owe', 10, 'a0000000-0000-0000-0000-0000000000a1') $$,
  '23503', null, 'B ne peut pas rattacher son prêt au compte de A'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, debt_id) values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 1, %L) $$, current_setting('test.d')),
  '23503', null, 'B ne peut pas rembourser le prêt de A'
);
select is((select count(*)::int from public.monthly_flows), 0, 'B ne voit pas les totaux de A');

select * from finish();
rollback;
