-- Adaptation au Maroc :
--  - dirham (MAD) par défaut pour les nouveaux utilisateurs et les nouveaux comptes ;
--  - deux types de comptes courants au Maroc : Daret (tontine) et wallet mobile ;
--  - catégories par défaut adaptées à la vie quotidienne marocaine.
-- Les utilisateurs existants gardent leurs réglages et leurs catégories.

alter table public.user_settings alter column currency set default 'MAD';
alter table public.accounts alter column currency set default 'MAD';

alter table public.accounts drop constraint accounts_type_check;
alter table public.accounts add constraint accounts_type_check
  check (type in ('checking', 'savings', 'credit', 'cash', 'investment', 'mobile_wallet', 'daret', 'other'));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                  split_part(coalesce(new.email, ''), '@', 1)), 80)
  );

  insert into public.user_settings (user_id) values (new.id);

  insert into public.categories (user_id, name, kind)
  select new.id, c.name, c.kind
  from (values
    ('Salaire', 'income'),
    ('Commerce / freelance', 'income'),
    ('Argent reçu de la famille', 'income'),
    ('Transferts de l''étranger', 'income'),
    ('Daret reçue', 'income'),
    ('Autres revenus', 'income'),
    ('Loyer / crédit logement', 'expense'),
    ('Courses & hanout', 'expense'),
    ('Eau & électricité', 'expense'),
    ('Téléphone & internet', 'expense'),
    ('Transport & carburant', 'expense'),
    ('Santé & pharmacie', 'expense'),
    ('Scolarité & enfants', 'expense'),
    ('Aide à la famille', 'expense'),
    ('Zakat & sadaqa', 'expense'),
    ('Ramadan & Aïd', 'expense'),
    ('Mariages & fêtes', 'expense'),
    ('Cotisation daret', 'expense'),
    ('Crédit / remboursement', 'expense'),
    ('Loisirs & sorties', 'expense'),
    ('Autres dépenses', 'expense')
  ) as c (name, kind);

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
