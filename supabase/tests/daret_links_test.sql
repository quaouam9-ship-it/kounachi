-- Lot F : tours de daret, cotisations et cagnotte reliées aux opérations.
begin;
create extension if not exists pgtap with schema extensions;

select plan(44);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, currency) values ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'MAD');
-- 3 membres, mon tour = 2, cotisation 100 → cagnotte 300 au tour 2.
insert into public.darets (id, name, contribution, members, my_turn, start_month)
values ('a0000000-0000-0000-0000-0000000000d1', 'Voisines', 100, 3, 2, '2026-11-01');

create temp table ids on commit drop as
select round_no, id from public.daret_rounds where daret_id = 'a0000000-0000-0000-0000-0000000000d1';
grant select on ids to authenticated;
select set_config('test.r1', (select id::text from ids where round_no = 1), true);
select set_config('test.r2', (select id::text from ids where round_no = 2), true);
select set_config('test.r3', (select id::text from ids where round_no = 3), true);

-- ---------------------------------------------------------------------------
-- Tours créés par la base
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.daret_rounds where daret_id = 'a0000000-0000-0000-0000-0000000000d1'),
          3, 'un tour par membre est créé avec la daret');
select results_eq(
  $$ select round_no, month, pot_due from public.daret_rounds
      where daret_id = 'a0000000-0000-0000-0000-0000000000d1' order by round_no $$,
  $$ values (1, '2026-11-01'::date, 0.00::numeric), (2, '2026-12-01'::date, 300.00::numeric), (3, '2027-01-01'::date, 0.00::numeric) $$,
  'mois de chaque tour, cagnotte attendue seulement sur mon tour'
);

-- ---------------------------------------------------------------------------
-- Cotisation : création, modification, statut, report sur la daret
-- ---------------------------------------------------------------------------
insert into public.transactions (id, account_id, kind, amount, daret_contribution_round_id)
values ('a0000000-0000-0000-0000-0000000000c1', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 60,
        current_setting('test.r1')::uuid);
select results_eq(
  $$ select contribution_paid, contribution_status from public.daret_rounds where round_no = 1 $$,
  $$ values (60.00::numeric, 'partial') $$,
  'une cotisation reliée partielle met le tour en « partial »'
);
update public.transactions set amount = 100 where id = 'a0000000-0000-0000-0000-0000000000c1';
select results_eq(
  $$ select contribution_paid, contribution_status from public.daret_rounds where round_no = 1 $$,
  $$ values (100.00::numeric, 'paid') $$,
  'modifier le montant resynchronise le tour (« paid »)'
);
select is((select last_paid_month from public.darets where name = 'Voisines'), '2026-11-01'::date,
          'darets.last_paid_month suit le dernier tour entièrement payé');

select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 1, %L) $$, current_setting('test.r1')),
  '23514', 'daret_contribution_overpaid', 'on ne cotise pas plus que la cotisation due'
);
select throws_ok(
  $$ update public.transactions set amount = 120 where id = 'a0000000-0000-0000-0000-0000000000c1' $$,
  '23514', 'daret_contribution_overpaid', 'la modification ne peut pas dépasser la cotisation due'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'income', 10, %L) $$, current_setting('test.r3')),
  '23514', 'daret_kind_mismatch', 'une cotisation est forcément une dépense'
);
select throws_ok(
  $$ update public.transactions set kind = 'income' where id = 'a0000000-0000-0000-0000-0000000000c1' $$,
  '23514', 'daret_kind_mismatch', 'une cotisation reliée ne peut pas devenir un revenu'
);

-- ---------------------------------------------------------------------------
-- Cagnotte : seulement sur mon tour, sans dépasser, revenu uniquement
-- ---------------------------------------------------------------------------
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_pot_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'income', 300, %L) $$, current_setting('test.r1')),
  '23514', 'daret_pot_not_my_turn', 'la cagnotte ne s''encaisse que sur mon tour'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_pot_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 300, %L) $$, current_setting('test.r2')),
  '23514', 'daret_kind_mismatch', 'la cagnotte est forcément un revenu'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_pot_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'income', 301, %L) $$, current_setting('test.r2')),
  '23514', 'daret_pot_overpaid', 'on ne reçoit pas plus que la cagnotte attendue'
);
insert into public.transactions (id, account_id, kind, amount, daret_pot_round_id)
values ('a0000000-0000-0000-0000-0000000000f1', 'a0000000-0000-0000-0000-0000000000a1', 'income', 300,
        current_setting('test.r2')::uuid);
