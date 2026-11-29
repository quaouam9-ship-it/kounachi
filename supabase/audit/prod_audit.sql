-- =============================================================================
-- Audit de la base Kounachi · كناشي avant / après déploiement — LECTURE SEULE.
-- À exécuter dans le SQL Editor du projet Supabase de production (rôle postgres),
-- ou : psql "$DATABASE_URL" -f supabase/audit/prod_audit.sql
-- Chaque ligne : contrôle | état (OK / ÉCHEC / INFO) | détail. Rien n'est modifié :
-- la transaction est en lecture seule puis annulée.
-- =============================================================================
begin transaction read only;

with
-- 1. Migrations attendues (à mettre à jour à chaque nouvelle migration).
expected(version) as (
  values ('20261128000000'), ('20261129000000'), ('20261130000000'), ('20261201000000'),
         ('20261202000000'), ('20261203000000'), ('20261204000000'), ('20261205000000'),
         ('20261206000000'), ('20261207000000'), ('20261208000000'), ('20261209000000'),
         ('20261210000000')
),
missing as (
  select e.version from expected e
  where not exists (select 1 from supabase_migrations.schema_migrations m where m.version = e.version)
),
-- 2. Tables métier du schéma public.
user_tables as (
  select c.oid, c.relname, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
),
-- Politiques « propriétaire » (hors mfa_required restrictive, qui complète).
owner_policies as (
  select tablename, policyname, qual, with_check
    from pg_policies
   where schemaname = 'public' and policyname <> 'mfa_required'
),
-- 3. Fonctions SECURITY DEFINER sans search_path vide.
definer_functions as (
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn,
         coalesce(array_to_string(p.proconfig, ','), '') as config
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.prosecdef and n.nspname in ('public', 'private')
),
-- 4. Ce que le rôle anon peut exécuter dans public.
anon_functions as (
  select p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')
     and p.prokind = 'f'
     -- Déclencheurs (y compris event triggers, ex. rls_auto_enable de Supabase) :
     -- PostgreSQL interdit de les appeler directement.
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')  -- hors extensions
),
checks(ordre, controle, etat, detail) as (
  -- Migrations ----------------------------------------------------------------
  select 1, 'Migrations appliquées',
         case when (select count(*) from missing) = 0 then 'OK' else 'ÉCHEC' end,
         coalesce('manquantes : ' || (select string_agg(version, ', ' order by version) from missing),
                  (select count(*) from supabase_migrations.schema_migrations)::text || ' migrations présentes')
  union all
  select 2, 'Tables attendues (lots A à I)',
         case when (select count(*) from user_tables where relname in (
           'accounts','categories','transactions','goals','debts','debt_offaccount_repayments','darets',
           'daret_rounds','bank_notifications','bank_sync_settings','category_budgets','budgets',
           'profiles','user_settings','ai_conversations','ai_messages','ai_requests')) = 17 then 'OK' else 'ÉCHEC' end,
         (select string_agg(relname, ', ' order by relname) from user_tables)
  -- RLS -------------------------------------------------------------------------
  union all
  select 3, 'RLS active sur toutes les tables publiques',
         case when exists (select 1 from user_tables where not rls) then 'ÉCHEC' else 'OK' end,
         coalesce('sans RLS : ' || (select string_agg(relname, ', ') from user_tables where not rls), 'aucune exception')
  union all
  select 4, 'Chaque table a des politiques propriétaire',
         case when exists (select 1 from user_tables t where not exists
                (select 1 from owner_policies p where p.tablename = t.relname)) then 'ÉCHEC' else 'OK' end,
         coalesce('sans politique : ' || (select string_agg(t.relname, ', ') from user_tables t where not exists
                (select 1 from owner_policies p where p.tablename = t.relname)), 'toutes couvertes')
  union all
  select 5, 'Politiques limitées à auth.uid()',
         case when exists (select 1 from owner_policies
                where coalesce(qual, '') || coalesce(with_check, '') not like '%auth.uid()%') then 'ÉCHEC' else 'OK' end,
         coalesce('à revoir : ' || (select string_agg(tablename || '.' || policyname, ', ') from owner_policies
                where coalesce(qual, '') || coalesce(with_check, '') not like '%auth.uid()%'), 'toutes filtrent sur auth.uid()')
  union all
  select 6, 'Double authentification imposée (mfa_required) partout',
         case when exists (select 1 from user_tables t where not exists
                (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.relname
                   and p.policyname = 'mfa_required' and p.permissive = 'RESTRICTIVE')) then 'ÉCHEC' else 'OK' end,
         coalesce('sans mfa_required : ' || (select string_agg(t.relname, ', ') from user_tables t where not exists
                (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.relname
                   and p.policyname = 'mfa_required')), 'toutes')
  -- Droits ----------------------------------------------------------------------
  union all
  select 7, 'Aucun droit anon sur les tables publiques',
         case when exists (select 1 from information_schema.role_table_grants
                where table_schema = 'public' and grantee = 'anon') then 'ÉCHEC' else 'OK' end,
         coalesce((select string_agg(distinct table_name || ':' || privilege_type, ', ') from information_schema.role_table_grants
                where table_schema = 'public' and grantee = 'anon'), 'aucun')
  union all
  select 8, 'Schéma private inaccessible (compteurs, empreintes)',
         case when exists (select 1 from information_schema.role_table_grants
                where table_schema = 'private' and grantee in ('anon', 'authenticated')) then 'ÉCHEC' else 'OK' end,
         coalesce((select string_agg(table_name || ':' || grantee || ':' || privilege_type, ', ')
                from information_schema.role_table_grants
                where table_schema = 'private' and grantee in ('anon', 'authenticated')),
                'aucun droit anon / authenticated sur private.*')
  union all
  select 9, 'Empreinte du jeton bancaire jamais relisible',
         case when has_column_privilege('authenticated', 'public.bank_sync_settings', 'webhook_token_hash', 'SELECT')
              then 'ÉCHEC' else 'OK' end,
         'SELECT refusé à authenticated sur bank_sync_settings.webhook_token_hash'
  union all
  -- search_path="" (nos fonctions) ou search_path=pg_catalog (fonctions de Supabase,
  -- ex. rls_auto_enable) : dans les deux cas, aucun schéma modifiable n'est cherché.
  select 10, 'Fonctions SECURITY DEFINER : search_path verrouillé',
         case when exists (select 1 from definer_functions
                where config not like '%search_path=""%' and config not like '%search_path=pg_catalog%') then 'ÉCHEC' else 'OK' end,
         coalesce('à corriger : ' || (select string_agg(fn, ', ') from definer_functions
                where config not like '%search_path=""%' and config not like '%search_path=pg_catalog%'),
                  (select count(*) from definer_functions)::text || ' fonctions, toutes avec search_path vide ou pg_catalog')
  union all
  select 11, 'Fonctions exécutables par anon (attendu : réception SMS uniquement)',
         case when exists (select 1 from anon_functions
                where proname not in ('ingest_bank_notification', 'bank_ingest_guard')) then 'ÉCHEC' else 'OK' end,
         (select string_agg(proname, ', ' order by proname) from anon_functions)
  union all
  select 12, 'Vues en security_invoker (RLS de l''appelant)',
         case when (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind = 'v'
                  and c.relname in ('monthly_flows', 'category_spending_summary')
                  and 'security_invoker=true' = any(c.reloptions)) = 2 then 'OK' else 'ÉCHEC' end,
         'monthly_flows, category_spending_summary'
  union all
  select 13, 'Vues lisibles par authenticated, pas par anon',
         case when has_table_privilege('authenticated', 'public.monthly_flows', 'SELECT')
               and has_table_privilege('authenticated', 'public.category_spending_summary', 'SELECT')
               and not has_table_privilege('anon', 'public.monthly_flows', 'SELECT')
               and not has_table_privilege('anon', 'public.category_spending_summary', 'SELECT') then 'OK' else 'ÉCHEC' end,
         'SELECT authenticated oui, anon non'
  union all
  select 14, 'debts.paid géré par la base (déclencheur guard_debt_paid)',
         case when exists (select 1 from pg_trigger where tgname = 'guard_debt_paid' and not tgisinternal) then 'OK' else 'ÉCHEC' end,
         'écriture directe du remboursé refusée'
  -- Données ---------------------------------------------------------------------
  union all
  select 20, 'Aucun compte de test / démo',
         case when exists (select 1 from auth.users where email ilike '%@test.local' or email ilike '%.local'
                or email ilike 'isolation-%' or email ilike 'demo@%') then 'ÉCHEC' else 'OK' end,
         (select count(*) from auth.users where email ilike '%@test.local' or email ilike '%.local'
                or email ilike 'isolation-%' or email ilike 'demo@%')::text || ' compte(s) de test'
  union all
  select 21, 'Inscriptions libres', 'INFO',
         'à vérifier dans Authentication → Sign In / Providers : « Allow new users to sign up » désactivé'
  union all
  select 22, 'Comptes utilisateurs', 'INFO',
         (select count(*) from auth.users)::text || ' compte(s), dont '
           || (select count(*) from auth.users where email_confirmed_at is null)::text || ' non confirmé(s)'
  union all
  select 23, 'Jetons bancaires actifs', 'INFO',
         (select count(*) from public.bank_sync_settings where webhook_token_hash is not null)::text
           || ' jeton(s) actif(s) (doit être 0 avant que chacun configure son téléphone)'
)
select controle, etat, detail from checks order by ordre;

rollback;
