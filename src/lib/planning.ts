// Calculs de planification : objectifs saisonniers, daret, reste à dépenser.
// Fonctions pures (dates au format AAAA-MM-JJ, heure marocaine).

/** Index de mois (année × 12 + mois) pour comparer des dates. */
export function monthIndex(date: string) {
  const [y, m] = date.split("-").map(Number);
  return y * 12 + (m - 1);
}

/** Premier jour du mois, décalé de n mois : "2026-11-01" + 2 → "2027-01-01". */
export function addMonths(date: string, n: number) {
  const idx = monthIndex(date) + n;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

export function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`;
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Jours restants dans le mois, aujourd'hui compris. */
export function daysLeftInMonth(today: string) {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}

// ---------------------------------------------------------------------------
// Objectifs
// ---------------------------------------------------------------------------
export type GoalKind = "custom" | "aid_adha" | "ramadan" | "rentree" | "summer";

export type GoalLike = {
  target_amount: number | string;
  saved_amount: number | string;
  target_date: string | null;
};

/** Nombre de mois d'épargne restants (le mois en cours compte). */
export function monthsToSave(today: string, target: string) {
  return Math.max(1, monthIndex(target) - monthIndex(today));
}

/** Montant à mettre de côté chaque mois pour atteindre l'objectif à temps. */
export function monthlyNeeded(goal: GoalLike, today: string) {
  const remaining = Number(goal.target_amount) - Number(goal.saved_amount);
  if (remaining <= 0) return 0;
  if (!goal.target_date) return null;
  if (goal.target_date < today) return remaining;
  return Math.ceil((remaining / monthsToSave(today, goal.target_date)) * 100) / 100;
}

const hijri = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", {
  month: "numeric",
  day: "numeric",
  timeZone: "UTC",
});

/** Prochaine date grégorienne d'un jour du calendrier hégirien (à un jour près selon l'observation de la lune). */
export function nextHijriDate(hijriMonth: number, hijriDay: number, from: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  for (let i = 0; i < 400; i++) {
    const date = new Date(start + i * 86_400_000);
    const parts = Object.fromEntries(hijri.formatToParts(date).map((p) => [p.type, p.value]));
    if (Number(parts.month) === hijriMonth && Number(parts.day) === hijriDay) {
      return date.toISOString().slice(0, 10);
    }
  }
  return null;
}

function nextYearly(month: number, day: number, today: string) {
  const year = Number(today.slice(0, 4));
  const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return candidate > today ? candidate : `${year + 1}${candidate.slice(4)}`;
}

/** Occasions qui pèsent sur le budget des familles marocaines, avec leur prochaine date. */
export function seasonalOccasions(today: string): { kind: Exclude<GoalKind, "custom">; date: string | null }[] {
  return [
    { kind: "aid_adha", date: nextHijriDate(12, 10, today) },
    { kind: "ramadan", date: nextHijriDate(9, 1, today) },
    { kind: "rentree", date: nextYearly(9, 1, today) },
    { kind: "summer", date: nextYearly(7, 15, today) },
  ];
}

// ---------------------------------------------------------------------------
// Daret
// ---------------------------------------------------------------------------
export type DaretLike = {
  members: number;
  my_turn: number;
  start_month: string;
  last_paid_month: string | null;
  received: boolean;
  contribution: number | string;
};

export function daretStatus(d: DaretLike, today: string) {
  const thisMonth = monthStart(today);
  const round = monthIndex(today) - monthIndex(d.start_month) + 1;
  const notStarted = round < 1;
  const finished = round > d.members;
  const payoutMonth = addMonths(d.start_month, d.my_turn - 1);
  return {
    round,
    notStarted,
    finished,
    payoutMonth,
    pot: Number(d.contribution) * d.members,
    paidThisMonth: d.last_paid_month === thisMonth,
    mustPayThisMonth: !notStarted && !finished && d.last_paid_month !== thisMonth,
    myTurnNow: round === d.my_turn && !d.received,
  };
}

// ---------------------------------------------------------------------------
// Dettes
// ---------------------------------------------------------------------------
export function debtRemaining(debt: { amount: number | string; paid: number | string }) {
  return Math.max(0, Number(debt.amount) - Number(debt.paid));
}
