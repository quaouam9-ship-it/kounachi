import { ActionForm } from "@/components/action-form";
import {
  IconArrowDown,
  IconArrowUp,
  IconBank,
  IconCard,
  IconCash,
  IconChart,
  IconCircleUsers,
  IconList,
  IconPhone,
  IconPiggy,
  IconPlus,
  IconWallet,
  IconX,
} from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { CURRENCIES, DEFAULT_CURRENCY, formatMoney, localDate, localHour } from "@/lib/format";
import { createAccount, createTransaction, deleteTransaction } from "./actions";

const ACCOUNT_TYPES: Record<string, { label: string; Icon: typeof IconBank; tone: string }> = {
  checking: { label: "Compte courant", Icon: IconBank, tone: "" },
  savings: { label: "Épargne", Icon: IconPiggy, tone: "gold" },
  credit: { label: "Carte de crédit", Icon: IconCard, tone: "expense" },
  cash: { label: "Espèces", Icon: IconCash, tone: "income" },
  investment: { label: "Investissement", Icon: IconChart, tone: "ai" },
  mobile_wallet: { label: "Wallet mobile", Icon: IconPhone, tone: "" },
  daret: { label: "Daret (tontine)", Icon: IconCircleUsers, tone: "gold" },
  other: { label: "Autre", Icon: IconWallet, tone: "" },
};

// Couleurs douces pour distinguer les catégories d'un coup d'œil.
const CATEGORY_TONES = [
  ["#eef0ff", "#4f46e5"],
  ["#e3f8f0", "#059669"],
  ["#fff4de", "#d97706"],
  ["#f3ecff", "#7c3aed"],
  ["#e0f2fe", "#0284c7"],
  ["#fdecee", "#e5484d"],
  ["#fce7f3", "#db2777"],
  ["#ecfccb", "#65a30d"],
];
function toneFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_TONES[h % CATEGORY_TONES.length];
}

function greeting() {
  const hour = localHour();
  return hour < 5 || hour >= 18 ? "Bonsoir" : "Bonjour";
}

