-- Lot I (suite) : versements « hors compte » traçables et annulables.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.debts (person, direction, amount) values ('Oncle Driss', 'i_owe', 500);
select set_config('test.d', (select id::text from public.debts where person = 'Oncle Driss'), true);

-- ---------------------------------------------------------------------------
-- Versements hors compte : remboursé, reste dû et statut tenus par la base
-- ---------------------------------------------------------------------------
insert into public.debt_offaccount_repayments (debt_id, amount, occurred_on, note)
values (current_setting('test.d')::uuid, 200, '2026-11-05', 'Espèces de la main à la main');
select results_eq(
  $$ select paid, remaining_amount, status from public.debts where person = 'Oncle Driss' $$,
  $$ values (200.00::numeric, 300.00::numeric, 'active') $$,
  'un versement hors compte augmente le remboursé (partiel, en cours)'
);
insert into public.debt_offaccount_repayments (debt_id, amount, occurred_on)
values (current_setting('test.d')::uuid, 300, '2026-11-20');
select is((select status from public.debts where person = 'Oncle Driss'), 'paid_off', 'reste dû à 0 : soldé');

delete from public.debt_offaccount_repayments where amount = 300;
select results_eq(
  $$ select paid, remaining_amount, status from public.debts where person = 'Oncle Driss' $$,
  $$ values (200.00::numeric, 300.00::numeric, 'active') $$,
  'annuler un versement : soldé repasse en cours, reste dû recalculé'
);
update public.debt_offaccount_repayments set amount = 120 where amount = 200;
select is((select paid from public.debts where person = 'Oncle Driss'), 120.00::numeric, 'modifier le montant resynchronise');

select throws_ok(
  format($$ insert into public.debt_offaccount_repayments (debt_id, amount) values (%L, 400) $$, current_setting('test.d')),
  '23514', 'debt_overpaid', 'on ne verse pas plus que le reste dû'
);
select throws_ok(
  format($$ insert into public.debt_offaccount_repayments (debt_id, amount) values (%L, 0) $$, current_setting('test.d')),
  '23514', null, 'montant strictement positif'
);
select throws_ok(
  $$ update public.debts set paid = 500 where person = 'Oncle Driss' $$,
  '23514', 'debt_paid_managed', 'le remboursé ne s''écrit jamais directement'
);
select throws_ok(
  $$ update public.debt_offaccount_repayments set debt_id = gen_random_uuid() $$,
  '42501', null, 'un versement reste attaché à son prêt (debt_id non modifiable)'
);

-- Aucun compte ni total du mois n'est touché.
select is((select count(*)::int from public.transactions), 0, 'aucune opération créée');
select is((select count(*)::int from public.monthly_flows), 0, 'totaux du mois inchangés');

-- Prêt clôturé : plus de nouveau versement, mais l'annulation reste possible.
update public.debts set closed_at = now() where person = 'Oncle Driss';
select throws_ok(
  format($$ insert into public.debt_offaccount_repayments (debt_id, amount) values (%L, 10) $$, current_setting('test.d')),
  '23514', 'debt_closed', 'pas de versement sur un prêt clôturé'
);
delete from public.debt_offaccount_repayments where debt_id = current_setting('test.d')::uuid;
select results_eq(
  $$ select paid, status from public.debts where person = 'Oncle Driss' $$,
  $$ values (0.00::numeric, 'archived') $$,
  'annuler sur un prêt clôturé : remboursé recalculé, reste archivé'
);
update public.debts set closed_at = null where person = 'Oncle Driss';

-- Dette créée « déjà en partie remboursée » : versement initial traçable, compté une fois.
insert into public.debts (person, direction, amount, paid) values ('Voisine Samira', 'owed_to_me', 300, 50);
select results_eq(
  $$ select d.paid, (select count(*)::int from public.debt_offaccount_repayments r where r.debt_id = d.id),
            (select sum(amount) from public.debt_offaccount_repayments r where r.debt_id = d.id)
       from public.debts d where person = 'Voisine Samira' $$,
  $$ values (50.00::numeric, 1, 50.00::numeric) $$,
  'le montant initial devient un versement hors compte, sans double compte'
);
delete from public.debt_offaccount_repayments where debt_id = (select id from public.debts where person = 'Voisine Samira');
select is((select paid from public.debts where person = 'Voisine Samira'), 0.00::numeric, 'et il s''annule comme les autres');

-- ---------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------
insert into public.debt_offaccount_repayments (debt_id, amount) values (current_setting('test.d')::uuid, 100);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
select is((select count(*)::int from public.debt_offaccount_repayments), 0, 'B ne voit aucun versement de A');
delete from public.debt_offaccount_repayments;
update public.debt_offaccount_repayments set amount = 1;
select throws_ok(
  format($$ insert into public.debt_offaccount_repayments (debt_id, amount) values (%L, 10) $$, current_setting('test.d')),
  '23503', null, 'B ne peut pas verser sur le prêt de A'
);
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select results_eq(
  $$ select count(*)::int, sum(amount) from public.debt_offaccount_repayments where debt_id = current_setting('test.d')::uuid $$,
  $$ values (1, 100.00::numeric) $$,
  'B n''a ni supprimé ni modifié le versement de A'
);
select is((select paid from public.debts where person = 'Oncle Driss'), 100.00::numeric, 'le remboursé de A est intact');

-- Supprimer le prêt supprime ses versements hors compte.
delete from public.debts where person = 'Oncle Driss';
select is((select count(*)::int from public.debt_offaccount_repayments where debt_id = current_setting('test.d')::uuid), 0,
          'versements supprimés avec le prêt');

select * from finish();
rollback;
