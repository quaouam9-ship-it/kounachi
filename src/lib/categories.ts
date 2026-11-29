// Catégories par défaut : nom d'origine (français) de chaque clé.
// Doit correspondre à private.default_category_keys (migration 20261202000000) ;
// un test de bout en bout le vérifie pour chaque nouvel utilisateur.
// Le premier nom est celui donné aux nouveaux comptes ; les suivants sont les
// noms de l'ancien jeu de catégories (comptes créés avant l'adaptation au Maroc).
export const DEFAULT_CATEGORY_NAMES: Record<string, string[]> = {
  salary: ["Salaire"],
  business: ["Commerce / freelance"],
  family_received: ["Argent reçu de la famille"],
  transfers_abroad: ["Transferts de l'étranger"],
  daret_received: ["Daret reçue"],
  other_income: ["Autres revenus"],
  housing: ["Loyer / crédit logement", "Logement"],
  groceries: ["Courses & hanout", "Alimentation"],
  utilities: ["Eau & électricité"],
  phone: ["Téléphone & internet"],
  transport: ["Transport & carburant", "Transport"],
  health: ["Santé & pharmacie", "Santé"],
  school: ["Scolarité & enfants"],
  family_help: ["Aide à la famille"],
  zakat: ["Zakat & sadaqa"],
  ramadan_aid: ["Ramadan & Aïd"],
  celebrations: ["Mariages & fêtes"],
  daret_contribution: ["Cotisation daret"],
  loan: ["Crédit / remboursement"],
  leisure: ["Loisirs & sorties", "Loisirs"],
  other_expense: ["Autres dépenses"],
  bills: ["Factures"],
};

/** Une catégorie par défaut a-t-elle été renommée par la personne ? */
export function isRenamedDefault(c: { key: string | null; name: string }) {
  return Boolean(c.key && !DEFAULT_CATEGORY_NAMES[c.key]?.includes(c.name));
}

/** Nom d'origine à rétablir (traduit automatiquement en arabe). */
export function originalName(key: string) {
  return DEFAULT_CATEGORY_NAMES[key]?.[0] ?? null;
}
