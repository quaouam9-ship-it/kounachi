-- Lot C : archiver / désarchiver / modifier un compte.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.accounts (id, name, currency, opening_balance) values
  ('a0000000-0000-0000-0000-0000000000a1', 'Banque', 'MAD', 1000);
insert into public.transactions (account_id, kind, amount) values
  ('a0000000-0000-0000-0000-0000000000a1', 'expense', 120),
  ('a0000000-0000-0000-0000-0000000000a1', 'income', 50);

-- Archiver puis désarchiver : les opérations ne bougent pas.
update public.accounts set archived = true where id = 'a0000000-0000-0000-0000-0000000000a1';
update public.accounts set archived = false where id = 'a0000000-0000-0000-0000-0000000000a1';
select is(
  (select count(*)::int || '/' || sum(amount)::text from public.transactions),
  '2/170.00',
  'archiver puis désarchiver ne touche à aucune opération'
);
select lives_ok(
  $$ insert into public.transactions (account_id, kind, amount) values ('a0000000-0000-0000-0000-0000000000a1', 'expense', 5) $$,
  'un compte désarchivé accepte de nouveau des opérations'
);

-- B ne peut ni désarchiver, ni changer le solde initial ou la devise du compte de A.
update public.accounts set archived = true where id = 'a0000000-0000-0000-0000-0000000000a1';
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
update public.accounts set archived = false, opening_balance = 0, currency = 'EUR', type = 'cash'
 where id = 'a0000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.accounts), 0, 'B ne voit pas le compte de A');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is(
  (select archived::text || '/' || opening_balance::text || '/' || currency || '/' || type
     from public.accounts where id = 'a0000000-0000-0000-0000-0000000000a1'),
  'true/1000.00/MAD/checking',
  'B ne peut ni désarchiver ni modifier le solde initial, la devise ou le type du compte de A'
);

-- A peut modifier nom, type et solde initial de son compte (même archivé).
select lives_ok(
  $$ update public.accounts set name = 'Ancienne banque', type = 'savings', opening_balance = 900
      where id = 'a0000000-0000-0000-0000-0000000000a1' $$,
  'on peut modifier le nom, le type et le solde initial de son compte'
);
select is(
  (select name || '/' || type || '/' || opening_balance::text from public.accounts where id = 'a0000000-0000-0000-0000-0000000000a1'),
  'Ancienne banque/savings/900.00',
  'les modifications sont bien enregistrées'
);

select * from finish();
rollback;
