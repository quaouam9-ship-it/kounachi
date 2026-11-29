-- Isolation des nouvelles tables (daret, dettes) et garde-fou double authentification.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- Garde-fou : chaque table privée a la politique de double authentification.
select is(
  (select count(*)::int from pg_tables t
    where t.schemaname = 'public'
      and not exists (select 1 from pg_policies p
                       where p.schemaname = 'public' and p.tablename = t.tablename
                         and p.policyname = 'mfa_required')),
  0,
  'toutes les tables privées imposent la double authentification'
);

insert into auth.users (id, email)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a@test.local'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

insert into public.darets (id, name, contribution, members, my_turn, start_month)
values ('a0000000-0000-0000-0000-0000000000d1', 'Daret A', 500, 10, 3, '2026-11-01');
-- Identifiant attribué par la base (pas de droit sur la colonne id depuis le lot E).
insert into public.debts (person, direction, amount) values ('Hanout', 'i_owe', 120);

select is((select count(*)::int from public.darets), 1, 'A voit sa daret');

select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}', true);
select is((select count(*)::int from public.darets), 0, 'B ne voit pas la daret de A');
select is((select count(*)::int from public.debts), 0, 'B ne voit pas les dettes de A');

update public.debts set paid = 120 where person = 'Hanout';
delete from public.darets;

select throws_ok(
  $$ insert into public.debts (user_id, person, direction, amount)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x', 'i_owe', 1) $$,
  '42501', null, 'B ne peut pas créer une dette au nom de A'
);
select throws_ok(
  $$ insert into public.darets (name, contribution, members, my_turn, start_month)
     values ('mauvais tour', 100, 5, 6, '2026-11-01') $$,
  '23514', null, 'le tour doit être compris entre 1 et le nombre de membres'
);
select throws_ok(
  $$ insert into public.debts (person, direction, amount, paid) values ('x', 'i_owe', 10, 20) $$,
  '23514', null, 'on ne peut pas rembourser plus que la dette'
);

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select is((select paid::int from public.debts), 0, 'B n''a pas pu modifier la dette de A');
select is((select count(*)::int from public.darets), 1, 'B n''a pas pu supprimer la daret de A');

select * from finish();
rollback;
