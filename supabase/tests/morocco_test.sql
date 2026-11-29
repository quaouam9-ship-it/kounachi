-- Tests de l'adaptation au Maroc : dirham par défaut, catégories, daret.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

insert into auth.users (id, email)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'c@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-cccc-cccc-cccc-cccccccccccc","role":"authenticated"}', true);

select is((select currency from public.user_settings), 'MAD', 'un nouvel utilisateur a le dirham par défaut');
select ok(
  exists (select 1 from public.categories where name = 'Zakat & sadaqa' and kind = 'expense'),
  'la catégorie Zakat & sadaqa est créée'
);
select ok(
  exists (select 1 from public.categories where name = 'Cotisation daret'),
  'la catégorie Cotisation daret est créée'
);

insert into public.accounts (name, type) values ('Daret du quartier', 'daret');
select is((select currency from public.accounts where type = 'daret'), 'MAD', 'un compte daret est accepté, en dirhams par défaut');
select lives_ok(
  $$ insert into public.accounts (name, type) values ('Wallet', 'mobile_wallet') $$,
  'le type wallet mobile est accepté'
);

select * from finish();
rollback;
