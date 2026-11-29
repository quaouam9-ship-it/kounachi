import { ActionForm } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES, formatMoney } from "@/lib/format";
import { createAccount, createTransaction, deleteTransaction } from "./actions";

const ACCOUNT_TYPES: Record<string, string> = {
  checking: "Compte courant",
  savings: "Épargne",
  credit: "Carte de crédit",
  cash: "Espèces",
  investment: "Investissement",
  other: "Autre",
};

export default async function DashboardPage() {
  const { supabase, user } = await requireUser();

  // Le filtre user_id est redondant avec la RLS : défense en profondeur.
  const [{ data: settings }, { data: accounts }, { data: categories }, { data: transactions }, { data: allTx }] =
    await Promise.all([
      supabase.from("user_settings").select("currency, locale").eq("user_id", user.id).single(),
      supabase
        .from("accounts")
        .select("id, name, type, currency, opening_balance")
        .eq("user_id", user.id)
        .eq("archived", false)
        .order("created_at"),
      supabase.from("categories").select("id, name, kind").eq("user_id", user.id).order("name"),
      supabase
        .from("transactions")
        .select("id, account_id, kind, amount, occurred_on, description, categories(name)")
        .eq("user_id", user.id)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(50),
      supabase.from("transactions").select("account_id, kind, amount").eq("user_id", user.id),
    ]);

  const defaultCurrency = settings?.currency ?? "EUR";
  const locale = settings?.locale ?? "fr-FR";

  // Solde de chaque compte, dans SA devise.
  const balances = new Map<string, number>();
  for (const a of accounts ?? []) balances.set(a.id, Number(a.opening_balance));
  for (const t of allTx ?? []) {
    if (!balances.has(t.account_id)) continue; // compte archivé
    const sign = t.kind === "income" ? 1 : -1;
    balances.set(t.account_id, balances.get(t.account_id)! + sign * Number(t.amount));
  }

  // Totaux PAR DEVISE : on n'additionne jamais des euros et des dirhams.
  const totals = new Map<string, number>();
  for (const a of accounts ?? []) {
    totals.set(a.currency, (totals.get(a.currency) ?? 0) + (balances.get(a.id) ?? 0));
  }
  if (totals.size === 0) totals.set(defaultCurrency, 0);
  const sortedTotals = [...totals.entries()].sort(([a], [b]) =>
    a === defaultCurrency ? -1 : b === defaultCurrency ? 1 : a.localeCompare(b),
  );

  const accountById = new Map((accounts ?? []).map((a) => [a.id, a]));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <section className="card">
        <h2>Solde total</h2>
        {sortedTotals.map(([currency, amount]) => (
          <p key={currency} style={{ fontSize: 28, margin: 0, fontWeight: 700 }}>
            {formatMoney(amount, currency, locale)}
          </p>
        ))}
        {sortedTotals.length > 1 && (
          <p className="muted">Un total par devise : les montants ne sont pas convertis.</p>
        )}
      </section>

      <div className="grid">
        <section className="card">
          <h2>Mes comptes</h2>
          {accounts?.length ? (
            <table>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {a.name}
                      <div className="muted">{ACCOUNT_TYPES[a.type] ?? a.type} · {a.currency}</div>
                    </td>
                    <td className="num">{formatMoney(balances.get(a.id) ?? 0, a.currency, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Aucun compte pour l'instant.</p>
          )}
          <details style={{ marginTop: 12 }}>
            <summary>Ajouter un compte</summary>
            <ActionForm action={createAccount} style={{ marginTop: 10 }}>
              <label>Nom<input name="name" required maxLength={80} /></label>
              <label>
                Type
                <select name="type" defaultValue="checking">
                  {Object.entries(ACCOUNT_TYPES).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </label>
              <label>
                Devise
                <select name="currency" defaultValue={defaultCurrency}>
                  {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>
                Solde initial
                <input name="opening_balance" type="number" step="0.01" defaultValue="0" inputMode="decimal" />
              </label>
              <button type="submit">Créer</button>
            </ActionForm>
          </details>
        </section>

        <section className="card">
          <h2>Nouvelle transaction</h2>
          {accounts?.length ? (
            <ActionForm action={createTransaction}>
              <label>
                Type
                <select name="kind" defaultValue="expense">
                  <option value="expense">Dépense</option>
                  <option value="income">Revenu</option>
                </select>
              </label>
              <label>
                Montant (dans la devise du compte)
                <input name="amount" type="number" step="0.01" min="0.01" required inputMode="decimal" />
              </label>
              <label>
                Compte
                <select name="account_id" required>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                  ))}
                </select>
              </label>
              <label>
                Catégorie
                <select name="category_id" defaultValue="">
                  <option value="">—</option>
                  {categories?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.kind === "income" ? "revenu" : "dépense"})
                    </option>
                  ))}
                </select>
              </label>
              <label>Date<input name="occurred_on" type="date" defaultValue={today} required /></label>
              <label>Description<input name="description" maxLength={200} /></label>
              <button type="submit">Enregistrer</button>
            </ActionForm>
          ) : (
            <p className="muted">Créez d'abord un compte.</p>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Dernières transactions</h2>
        {transactions?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th><th>Description</th><th>Compte</th>
                  <th className="num">Montant</th><th />
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => {
                  const cat = (t.categories as unknown as { name: string } | null)?.name;
                  const account = accountById.get(t.account_id);
                  return (
                    <tr key={t.id}>
                      <td>{t.occurred_on}</td>
                      <td>
                        {t.description || "—"}
                        {cat && <div className="muted">{cat}</div>}
                      </td>
                      <td>{account?.name ?? "Compte archivé"}</td>
                      <td className={`num ${t.kind}`}>
                        {t.kind === "income" ? "+" : "−"}
                        {formatMoney(t.amount, account?.currency ?? defaultCurrency, locale)}
                      </td>
                      <td className="num">
                        <ActionForm action={deleteTransaction} className="">
                          <input type="hidden" name="id" value={t.id} />
                          <button type="submit" className="secondary" aria-label="Supprimer">✕</button>
                        </ActionForm>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Aucune transaction.</p>
        )}
      </section>
    </>
  );
}
