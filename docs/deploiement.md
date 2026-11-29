# Premier déploiement de Kounachi · كناشي (Vercel + Supabase)

À suivre dans l'ordre. Rien ici ne contient de clé : les secrets se saisissent
uniquement dans les tableaux de bord Supabase et Vercel.

---

## 1. Base Supabase de production

### 1.1 Migrations (dans l'ordre)

**Méthode la plus simple (sans terminal ni jeton)** : ouvrir
[`supabase/deploy/production_setup.sql`](../supabase/deploy/production_setup.sql)
(généré par `node scripts/build-prod-sql.mjs`), tout copier, puis dans Supabase →
**SQL Editor** → *New query* → coller → **Run**. Les 13 migrations s'appliquent en
une seule transaction (tout ou rien) et sont enregistrées pour la CLI ; le script
refuse de s'exécuter une deuxième fois. Testé sur une base neuve : audit tout OK.

**Méthode CLI** (équivalente) :

```powershell
npx supabase login
npx supabase link --project-ref <ref-du-projet-prod>
npx supabase migration list          # colonne « Remote » : ce qui est déjà appliqué
npx supabase db push --dry-run       # ce qui sera appliqué, sans rien faire
npx supabase db push                 # applique les migrations manquantes, dans l'ordre
```

Les 13 migrations attendues vont de `20261128000000` (fondation multi-utilisateur)
à `20261210000000` (versements hors compte). `db push` les applique dans l'ordre
des numéros ; les tests pgTAP (`npx supabase test db`) se lancent en local, jamais
sur la production.

### 1.2 Audit en lecture seule

Dans **SQL Editor** du projet de production, coller et exécuter
[`supabase/audit/prod_audit.sql`](../supabase/audit/prod_audit.sql) (ou
`psql "$DATABASE_URL" -f supabase/audit/prod_audit.sql`). Le script ne modifie
rien (transaction en lecture seule, annulée). Tout doit être **OK** :

| Contrôle | Ce qui est vérifié |
|---|---|
| Migrations | les 13 versions sont présentes |
| RLS | active sur **toutes** les tables publiques, politiques limitées à `auth.uid()`, `mfa_required` partout |
| Droits | aucun droit `anon` sur les tables ; schéma `private` (compteurs de débit, empreintes SHA-256) inaccessible à `anon` / `authenticated` ; empreinte du jeton bancaire jamais relisible |
| Fonctions | toutes les `SECURITY DEFINER` ont `search_path=""` ; `anon` n'exécute que `ingest_bank_notification` et `bank_ingest_guard` |
| Vues | `monthly_flows` et `category_spending_summary` en `security_invoker`, lisibles par `authenticated`, pas par `anon` |
| Données | aucun compte de test (`*.local`, `isolation-*`, `demo@…`) |

> En local, le script signale normalement les comptes de test : c'est attendu.

### 1.3 Réglages du tableau de bord Supabase

- **Settings → API → Exposed schemas** : `public` (et `graphql_public`) uniquement.
  Ne **jamais** exposer `private`.
- **Authentication → Sign In / Providers** : « Allow new users to sign up » **désactivé**
  (comptes sur invitation).
- **Authentication → Multi-Factor** : TOTP activé (la double authentification de
  Paramètres en dépend).
- **Authentication → Emails → SMTP** : configurer un SMTP (le service intégré de
  Supabase est limité à quelques e-mails par heure — les invitations et
  réinitialisations échoueraient vite).