select results_eq(
  $$ select pot_received, pot_status from public.daret_rounds where round_no = 2 $$,
  $$ values (300.00::numeric, 'received') $$,
  'la cagnotte reliée est comptée sur mon tour'
);
select is((select received from public.darets where name = 'Voisines'), true, 'darets.received passe à vrai');

-- ---------------------------------------------------------------------------
-- Exclusivité des liens
-- ---------------------------------------------------------------------------
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id, daret_pot_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, %L, %L) $$,
         current_setting('test.r3'), current_setting('test.r2')),
  '23514', null, 'une opération ne peut pas être à la fois cotisation et cagnotte'
);
insert into public.debts (person, direction, amount) values ('Hanout', 'i_owe', 500);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id, debt_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, %L, (select id from public.debts where person = 'Hanout')) $$,
         current_setting('test.r3')),
  '23514', null, 'une opération ne peut pas être à la fois cotisation et remboursement'
);

-- ---------------------------------------------------------------------------
-- Suppression et modification depuis l'historique (lot B)
-- ---------------------------------------------------------------------------
delete from public.transactions where id = 'a0000000-0000-0000-0000-0000000000f1';
select results_eq(
  $$ select pot_received, pot_status from public.daret_rounds where round_no = 2 $$,
  $$ values (0.00::numeric, 'pending') $$,
  'supprimer la cagnotte reliée la remet en attente'
);
select is((select received from public.darets where name = 'Voisines'), false, 'darets.received repasse à faux');

delete from public.transactions where id = 'a0000000-0000-0000-0000-0000000000c1';
select is((select contribution_paid from public.daret_rounds where round_no = 1), 0.00::numeric,
          'supprimer la cotisation reliée remet le tour à zéro');
select is((select last_paid_month from public.darets where name = 'Voisines'), null::date,
          'darets.last_paid_month est recalculé après suppression');

insert into public.transactions (id, account_id, kind, amount, daret_contribution_round_id)
values ('a0000000-0000-0000-0000-0000000000c2', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 50,
        current_setting('test.r1')::uuid);
update public.transactions set daret_contribution_round_id = current_setting('test.r3')::uuid
 where id = 'a0000000-0000-0000-0000-0000000000c2';
select results_eq(
  $$ select round_no, contribution_paid from public.daret_rounds where daret_id = 'a0000000-0000-0000-0000-0000000000d1' and round_no in (1, 3) order by round_no $$,
  $$ values (1, 0.00::numeric), (3, 50.00::numeric) $$,
  'déplacer une cotisation d''un tour à l''autre resynchronise les deux tours'
);
update public.transactions set description = 'Cotisation janvier', occurred_on = '2027-01-05'
 where id = 'a0000000-0000-0000-0000-0000000000c2';
select is((select contribution_paid from public.daret_rounds where round_no = 3), 50.00::numeric,
          'changer la note ou la date ne change pas le montant payé');

-- ---------------------------------------------------------------------------
-- Tour clôturé, daret clôturée
-- ---------------------------------------------------------------------------
update public.daret_rounds set closed_at = now() where id = current_setting('test.r3')::uuid;
select throws_ok(
  $$ update public.transactions set amount = 60 where id = 'a0000000-0000-0000-0000-0000000000c2' $$,
  '23514', 'daret_closed', 'on ne modifie pas le montant d''une cotisation d''un tour clôturé'
);
select throws_ok(
  $$ update public.transactions set daret_contribution_round_id = null where id = 'a0000000-0000-0000-0000-0000000000c2' $$,
  '23514', 'daret_closed', 'on ne détache pas une opération d''un tour clôturé'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, %L) $$, current_setting('test.r3')),
  '23514', 'daret_closed', 'on ne relie pas une nouvelle opération à un tour clôturé'
);
select throws_ok(
  $$ update public.daret_rounds set contribution_paid = 100 where round_no = 3 $$,
  '23514', 'daret_closed', 'on ne marque pas de paiement sur un tour clôturé'
);
update public.daret_rounds set closed_at = null where id = current_setting('test.r3')::uuid;

