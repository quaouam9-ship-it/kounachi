// Assemble les migrations (ordre des numéros) en UN fichier à coller dans le
// SQL Editor de Supabase : tout est appliqué dans une seule transaction (tout
// ou rien), puis enregistré dans supabase_migrations.schema_migrations pour que
// la CLI (`supabase migration list` / `db push`) sache qu'elles sont faites.
// Usage : node scripts/build-prod-sql.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/migrations";
const files = readdirSync(dir).filter((f) => /^\d{14}_.+\.sql$/.test(f)).sort();
const versions = files.map((f) => f.slice(0, 14));

let out = `-- =============================================================================
-- Kounachi · كناشي — installation de la base de PRODUCTION (${files.length} migrations).
-- Fichier généré par scripts/build-prod-sql.mjs : ne pas modifier à la main.
-- À coller TEL QUEL dans Supabase → SQL Editor → Run, sur un projet NEUF.
-- Tout s'exécute dans une seule transaction : en cas d'erreur, rien n'est appliqué.
-- =============================================================================
begin;

-- Sécurité : refuse de s'exécuter deux fois.
do $guard$
declare
  done boolean := false;
begin
  -- Requête dynamique : sur un projet neuf, la table n'existe pas encore.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select exists (select 1 from supabase_migrations.schema_migrations where version = $1)'
      into done using '${versions[0]}';
  end if;
  if done then
    raise exception 'Les migrations Kounachi sont déjà appliquées sur ce projet : rien à faire.';
  end if;
end;
$guard$;

`;
for (const f of files) {
  out += `\n-- ############################################################################\n-- ${f}\n-- ############################################################################\n`;
  out += readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trimEnd() + "\n";
}
out += `
-- ----------------------------------------------------------------------------
-- Suivi des migrations (même table que la CLI Supabase).
-- ----------------------------------------------------------------------------
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text
);
insert into supabase_migrations.schema_migrations (version, name) values
${files.map((f) => `  ('${f.slice(0, 14)}', '${f.slice(15, -4)}')`).join(",\n")}
on conflict (version) do nothing;

commit;

select 'Kounachi : ${files.length} migrations appliquées.' as resultat;
`;
mkdirSync("supabase/deploy", { recursive: true });
writeFileSync("supabase/deploy/production_setup.sql", out);
console.log(`supabase/deploy/production_setup.sql : ${files.length} migrations, ${out.length} caractères`);
