-- Lot G : transferts liés, totaux du mois, messages bancaires (anti-doublon, jeton).
begin;
create extension if not exists pgtap with schema extensions;

select plan(49);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, type, currency) values
  ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'checking', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a2', 'Espèces', 'cash', 'MAD'),
  ('a0000000-0000-0000-0000-0000000000a3', 'Compte euro', 'checking', 'EUR');

-- ---------------------------------------------------------------------------
-- Transferts liés
-- ---------------------------------------------------------------------------
select set_config('test.t1', public.create_linked_transfer(
  'a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a2', 500, '2026-11-10', 'Retrait GAB')::text, true);
select results_eq(
  $$ select account_id, kind, amount, source from public.transactions
      where transfer_id = current_setting('test.t1')::uuid order by kind $$,
  $$ values ('a0000000-0000-0000-0000-0000000000a1'::uuid, 'expense', 500.00::numeric, 'manual'),
            ('a0000000-0000-0000-0000-0000000000a2'::uuid, 'income', 500.00::numeric, 'manual') $$,
  'un transfert crée deux jambes liées : sortie de la banque, entrée en espèces'
);
select results_eq(
  $$ select account_id, sum(case when kind = 'income' then amount else -amount end)
       from public.transactions group by account_id order by account_id $$,
  $$ values ('a0000000-0000-0000-0000-0000000000a1'::uuid, -500.00::numeric), ('a0000000-0000-0000-0000-0000000000a2'::uuid, 500.00::numeric) $$,
  'les soldes des deux comptes bougent'
);

insert into public.transactions (account_id, kind, amount, occurred_on) values ('a0000000-0000-0000-0000-0000000000a1', 'income', 1000, '2026-11-05');
select results_eq(
  $$ select income, expense from public.monthly_flows where month = '2026-11-01' and currency = 'MAD' $$,
  $$ values (1000.00::numeric, 0.00::numeric) $$,
  'les totaux du mois ignorent les transferts internes'
);

update public.transactions set amount = 600, occurred_on = '2026-11-11', description = 'GAB centre'
 where transfer_id = current_setting('test.t1')::uuid and kind = 'expense';
select results_eq(
  $$ select amount, occurred_on, description from public.transactions
      where transfer_id = current_setting('test.t1')::uuid and kind = 'income' $$,
  $$ values (600.00::numeric, '2026-11-11'::date, 'GAB centre') $$,
  'montant, date et note sont répercutés sur la jambe sœur'
);
select is((select count(distinct amount)::int from public.transactions where transfer_id = current_setting('test.t1')::uuid),
          1, 'les deux jambes gardent le même montant');

select throws_ok(
  $$ update public.transactions set kind = 'income' where transfer_id = current_setting('test.t1')::uuid and kind = 'expense' $$,
  '23514', null, 'le sens d''une jambe est figé'
);
select throws_ok(
  $$ update public.transactions set account_id = 'a0000000-0000-0000-0000-0000000000a3' where transfer_id = current_setting('test.t1')::uuid and kind = 'expense' $$,
  '23514', 'transfer_leg_locked', 'le compte d''une jambe est figé'
);
select throws_ok(
  $$ update public.transactions set transfer_id = gen_random_uuid() where transfer_id = current_setting('test.t1')::uuid and kind = 'expense' $$,
  '23514', 'transfer_link_locked', 'le lien de transfert ne change pas après coup'
);
select throws_ok(
  $$ insert into public.transactions (account_id, kind, amount, transfer_id) values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 10, gen_random_uuid()) $$,
  '42501', 'transfer_direct_insert', 'pas de jambe isolée : un transfert passe par create_linked_transfer'
);
insert into public.debts (person, direction, amount) values ('Hanout', 'i_owe', 900);
select throws_ok(
  $$ update public.transactions set debt_id = (select id from public.debts where person = 'Hanout')
      where transfer_id = current_setting('test.t1')::uuid and kind = 'expense' $$,
  '23514', 'transfer_not_linkable', 'un transfert ne rembourse pas une dette'
);
select throws_ok(
  $$ select public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a1', 10) $$,
  '23514', 'transfer_same_account', 'deux comptes distincts sont nécessaires'
);
select throws_ok(
  $$ select public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a3', 10) $$,
  '23514', 'transfer_currency_mismatch', 'pas de transfert entre deux devises'
);
select throws_ok(
  $$ select public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a2', 0) $$,
  '23514', 'transfer_amount_invalid', 'montant strictement positif'
);

select set_config('test.t2', public.create_linked_transfer(
  'a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a2', 50, '2026-11-12')::text, true);
delete from public.transactions where transfer_id = current_setting('test.t2')::uuid and kind = 'income';
select is((select count(*)::int from public.transactions where transfer_id = current_setting('test.t2')::uuid), 0,
          'supprimer une jambe supprime sa jumelle');

