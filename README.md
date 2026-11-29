# Kounachi · كناشي — carnets financiers privés pour la famille

Chaque personne (moi, maman, puis d'autres membres de la famille) a **son propre
compte**, **son propre espace financier**, **son propre assistant IA** et ses
propres paramètres. Une seule application, une seule base : l'isolation est
garantie par la base de données elle-même, pas par l'interface.

## Architecture de sécurité

| Couche | Mécanisme |
|---|---|
| Identité | Supabase Auth (e-mail + mot de passe), comptes créés **sur invitation** |
| Session | Cookies `httpOnly` + `Secure` (prod), aucun client Supabase dans le navigateur, déconnexion par appareil |
| Serveur | Chaque page / Server Action / route appelle `requireUser()` (`getUser()` revalide le JWT). Le `user_id` vient toujours de la session, jamais du client |
| Base | `user_id` sur chaque ligne, **RLS sur toutes les tables**, politiques « propriétaire uniquement », rôle `anon` sans privilège |
| Intégrité | Clés étrangères composites `(id, user_id)` : impossible de lier sa transaction au compte d'un autre ; `user_id` immuable |
| Suppression | `ON DELETE CASCADE` depuis `auth.users` : supprimer un compte efface ses données et seulement les siennes |
| Service role | Utilisée uniquement pour supprimer son **propre** compte (après re-saisie du mot de passe) et pour inviter |
| Double authentification | TOTP optionnel (Paramètres). Une fois activé, la RLS (politique restrictive `mfa_required`) refuse toute donnée sans session `aal2` |
| Assistant IA | 30 questions / 24 h par personne, imposé par un trigger en base avant tout appel à Claude |
| Navigateur | CSP stricte avec nonce par requête, `frame-ancestors 'none'`, pages privées `no-store` |

Fichiers clés :
- `supabase/migrations/20261128000000_multi_user_foundation.sql` — schéma + RLS
- `supabase/migrations/20261129000000_level1_hardening.sql` — plafond IA + double authentification
- `supabase/tests/isolation_test.sql` et `level1_test.sql` — tests pgTAP (32 assertions)
- `tests/isolation.test.ts` — tests de bout en bout via l'API réelle (17 tests)
- `src/lib/auth.ts`, `src/middleware.ts` — vérifications côté serveur

## Adapté au Maroc

- Dirham par défaut (affiché « DH »), dates et « ce mois-ci » à l'heure de Casablanca.
- Types de comptes **Daret (tontine)** et **Wallet mobile**.
- Catégories par défaut : courses & hanout, eau & électricité, aide à la famille,
  zakat & sadaqa, Ramadan & Aïd, mariages & fêtes, cotisation daret, transferts de l'étranger…
  (pour les comptes créés après la migration `20261130000000_morocco.sql`).
- L'assistant connaît le contexte marocain (Aïd, rentrée, zakat, daret) et répond en
  français, en darija ou en arabe selon la langue de la question.

## Fonctionnalités clés (issues de la recherche utilisateurs, voir `docs/recherche-besoins.md`)

- **Saisie rapide** (`/add`, bouton « + » partout) : montant, catégorie la plus utilisée en un geste.
- **Reste à dépenser** sur l'accueil, calculé sur l'argent réellement reçu (revenus irréguliers).
- **Objectifs saisonniers** (`/goals`) : Aïd al-Adha, Ramadan (dates hégiriennes), rentrée, été ;
  montant à mettre de côté chaque mois.
- **Carnet** (`/carnet`) : suivi de daret (tour, cotisation, cagnotte) et dettes / crédits.
- **Photo du ticket** (bouton en haut de `/add`) : lecture gratuite sur le serveur (Tesseract +
  règles marocaines : TOTAL / NET A PAYER / المجموع, dates JJ/MM/AAAA, montants « 8 500,00 »),
  contrôles de cohérence (somme des articles, HT + TVA), formulaire pré-rempli à valider.
  La photo n'est ni stockée ni envoyée à l'extérieur. Test réel : `npm run test:receipts`
  (8 tickets de `tests/fixtures/receipts`, réponses attendues dans `expected.json`).
- **Rappels doux** sur l'accueil, désactivables dans les paramètres.
- **Hors connexion** : `/offline` (page publique sans donnée privée, mise en cache par
  `public/sw.js`). Les saisies restent sur l'appareil puis sont validées une fois connecté ;
  elles sont effacées à la déconnexion. Aucune page privée n'est mise en cache.

## Mise en route

1. Copier `.env.example` en `.env.local` et remplir les clés.
2. Appliquer la migration :
   - local : démarrer Docker Desktop, puis `npx supabase init` (une fois) et `npx supabase start`
   - projet hébergé : `npx supabase link --project-ref <ref>` puis `npx supabase db push`
3. Dans le tableau de bord Supabase (Authentication) :
   - **désactiver « Allow new users to sign up »** (inscriptions sur invitation uniquement) ;
   - *URL Configuration* : Site URL = votre domaine, ajouter `https://votre-domaine/auth/confirm` aux Redirect URLs ;
   - *Email Templates* « Invite user » et « Reset password » : lien
     `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/account/password`
     (avec `type=recovery` pour la réinitialisation).
4. `npm run dev`, puis inviter chaque personne avec sa propre adresse :
   ```
   npm run invite -- moi@example.com "Moi"
   npm run invite -- maman@example.com "Maman"
   ```
   Chacun clique sur le lien reçu et choisit **son** mot de passe. Ajouter un
   membre plus tard = une invitation de plus, aucun changement de code.

L'application est responsive et installable sur téléphone (« Ajouter à l'écran d'accueil »).

## Déploiement

Vercel + Supabase hébergé : suivre [docs/deploiement.md](docs/deploiement.md)
(migrations, audit SQL en lecture seule `supabase/audit/prod_audit.sql`, URLs
d'authentification, variables d'environnement, `npm run smoke` après mise en ligne).

## Tests d'isolation

```
npx supabase test db     # pgTAP, au niveau SQL
npm test                 # bout en bout ; nécessite .env.test.local vers une instance de TEST
```

Les tests créent deux utilisateurs et vérifient que l'un ne peut ni lire, ni
modifier, ni supprimer, ni référencer les données de l'autre (comptes,
transactions, objectifs, budgets, catégories, profil, paramètres, conversations
IA), qu'un visiteur anonyme n'a accès à rien, et que la suppression d'un compte
n'affecte pas l'autre. Le test SQL échoue aussi si une future table est créée
sans RLS.

## Ajouter une table privée

1. Colonne `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`.
2. Ajouter son nom aux boucles RLS / triggers d'une nouvelle migration (mêmes 4 politiques).
3. Clés étrangères vers d'autres tables privées en `(xxx_id, user_id)`.
4. L'ajouter à `TABLES` dans `src/app/api/export/route.ts` et aux tests.