export default async function DashboardPage() {
  const { supabase, user } = await requireUser();

  // Le filtre user_id est redondant avec la RLS : défense en profondeur.
  const [
    { data: profile },
    { data: settings },
    { data: accounts },
    { data: categories },
    { data: transactions },
    { data: allTx },
  ] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle(),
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
    supabase.from("transactions").select("account_id, kind, amount, occurred_on").eq("user_id", user.id),
  ]);

  const defaultCurrency = settings?.currency ?? DEFAULT_CURRENCY;
  const locale = settings?.locale ?? "fr-FR";
  const name = profile?.display_name || user.email?.split("@")[0] || "";

  // Solde de chaque compte, dans SA devise.
  const accountById = new Map((accounts ?? []).map((a) => [a.id, a]));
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
  const [mainCurrency, mainTotal] = sortedTotals[0];

  // Ce mois-ci, dans la devise principale affichée.
  const today = localDate();
  const yesterday = localDate(-1);
  const month = today.slice(0, 7);
  let monthIncome = 0;
  let monthExpense = 0;
  for (const t of allTx ?? []) {
    const account = accountById.get(t.account_id);
    if (!account || account.currency !== mainCurrency || !t.occurred_on.startsWith(month)) continue;
    if (t.kind === "income") monthIncome += Number(t.amount);
    else monthExpense += Number(t.amount);
  }
  const savingsRate = monthIncome > 0 ? Math.round(((monthIncome - monthExpense) / monthIncome) * 100) : null;
  const monthName = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-15T00:00:00Z`));

  // Transactions regroupées par jour.
  const dayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const dayLabel = (d: string) =>
    d === today ? "Aujourd'hui" : d === yesterday ? "Hier" : dayFormat.format(new Date(`${d}T00:00:00Z`));
  const groups: { day: string; items: NonNullable<typeof transactions> }[] = [];
  for (const t of transactions ?? []) {
    const last = groups.at(-1);
    if (last && last.day === t.occurred_on) last.items.push(t);
    else groups.push({ day: t.occurred_on, items: [t] });
  }

  return (
    <>
      <section className="hero">
        <p className="greeting">{greeting()}, {name}</p>
        <p className="label">Solde total</p>
        <p className="amount">{formatMoney(mainTotal, mainCurrency, locale)}</p>
        {sortedTotals.slice(1).map(([currency, amount]) => (
          <p key={currency} className="amount secondary-amount">{formatMoney(amount, currency, locale)}</p>
        ))}
        {sortedTotals.length > 1 && (
          <p className="hero-note">Un total par devise : les montants ne sont pas convertis.</p>
        )}

        <div className="hero-stats">
          <div className="hero-stat up">
            <span><IconArrowDown /> Revenus · {monthName}</span>
            <strong>+{formatMoney(monthIncome, mainCurrency, locale)}</strong>
          </div>
          <div className="hero-stat down">
            <span><IconArrowUp /> Dépenses · {monthName}</span>
            <strong>−{formatMoney(monthExpense, mainCurrency, locale)}</strong>
          </div>
          <div className="hero-stat save">
            <span><IconPiggy /> Taux d'épargne</span>
            <strong>{savingsRate === null ? "—" : `${savingsRate} %`}</strong>
            <div className="meter" aria-hidden="true">
              <i style={{ width: `${Math.max(0, Math.min(100, savingsRate ?? 0))}%` }} />
            </div>
          </div>
        </div>
      </section>

      <div className="grid">
        <section className="card">
          <div className="card-head">
            <h2><span className="chip-icon"><IconWallet /></span>Mes comptes</h2>
            <span className="badge">{accounts?.length ?? 0}</span>
          </div>
          {accounts?.length ? (
            <div className="account-list">
              {accounts.map((a) => {
                const t = ACCOUNT_TYPES[a.type] ?? ACCOUNT_TYPES.other;
                const bal = balances.get(a.id) ?? 0;
                return (
                  <div className="account" key={a.id}>
                    <span className={`chip-icon ${t.tone}`}><t.Icon /></span>
                    <div className="account-info">
                      <strong>{a.name}</strong>
                      <span>{t.label} · {a.currency}</span>
                    </div>
                    <span className={`account-balance ${bal < 0 ? "neg" : ""}`}>
                      {formatMoney(bal, a.currency, locale)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <span className="chip-icon"><IconWallet /></span>
              <p><strong>Aucun compte pour l'instant</strong></p>
              <p>Ajoutez votre premier compte pour commencer.</p>
            </div>
          )}
          <details className="reveal" open={!accounts?.length}>
            <summary><IconPlus /> Ajouter un compte</summary>
            <ActionForm action={createAccount}>
              <label>Nom<input name="name" required maxLength={80} placeholder="Ex. : CIH, Attijariwafa, Daret du quartier" /></label>
              <div className="row-2">
                <label>
                  Type
                  <select name="type" defaultValue="checking">
                    {Object.entries(ACCOUNT_TYPES).map(([v, { label }]) => (
                      <option key={v} value={v}>{label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Devise
                  <select name="currency" defaultValue={defaultCurrency}>
                    {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
              </div>
              <label>
                Solde initial
                <input name="opening_balance" type="number" step="0.01" defaultValue="0" inputMode="decimal" />
              </label>
              <button type="submit"><IconPlus /> Créer le compte</button>
            </ActionForm>
          </details>
        </section>

        <section className="card">
          <div className="card-head">
            <h2><span className="chip-icon income"><IconPlus /></span>Nouvelle transaction</h2>
          </div>
          {accounts?.length ? (
            <ActionForm action={createTransaction}>
              <div className="segmented" role="radiogroup" aria-label="Type">
                <input type="radio" id="kind-expense" name="kind" value="expense" defaultChecked />
                <label htmlFor="kind-expense" className="seg-expense"><IconArrowUp /> Dépense</label>
                <input type="radio" id="kind-income" name="kind" value="income" />
                <label htmlFor="kind-income" className="seg-income"><IconArrowDown /> Revenu</label>
              </div>
              <div className="row-2">
                <label>
                  Montant
                  <input name="amount" type="number" step="0.01" min="0.01" required inputMode="decimal" placeholder="0,00" />
                </label>
                <label>Date<input name="occurred_on" type="date" defaultValue={today} required /></label>
              </div>
              <div className="row-2">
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
              </div>
              <label>Description<input name="description" maxLength={200} placeholder="Ex. : Courses chez le hanout" /></label>
              <button type="submit">Enregistrer</button>
            </ActionForm>
          ) : (
            <div className="empty">
              <span className="chip-icon income"><IconPlus /></span>
              <p>Créez d'abord un compte pour saisir vos dépenses et revenus.</p>
            </div>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <div className="card-head">
          <h2><span className="chip-icon ai"><IconList /></span>Dernières transactions</h2>
        </div>
        {groups.length ? (
          <ul className="tx-list">
            {groups.map((g) => (
              <li key={g.day}>
                <div className="tx-day">{dayLabel(g.day)}</div>
                <ul className="tx-list">
                  {g.items.map((t) => {
                    const cat = (t.categories as unknown as { name: string } | null)?.name;
                    const account = accountById.get(t.account_id);
                    const title = t.description || cat || (t.kind === "income" ? "Revenu" : "Dépense");
                    const [bg, fg] = toneFor(cat ?? title);
                    return (
                      <li className="tx" key={t.id}>
                        <span className="tx-avatar" style={{ background: bg, color: fg }} aria-hidden="true">
                          {(cat ?? title).slice(0, 1).toUpperCase()}
                        </span>
                        <div className="tx-main">
                          <strong>{title}</strong>
                          <span>{[cat, account?.name ?? "Compte archivé"].filter(Boolean).join(" · ")}</span>
                        </div>
                        <span className={`tx-amount ${t.kind}`}>
                          {t.kind === "income" ? "+" : "−"}
                          {formatMoney(t.amount, account?.currency ?? defaultCurrency, locale)}
                        </span>
                        <ActionForm action={deleteTransaction} className="">
                          <input type="hidden" name="id" value={t.id} />
                          <button type="submit" className="tx-del" aria-label="Supprimer" title="Supprimer">
                            <IconX />
                          </button>
                        </ActionForm>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty">
            <span className="chip-icon ai"><IconList /></span>
            <p><strong>Aucune transaction</strong></p>
            <p>Vos dépenses et revenus apparaîtront ici.</p>
          </div>
        )}
      </section>
    </>
  );
}