-- ---------------------------------------------------------------------------
-- Préférences et notifications
-- ---------------------------------------------------------------------------
insert into public.bank_sync_settings (user_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select results_eq(
  $$ select enabled, auto_apply from public.bank_sync_settings $$,
  $$ values (false, false) $$,
  'désactivé et en validation manuelle par défaut'
);

insert into public.bank_notifications (dedup_hash, bank_label, operation_kind, amount, occurred_at, merchant_or_ref)
values (repeat('1', 64), 'CIH', 'expense', 120, '2026-11-15 10:00+01', 'MARJANE');
select throws_ok(
  $$ select public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('1', 64))) $$,
  '42501', 'bank_sync_disabled', 'rien n''est appliqué tant que l''autorisation est désactivée'
);
select throws_ok(
  $$ insert into public.bank_notifications (dedup_hash, operation_kind, amount, status) values (repeat('2', 64), 'expense', 1, 'applied') $$,
  '42501', null, 'on ne crée pas une notification déjà « appliquée »'
);
select throws_ok(
  $$ update public.bank_notifications set status = 'applied' where id = (select id from public.bank_notifications where dedup_hash = repeat('1', 64)) $$,
  '42501', 'bank_notification_status_locked', 'seule la base passe une notification en « appliquée »'
);
select throws_ok(
  $$ insert into public.bank_notifications (dedup_hash, operation_kind, amount) values (repeat('1', 64), 'expense', 5) $$,
  '23505', null, 'un même SMS (même empreinte) n''est enregistré qu''une fois'
);

update public.bank_sync_settings
   set enabled = true, default_bank_account_id = 'a0000000-0000-0000-0000-0000000000a1';
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('1', 64))), 'applied', 'dépense appliquée');
select results_eq(
  $$ select t.kind, t.amount, t.source, t.occurred_on, t.description
       from public.bank_notifications n join public.transactions t on t.id = n.matched_transaction_id
      where n.id = (select id from public.bank_notifications where dedup_hash = repeat('1', 64)) $$,
  $$ values ('expense', 120.00::numeric, 'bank_sms', '2026-11-15'::date, 'CIH · MARJANE') $$,
  'l''opération créée porte la source « bank_sms » et est reliée à la notification'
);
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('1', 64))), 'applied',
          'appliquer deux fois ne crée rien de plus');
select is((select count(*)::int from public.transactions where source = 'bank_sms'), 1, 'une seule opération créée');

-- Anti-doublon ± 48 h : saisie manuelle la veille.
insert into public.transactions (id, account_id, kind, amount, occurred_on, description)
values ('a0000000-0000-0000-0000-0000000000c1', 'a0000000-0000-0000-0000-0000000000a1', 'expense', 250, '2026-11-19', 'Facture Lydec');
insert into public.bank_notifications (dedup_hash, bank_label, operation_kind, amount, occurred_at)
values (repeat('4', 64), 'BCP', 'expense', 250, '2026-11-20 09:00+01');
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('4', 64))), 'duplicate_ignored',
          'une opération identique saisie à moins de 48 h est reconnue');
select results_eq(
  $$ select status, matched_transaction_id from public.bank_notifications where id = (select id from public.bank_notifications where dedup_hash = repeat('4', 64)) $$,
  $$ values ('duplicate_ignored', 'a0000000-0000-0000-0000-0000000000c1'::uuid) $$,
  'la notification pointe vers l''opération existante'
);
select is((select count(*)::int from public.transactions where amount = 250), 1, 'aucun doublon créé');

insert into public.bank_notifications (dedup_hash, bank_label, operation_kind, amount, occurred_at)
values (repeat('5', 64), 'BCP', 'expense', 250, '2026-11-25 09:00+01');
select set_config('test.n5', (select id::text from public.bank_notifications where dedup_hash = repeat('5', 64)), true);
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('5', 64))), 'applied',
          'au-delà de 48 h, c''est une nouvelle opération');

-- Retrait GAB : transfert lié banque → espèces.
insert into public.bank_notifications (dedup_hash, operation_kind, amount, occurred_at)
values (repeat('6', 64), 'withdrawal', 300, '2026-11-21 18:00+01');
select throws_ok(
  $$ select public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('6', 64))) $$,
  '23514', 'cash_account_missing', 'un retrait exige un compte Espèces cible'
);
update public.bank_sync_settings set cash_account_id = 'a0000000-0000-0000-0000-0000000000a2';
insert into public.bank_notifications (dedup_hash, bank_label, operation_kind, amount, occurred_at)
values (repeat('7', 64), 'Attijariwafa', 'withdrawal', 300, '2026-11-21 18:00+01');
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('7', 64))), 'applied', 'retrait GAB appliqué');
select results_eq(
  $$ select t.account_id, t.kind, t.source from public.transactions t
      where t.transfer_id = (select tt.transfer_id from public.transactions tt
                               join public.bank_notifications n on n.matched_transaction_id = tt.id
                              where n.id = (select id from public.bank_notifications where dedup_hash = repeat('7', 64)))
      order by t.kind $$,
  $$ values ('a0000000-0000-0000-0000-0000000000a1'::uuid, 'expense', 'bank_sms'),
            ('a0000000-0000-0000-0000-0000000000a2'::uuid, 'income', 'bank_sms') $$,
  'le retrait devient un transfert lié, pas une dépense'
);
select results_eq(
  $$ select income, expense from public.monthly_flows where month = '2026-11-01' and currency = 'MAD' $$,
  $$ values (1000.00::numeric, 620.00::numeric) $$,
  'le retrait GAB ne gonfle ni les dépenses ni les revenus du mois'
);

