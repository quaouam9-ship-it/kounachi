-- Lot D : noms de catégories.
-- Deux catégories du même type ne peuvent pas porter le même nom, même en ne
-- différant que par les majuscules ou les espaces en début / fin
-- (« Cadeaux », « cadeaux », « Cadeaux  »). Un nom ne peut pas être vide.

alter table public.categories
  add constraint categories_name_not_blank check (char_length(btrim(name)) >= 1);

create unique index categories_user_kind_name_ci
  on public.categories (user_id, kind, lower(btrim(name)));