update public.darets set closed_at = now() where name = 'Voisines';
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id)
            values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, %L) $$, current_setting('test.r1')),
  '23514', 'daret_closed', 'on ne relie rien à une daret clôturée'
);
update public.darets set closed_at = null where name = 'Voisines';
select lives_ok(
  $$ update public.transactions set amount = 60 where id = 'a0000000-0000-0000-0000-0000000000c2' $$,
  'après réouverture, la modification est de nouveau possible'
);

-- ---------------------------------------------------------------------------
-- Paiement marqué sans compte, conditions figées, droits sur les tours
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ update public.daret_rounds set contribution_paid = 100 where round_no = 1 $$,
  'on peut marquer une cotisation payée sans opération (espèces)'
);
select throws_ok(
  $$ update public.daret_rounds set contribution_paid = 10 where round_no = 3 $$,
  '23514', 'daret_paid_below_linked', 'le payé ne descend pas sous les opérations reliées'
);
select throws_ok(
  $$ update public.darets set contribution = 200 where name = 'Voisines' $$,
  '23514', 'daret_terms_locked', 'les conditions sont figées dès qu''un paiement existe'
);
insert into public.darets (name, contribution, members, my_turn, start_month) values ('Neuve', 50, 3, 1, '2027-01-01');
update public.darets set members = 4 where name = 'Neuve';
select is((select count(*)::int from public.daret_rounds r join public.darets d on d.id = r.daret_id where d.name = 'Neuve'),
          4, 'sans paiement, changer les conditions recalcule les tours');
select throws_ok(
  format($$ insert into public.daret_rounds (daret_id, round_no, month, contribution_due) values ('a0000000-0000-0000-0000-0000000000d1', 9, '2027-08-01', 1) $$),
  '42501', null, 'l''utilisateur ne crée pas de tour lui-même'
);
select throws_ok(
  $$ update public.daret_rounds set contribution_due = 1 where id = current_setting('test.r1')::uuid $$,
  '42501', null, 'la cotisation due d''un tour n''est pas modifiable'
);
select throws_ok(
  $$ delete from public.darets where name = 'Voisines' $$,
  '23503', null, 'une daret avec des opérations reliées ne peut pas être supprimée (RESTRICT)'
);
select throws_ok(
  $$ update public.transactions set user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' where id = 'a0000000-0000-0000-0000-0000000000c2' $$,
  '23514', 'daret_link_user_locked', 'une opération reliée ne change pas de propriétaire'
);

-- ---------------------------------------------------------------------------
-- Isolation : B ne voit, ne modifie, ni ne relie rien chez A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
insert into public.accounts (id, name, currency) values ('b0000000-0000-0000-0000-0000000000b1', 'Banque B', 'MAD');
select is((select count(*)::int from public.daret_rounds), 0, 'B ne voit aucun tour de A');
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_contribution_round_id)
            values ('b0000000-0000-0000-0000-0000000000b1', 'expense', 10, %L) $$, current_setting('test.r3')),
  '23503', null, 'B ne peut pas relier son opération au tour de A'
);
select throws_ok(
  format($$ insert into public.transactions (account_id, kind, amount, daret_pot_round_id)
            values ('b0000000-0000-0000-0000-0000000000b1', 'income', 10, %L) $$, current_setting('test.r2')),
  '23503', null, 'B ne peut pas encaisser la cagnotte de A'
);
update public.daret_rounds set contribution_paid = 0 where id = current_setting('test.r1')::uuid;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is((select contribution_paid from public.daret_rounds where id = current_setting('test.r1')::uuid), 100.00::numeric,
          'B ne peut pas modifier un tour de A');
select is((select count(*)::int from public.transactions where daret_contribution_round_id is not null), 1,
          'A garde sa seule cotisation reliée');

-- ---------------------------------------------------------------------------
-- Suppression du compte : tout part en cascade malgré RESTRICT
-- ---------------------------------------------------------------------------
reset role;
select lives_ok(
  $$ delete from auth.users where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' $$,
  'supprimer l''utilisateur efface ses tours et ses opérations reliées'
);
select is((select count(*)::int from public.daret_rounds where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 0,
          'aucun tour orphelin');
select is((select count(*)::int from public.accounts where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 1,
          'les données de B ne sont pas touchées');

select * from finish();
rollback;