-- Transfert déjà saisi à la main, puis le SMS du retrait arrive.
select public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a2', 400, '2026-11-22', 'Retrait');
insert into public.bank_notifications (dedup_hash, operation_kind, amount, occurred_at)
values (repeat('8', 64), 'withdrawal', 400, '2026-11-23 08:00+01');
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('8', 64))), 'duplicate_ignored',
          'un transfert saisi à la main n''est pas recréé par le SMS');

insert into public.bank_notifications (dedup_hash, bank_label, operation_kind, amount, occurred_at, merchant_or_ref)
values (repeat('9', 64), 'CIH', 'income', 8000, '2026-11-25 08:00+01', 'SALAIRE');
select is(public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('9', 64))), 'applied', 'revenu appliqué');
select is((select kind from public.transactions t join public.bank_notifications n on n.matched_transaction_id = t.id
            where n.id = (select id from public.bank_notifications where dedup_hash = repeat('9', 64))), 'income', 'un virement reçu devient un revenu');

update public.bank_notifications set status = 'dismissed' where id = (select id from public.bank_notifications where dedup_hash = repeat('6', 64));
select is((select status from public.bank_notifications where id = (select id from public.bank_notifications where dedup_hash = repeat('6', 64))), 'dismissed',
          'on peut ignorer une notification en attente');

-- ---------------------------------------------------------------------------
-- Jeton mobile et réception sans session
-- ---------------------------------------------------------------------------
update public.bank_sync_settings
   set webhook_token_hash = encode(extensions.digest(convert_to('kounachi-test-token-0123456789abcdefABCDEF', 'UTF8'), 'sha256'), 'hex'),
       token_created_at = now();
select throws_ok(
  $$ select webhook_token_hash from public.bank_sync_settings $$,
  '42501', null, 'l''empreinte du jeton ne se relit jamais'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(public.ingest_bank_notification('kounachi-test-token-0123456789abcdefABCDEF', repeat('a', 64), 'CIH', 'expense', 75,
          'MAD', '2026-11-26 12:00+01', 'INWI'), 'pending', 'un SMS reçu avec le jeton attend la validation');
select is(public.ingest_bank_notification('kounachi-test-token-0123456789abcdefABCDEF', repeat('a', 64), 'CIH', 'expense', 75,
          'MAD', '2026-11-26 12:00+01', 'INWI'), 'duplicate', 'un renvoi identique est ignoré en silence');
select throws_ok(
  $$ select public.ingest_bank_notification('mauvais-jeton-mauvais-jeton-mauvais-jeton', repeat('b', 64), 'CIH', 'expense', 1, 'MAD', now(), '') $$,
  '28000', 'bank_token_invalid', 'un mauvais jeton est refusé'
);
select throws_ok(
  $$ select * from public.bank_notifications $$,
  '42501', null, 'sans session, aucune lecture directe'
);

reset role;
update public.bank_sync_settings set auto_apply = true where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local role anon;
select is(public.ingest_bank_notification('kounachi-test-token-0123456789abcdefABCDEF', repeat('c', 64), 'BCP', 'expense', 33,
          'MAD', '2026-11-27 12:00+01', 'PHARMACIE'), 'applied', 'en mode automatique, le SMS est appliqué aussitôt');
reset role;
update public.bank_sync_settings set enabled = false where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local role anon;
select throws_ok(
  $$ select public.ingest_bank_notification('kounachi-test-token-0123456789abcdefABCDEF', repeat('d', 64), 'BCP', 'expense', 1, 'MAD', now(), '') $$,
  '42501', 'bank_sync_disabled', 'autorisation retirée : plus rien n''est reçu'
);
select throws_ok(
  $$ select public.apply_bank_notification((select id from public.bank_notifications where dedup_hash = repeat('1', 64))) $$,
  '42501', null, 'un visiteur ne peut pas appliquer de notification'
);

-- ---------------------------------------------------------------------------
-- Isolation
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
select is((select count(*)::int from public.bank_notifications), 0, 'B ne voit aucune notification de A');
select is((select count(*)::int from public.bank_sync_settings where user_id <> 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 0, 'B ne voit pas les préférences de A');
select is((select count(*)::int from public.monthly_flows), 0, 'B ne voit pas les totaux de A');
insert into public.bank_sync_settings (user_id, enabled) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok(
  $$ select public.apply_bank_notification(current_setting('test.n5')::uuid) $$,
  '23503', 'bank_notification_not_found', 'B ne peut pas appliquer une notification de A'
);
select throws_ok(
  $$ select public.create_linked_transfer('a0000000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-0000000000a2', 10) $$,
  '23503', 'transfer_account_not_found', 'B ne peut pas faire un transfert entre les comptes de A'
);
select is((select count(*)::int from public.transactions), 0, 'B ne voit aucune opération de A');

select * from finish();
rollback;
