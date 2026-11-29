// Lot I : prêts empruntés (« je dois ») et accordés (« on me doit »).
// La table debts (lot E) porte le montant, le remboursé tenu par la base
// (remboursements reliés), le reste dû et le statut dérivés. Ce module calcule
// l'affichage : pastille, jauge, échéance, mensualités dues ce mois-ci,
// chronologie des versements.

export type LoanStatus = "active" | "paid_off" | "archived";
export type LoanPill = "active" | "partial" | "paid_off" | "archived";

export type Loan = {
  id: string;
  person: string;
  direction: "i_owe" | "owed_to_me";
  amount: number | string;
  paid: number | string;
  status?: LoanStatus;
  closed_at?: string | null;
  monthly_installment?: number | string | null;
  due_day?: number | null;
};

export type Repayment = {
  id: string;
  debt_id: string;
  amount: number | string;
  occurred_on: string;
  account_id: string;
};

/** Reste dû, déjà remboursé, % et pastille (En cours, Partiel, Soldé, Archivé). */
export function loanState(d: Loan) {
  const amount = Number(d.amount);
  const paid = Math.min(amount, Number(d.paid));
  const remaining = Math.max(0, Math.round((amount - paid) * 100) / 100);
  const pct = amount > 0 ? Math.min(100, Math.round((paid / amount) * 100)) : 0;
  const status: LoanStatus = d.status ?? (d.closed_at ? "archived" : remaining === 0 ? "paid_off" : "active");
  const pill: LoanPill = status === "active" && paid > 0 ? "partial" : status;
  return { paid, remaining, pct, status, pill };
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Prochaine échéance (jour 1–31, ramené au dernier jour des mois courts). */
export function nextDueDate(dueDay: number, today: string) {
  const [y, m, d] = today.split("-").map(Number);
  const iso = (yy: number, mm: number) => {
    const day = Math.min(dueDay, daysInMonth(yy, mm));
    return `${yy}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };
  if (Math.min(dueDay, daysInMonth(y, m)) >= d) return iso(y, m);
  return m === 12 ? iso(y + 1, 1) : iso(y, m + 1);
}

/**
 * Mensualités d'emprunts encore dues ce mois-ci : pour chaque emprunt en cours
 * avec une mensualité, ce qui manque après les remboursements reliés du mois
 * (sans dépasser le reste dû). Ce sont des charges récurrentes connues.
 */
export function installmentsDue(loans: Loan[], repayments: Repayment[], today: string) {
  const month = today.slice(0, 7);
  const items = loans
    .filter((l) => l.direction === "i_owe" && Number(l.monthly_installment ?? 0) > 0)
    .map((l) => {
      const state = loanState(l);
      if (state.status !== "active") return null;
      const paidThisMonth = repayments
        .filter((r) => r.debt_id === l.id && r.occurred_on.startsWith(month))
        .reduce((s, r) => s + Number(r.amount), 0);
      const due = Math.min(state.remaining, Math.max(0, Number(l.monthly_installment) - paidThisMonth));
      return due > 0 ? { id: l.id, person: l.person, due: Math.round(due * 100) / 100 } : null;
    })
    .filter((x): x is { id: string; person: string; due: number } => x !== null);
  return { items, count: items.length, total: Math.round(items.reduce((s, i) => s + i.due, 0) * 100) / 100 };
}

/**
 * Chronologie des versements d'un prêt : remboursements reliés (plus récents
 * d'abord) et part notée « hors compte » (remboursé − somme des reliés).
 */
export function repaymentTimeline(d: Loan, repayments: Repayment[]) {
  const linked = repayments
    .filter((r) => r.debt_id === d.id)
    .sort((a, b) => (a.occurred_on < b.occurred_on ? 1 : a.occurred_on > b.occurred_on ? -1 : 0));
  const linkedTotal = linked.reduce((s, r) => s + Number(r.amount), 0);
  const offAccount = Math.max(0, Math.round((Number(d.paid) - linkedTotal) * 100) / 100);
  return { linked, offAccount };
}
