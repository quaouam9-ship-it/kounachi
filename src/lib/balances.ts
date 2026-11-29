/** Solde de chaque compte, dans SA devise : solde initial + revenus − dépenses. */
export function accountBalances(
  accounts: { id: string; opening_balance: number | string }[],
  transactions: { account_id: string; kind: string; amount: number | string }[],
) {
  const balances = new Map<string, number>();
  for (const a of accounts) balances.set(a.id, Number(a.opening_balance));
  for (const t of transactions) {
    if (!balances.has(t.account_id)) continue;
    const sign = t.kind === "income" ? 1 : -1;
    balances.set(t.account_id, Math.round((balances.get(t.account_id)! + sign * Number(t.amount)) * 100) / 100);
  }
  return balances;
}

/** Totaux PAR DEVISE (on n'additionne jamais des euros et des dirhams). */
export function totalsByCurrency(accounts: { id: string; currency: string }[], balances: Map<string, number>) {
  const totals = new Map<string, number>();
  for (const a of accounts) totals.set(a.currency, (totals.get(a.currency) ?? 0) + (balances.get(a.id) ?? 0));
  return totals;
}