- **Authentication → Emails → Templates** : coller les gabarits
  [`supabase/templates/invite.html`](../supabase/templates/invite.html) et
  [`recovery.html`](../supabase/templates/recovery.html) (le fichier de config
  local ne s'applique pas au projet hébergé). Liens attendus :
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/account/password`
  (et `type=recovery` pour la réinitialisation).
- **Database → Backups** : vérifier qu'une sauvegarde automatique existe. Le plan
  gratuit n'en propose pas de restaurable : passer au plan Pro (sauvegardes
  quotidiennes, PITR en option) ou planifier un `pg_dump` régulier
  (`npx supabase db dump --data-only -f sauvegarde.sql`).
- **Données** : la production part vide. Ne jamais y importer la base locale
  (comptes `demo@test.local`, jetons de développement, `.env.demo.local`).

---

## 2. Authentification : URLs

**Authentication → URL Configuration**

- **Site URL** : `https://kounachi.vercel.app` (ou votre domaine définitif).
- **Redirect URLs** :
  - `https://kounachi.vercel.app/auth/confirm`
  - `https://kounachi.vercel.app/**`
  - `http://localhost:3000/**` (seulement si le développement local utilise ce projet ;
    sinon, ne pas l'ajouter)

Les liens d'e-mail passent par `/auth/confirm`, qui vérifie le jeton puis redirige
**sur la même origine** vers un chemin interne (`safeNextPath` : jamais vers un
autre site).

---

## 3. Variables d'environnement Vercel

**Project → Settings → Environment Variables** (environnement *Production*) :

| Variable | Où | Valeur |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | navigateur + serveur | `https://<ref>.supabase.co` (pas `127.0.0.1`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | navigateur + serveur | clé **anon / publishable** du projet de production |
| `NEXT_PUBLIC_SITE_URL` | serveur | `https://kounachi.vercel.app` — **obligatoire** : sans elle, la production refuse d'envoyer un lien de réinitialisation plutôt que de pointer vers localhost (à défaut, le domaine de production Vercel est utilisé) |
| `SUPABASE_SERVICE_ROLE_KEY` | **serveur uniquement** | clé service_role (suppression de son propre compte). Jamais préfixée `NEXT_PUBLIC_` |
| `ANTHROPIC_API_KEY` | **serveur uniquement** | assistant IA (facultatif : sans elle, l'assistant affiche une erreur claire) |

Vérifications :

- Aucune variable sensible préfixée `NEXT_PUBLIC_` (seules l'URL et la clé anon le sont).
- `.env*.local` et `.env` sont ignorés par Git (`.gitignore`) ; seul `.env.example`
  (sans valeur) est versionné.
- **Region** des fonctions Vercel : la plus proche du projet Supabase
  (ex. `cdg1` Paris ou `fra1` Francfort pour un projet Supabase en Europe).

Inviter les membres de la famille depuis un poste de confiance, avec les clés de
production dans un `.env.local` temporaire :

```powershell
npm run invite -- personne@example.com "Prénom"
```

---

## 4. Juste après le premier déploiement

### 4.1 Contrôle automatique (aucune écriture)

```powershell
npm run smoke -- https://kounachi.vercel.app
```

Vérifie HTTPS, CSP (nonce, `frame-ancestors`), HSTS, manifeste et icônes,
redirection des pages privées vers `/login`, `/api/export` → 401, réception SMS
sans jeton → 401.

```powershell
npm run smoke -- https://kounachi.vercel.app --rate-limit
```

Ajoute 11 mauvais jetons → **429 + Retry-After** (bloque *votre* IP pour les
mauvais jetons pendant 15 min ; les bons jetons ne sont pas concernés).

Avec un jeton réel (généré dans Paramètres → Messages bancaires, fonction
activée), sans le mettre dans l'historique du terminal :

```powershell
$env:KOUNACHI_BANK_TOKEN = Read-Host "Jeton"; npm run smoke -- https://kounachi.vercel.app; Remove-Item Env:KOUNACHI_BANK_TOKEN
```

Un message illisible → 422 et un OTP → 202 : acceptés par la garde, **rien
d'écrit** dans `bank_notifications`.

### 4.2 Contrôle manuel

1. Ouvrir l'URL sur téléphone (360 px) et ordinateur, en français et en arabe,
   thème clair et sombre : aucun défilement horizontal.
2. Se connecter avec un compte invité, activer la double authentification,
   se déconnecter puis se reconnecter : aucune erreur 401 / 403 / 500.
3. Saisir une opération, la modifier, la supprimer ; lire une photo de ticket
   (vérifie que les fichiers de langue de l'OCR sont bien embarqués).
4. Vercel → **Logs** : aucune erreur « Variable d'environnement manquante ».
5. Relancer `prod_audit.sql` : tout **OK**, et le compteur « Comptes utilisateurs »
   correspond aux invitations envoyées.
