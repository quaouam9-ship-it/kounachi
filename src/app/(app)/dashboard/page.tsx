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
import { categoryName, fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { createAccount, createTransaction, deleteTransaction } from "./actions";

const ACCOUNT_TYPES: Record<string, { Icon: typeof IconBank; tone: string }> = {
  checking: { Icon: IconBank, tone: "" },
  savings: { Icon: IconPiggy, tone: "gold" },
  credit: { Icon: IconCard, tone: "expense" },
  cash: { Icon: IconCash, tone: "income" },
  investment: { Icon: IconChart, tone: "ai" },
  mobile_wallet: { Icon: IconPhone, tone: "" },
  daret: { Icon: IconCircleUsers, tone: "gold" },
  other: { Icon: IconWallet, tone: "" },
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

export default async function DashboardPage() {
  const { supabase, user } = await requireUser();
  const [lang, t] = await Promise.all([getLang(), getDict()]);
  const locale = intlLocale(lang);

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
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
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
  const name = profile?.display_name || user.email?.split("@")[0] || "";
  const hour = localHour();
  const greeting = hour < 5 || hour >= 18 ? t.dashboard.evening : t.dashboard.morning;

  // Solde de chaque compte, dans SA devise.
  const accountById = new Map((accounts ?? []).map((a) => [a.id, a]));
  const balances = new Map<string, number>();
  for (const a of accounts ?? []) balances.set(a.id, Number(a.opening_balance));
  for (const tx of allTx ?? []) {
    if (!balances.has(tx.account_id)) continue; // compte archivé
    const sign = tx.kind === "income" ? 1 : -1;
    balances.set(tx.account_id, balances.get(tx.account_id)! + sign * Number(tx.amount));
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

  // Ce mois-ci (heure marocaine), dans la devise principale affichée.
  const today = localDate();
  const yesterday = localDate(-1);
  const month = today.slice(0, 7);
  let monthIncome = 0;
  let monthExpense = 0;
  for (const tx of allTx ?? []) {
    const account = accountById.get(tx.account_id);
    if (!account || account.currency !== mainCurrency || !tx.occurred_on.startsWith(month)) continue;
    if (tx.kind === "income") monthIncome += Number(tx.amount);
    else monthExpense += Number(tx.amount);
  }
  const savingsRate = monthIncome > 0 ? Math.round(((monthIncome - monthExpense) / monthIncome) * 100) : null;
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-15T00:00:00Z`),
  );

  // Transactions regroupées par jour.
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const dayLabel = (d: string) =>
    d === today ? t.dashboard.today : d === yesterday ? t.dashboard.yesterday : dayFormat.format(new Date(`${d}T00:00:00Z`));
  const groups: { day: string; items: NonNullable<typeof transactions> }[] = [];
  for (const tx of transactions ?? []) {
    const last = groups.at(-1);
    if (last && last.day === tx.occurred_on) last.items.push(tx);
    else groups.push({ day: tx.occurred_on, items: [tx] });
  }

  return (
    <>
      <section className="hero">
        <p className="greeting">{greeting}{lang === "ar" ? "، " : ", "}{name}</p>
        <p className="label">{t.dashboard.totalBalance}</p>
        <p className="amount">{formatMoney(mainTotal, mainCurrency, locale)}</p>
        {sortedTotals.slice(1).map(([currency, amount]) => (
          <p key={currency} className="amount secondary-amount">{formatMoney(amount, currency, locale)}</p>
        ))}
        {sortedTotals.length > 1 && <p className="hero-note">{t.dashboard.perCurrencyNote}</p>}

        <div className="hero-stats">
          <div className="hero-stat up">
            <span><IconArrowDown /> {fmt(t.dashboard.monthIncome, { month: monthName })}</span>
            <strong>{formatMoney(monthIncome, mainCurrency, locale, "+")}</strong>
          </div>
          <div className="hero-stat down">
            <span><IconArrowUp /> {fmt(t.dashboard.monthExpense, { month: monthName })}</span>
            <strong>{formatMoney(monthExpense, mainCurrency, locale, "−")}</strong>
          </div>
          <div className="hero-stat save">
            <span><IconPiggy /> {t.dashboard.savingsRate}</span>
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
            <h2><span className="chip-icon"><IconWallet /></span>{t.dashboard.myAccounts}</h2>
            <span className="badge">{accounts?.length ?? 0}</span>
          </div>
          {accounts?.length ? (
            <div className="account-list">
              {accounts.map((a) => {
                const type = ACCOUNT_TYPES[a.type] ?? ACCOUNT_TYPES.other;
                const bal = balances.get(a.id) ?? 0;
                return (
                  <div className="account" key={a.id}>
                    <span className={`chip-icon ${type.tone}`}><type.Icon /></span>
                    <div className="account-info">
                      <strong dir="auto">{a.name}</strong>
                      <span>{t.accountTypes[a.type] ?? a.type} · {a.currency}</span>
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
              <p><strong>{t.dashboard.noAccount}</strong></p>
              <p>{t.dashboard.addFirst}</p>
            </div>
          )}
          <details className="reveal" open={!accounts?.length}>
            <summary><IconPlus /> {t.dashboard.addAccount}</summary>
            <ActionForm action={createAccount}>
              <label>
                {t.dashboard.name}
                <input name="name" required maxLength={80} placeholder={t.dashboard.namePlaceholder} />
              </label>
              <div className="row-2">
                <label>
                  {t.dashboard.type}
                  <select name="type" defaultValue="checking">
                    {Object.keys(ACCOUNT_TYPES).map((v) => (
                      <option key={v} value={v}>{t.accountTypes[v]}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t.dashboard.currency}
                  <select name="currency" defaultValue={defaultCurrency}>
                    {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
              </div>
              <label>
                {t.dashboard.openingBalance}
                <input name="opening_balance" type="number" step="0.01" defaultValue="0" inputMode="decimal" />
              </label>
              <button type="submit"><IconPlus /> {t.dashboard.createAccount}</button>
            </ActionForm>
          </details>
        </section>

        <section className="card">
          <div className="card-head">
            <h2><span className="chip-icon income"><IconPlus /></span>{t.dashboard.newTransaction}</h2>
          </div>
          {accounts?.length ? (
            <ActionForm action={createTransaction}>
              <div className="segmented" role="radiogroup" aria-label={t.dashboard.type}>
                <input type="radio" id="kind-expense" name="kind" value="expense" defaultChecked />
                <label htmlFor="kind-expense" className="seg-expense"><IconArrowUp /> {t.dashboard.expense}</label>
                <input type="radio" id="kind-income" name="kind" value="income" />
                <label htmlFor="kind-income" className="seg-income"><IconArrowDown /> {t.dashboard.income}</label>
              </div>
              <div className="row-2">
                <label>
                  {t.dashboard.amount}
                  <input name="amount" type="number" step="0.01" min="0.01" required inputMode="decimal" placeholder="0,00" />
                </label>
                <label>{t.dashboard.date}<input name="occurred_on" type="date" defaultValue={today} required /></label>
              </div>
              <div className="row-2">
                <label>
                  {t.dashboard.account}
                  <select name="account_id" required>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t.dashboard.category}
                  <select name="category_id" defaultValue="">
                    <option value="">—</option>
                    {categories?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {categoryName(t, c.name)} ({c.kind === "income" ? t.dashboard.incomeLower : t.dashboard.expenseLower})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                {t.dashboard.description}
                <input name="description" maxLength={200} placeholder={t.dashboard.descriptionPlaceholder} />
              </label>
              <button type="submit">{t.common.save}</button>
            </ActionForm>
          ) : (
            <div className="empty">
              <span className="chip-icon income"><IconPlus /></span>
              <p>{t.dashboard.createAccountFirst}</p>
            </div>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 20 }}>
        <div className="card-head">
          <h2><span className="chip-icon ai"><IconList /></span>{t.dashboard.latest}</h2>
        </div>
        {groups.length ? (
          <ul className="tx-list">
            {groups.map((g) => (
              <li key={g.day}>
                <div className="tx-day">{dayLabel(g.day)}</div>
                <ul className="tx-list">
                  {g.items.map((tx) => {
                    const rawCat = (tx.categories as unknown as { name: string } | null)?.name;
                    const cat = rawCat ? categoryName(t, rawCat) : undefined;
                    const account = accountById.get(tx.account_id);
                    const title = tx.description || cat || (tx.kind === "income" ? t.dashboard.income : t.dashboard.expense);
                    const [bg, fg] = toneFor(rawCat ?? title);
                    return (
                      <li className="tx" key={tx.id}>
                        <span className="tx-avatar" style={{ background: bg, color: fg }} aria-hidden="true">
                          {(cat ?? title).slice(0, 1).toUpperCase()}
                        </span>
                        <div className="tx-main">
                          <strong dir="auto">{title}</strong>
                          <span>{[cat, account?.name ?? t.dashboard.archivedAccount].filter(Boolean).join(" · ")}</span>
                        </div>
                        <span className={`tx-amount ${tx.kind}`}>
                          {formatMoney(tx.amount, account?.currency ?? defaultCurrency, locale, tx.kind === "income" ? "+" : "−")}
                        </span>
                        <ActionForm action={deleteTransaction} className="">
                          <input type="hidden" name="id" value={tx.id} />
                          <button type="submit" className="tx-del" aria-label={t.common.delete} title={t.common.delete}>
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
            <p><strong>{t.dashboard.noTransactions}</strong></p>
            <p>{t.dashboard.noTransactionsHint}</p>
          </div>
        )}
      </section>
    </>
  );
}
