// Lot H : pilotage des dépenses — plafonds par catégorie, reste à dépenser
// (global, par catégorie, par jour après les charges récurrentes restantes),
// comparaison avec le mois précédent, détection des dépenses récurrentes.
// Fonctions pures : les montants viennent des vues monthly_flows et
// category_spending_summary (sans transferts internes, comptes archivés ni
// remboursements de dettes / prêts) et des opérations récentes.

export type BudgetLevel = "ok" | "near" | "over";

/** Seuil d'alerte : 80 % du plafond. */
export const NEAR_RATIO = 0.8;

/** État d'une catégorie par rapport à son plafond mensuel. */
export function categoryStatus(spent: number, limit: number) {
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
  const remaining = Math.round((limit - spent) * 100) / 100;
  const level: BudgetLevel = spent > limit ? "over" : spent >= limit * NEAR_RATIO ? "near" : "ok";
  return { pct, remaining, level, gauge: Math.min(100, Math.max(0, pct)) };
}

/** Évolution par rapport au mois précédent (null si rien le mois dernier). */
export function monthComparison(current: number, previous: number) {
  if (!(previous > 0)) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  return { pct, delta: Math.round((current - previous) * 100) / 100, direction: pct > 0 ? "up" : pct < 0 ? "down" : "same" } as const;
}

export type PastExpense = {
  amount: number | string;
  occurred_on: string;
  category_id: string | null;
  description: string;
  transfer_id?: string | null;
  debt_id?: string | null;
};

export type RecurringCharge = {
  key: string;
  label: string;
  category_id: string | null;
  expected: number;
  dueDay: number;
  paidThisMonth: boolean;
};

const monthOf = (d: string) => d.slice(0, 7);
function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
/** Clé d'une dépense : libellé normalisé (sans chiffres), sinon la catégorie. */
function keyOf(e: PastExpense) {
  const label = e.description.toLowerCase().replace(/[\d\s.,·/:-]+/g, " ").trim();
  return label.length >= 3 ? `d:${label}` : e.category_id ? `c:${e.category_id}` : null;
}

/**
 * Dépenses récurrentes : même libellé (ou catégorie) payé au moins 2 des
 * 3 mois précédents, pour un montant proche (± 20 % de la médiane).
 * `paidThisMonth` : déjà réglée ce mois-ci pour un montant proche.
 */
export function detectRecurring(expenses: PastExpense[], today: string, tolerance = 0.2): RecurringCharge[] {
  const current = monthOf(today);
  const previous = [1, 2, 3].map((n) => addMonths(current, -n));
  const groups = new Map<string, PastExpense[]>();
  for (const e of expenses) {
    if (e.transfer_id || e.debt_id) continue; // ni transferts ni dettes (comptés à part)
    const key = keyOf(e);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: RecurringCharge[] = [];
  for (const [key, list] of groups) {
    const past = list.filter((e) => previous.includes(monthOf(e.occurred_on)));
    const months = new Set(past.map((e) => monthOf(e.occurred_on)));
    if (months.size < 2) continue;
    // Un montant par mois (le plus élevé si plusieurs) pour la médiane.
    const perMonth = [...months].map((m) => Math.max(...past.filter((e) => monthOf(e.occurred_on) === m).map((e) => Number(e.amount))));
    const expected = median(perMonth);
    if (!perMonth.every((a) => Math.abs(a - expected) <= expected * tolerance)) continue;
    const paidThisMonth = list.some(
      (e) => monthOf(e.occurred_on) === current && Math.abs(Number(e.amount) - expected) <= expected * tolerance,
    );
    const dueDay = Math.round(median(past.map((e) => Number(e.occurred_on.slice(8, 10)))));
    const sample = past[past.length - 1];
    out.push({
      key,
      label: sample.description || "",
      category_id: sample.category_id,
      expected: Math.round(expected * 100) / 100,
      dueDay,
      paidThisMonth,
    });
  }
  return out.sort((a, b) => a.dueDay - b.dueDay);
}

/** Charges récurrentes connues pas encore payées ce mois-ci. */
export function unpaidRecurring(charges: RecurringCharge[]) {
  const unpaid = charges.filter((c) => !c.paidThisMonth);
  return { count: unpaid.length, total: Math.round(unpaid.reduce((s, c) => s + c.expected, 0) * 100) / 100 };
}

/** Reste par jour une fois les charges récurrentes restantes déduites (jamais négatif). */
export function perDayAfterRecurring(leftToSpend: number, unpaidTotal: number, daysLeft: number) {
  if (daysLeft <= 0) return 0;
  return Math.max(0, Math.round(((leftToSpend - unpaidTotal) / daysLeft) * 100) / 100);
}
