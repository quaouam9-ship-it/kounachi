import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import {
  IconArrowDown,
  IconArrowUp,
  IconBank,
  IconBell,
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
import { daretStatus, daysBetween, daysLeftInMonth, debtRemaining, monthlyNeeded } from "@/lib/planning";
import { getDict, getLang } from "@/lib/i18n/server";
import { createAccount, deleteTransaction } from "./actions";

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
    { data: goals },
    { data: darets },
    { data: debts },
    { data: transactions },
    { data: allTx },
  ] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle(),
    supabase.from("user_settings").select("currency, preferences").eq("user_id", user.id).single(),
    supabase
      .from("accounts")
      .select("id, name, type, currency, opening_balance")
      .eq("user_id", user.id)
      .eq("archived", false)
      .order("created_at"),
    supabase.from("goals").select("name, target_amount, saved_amount, target_date").eq("user_id", user.id),
    supabase
      .from("darets")
      .select("name, contribution, members, my_turn, start_month, last_paid_month, received")
      .eq("user_id", user.id),
    supabase.from("debts").select("person, direction, amount, paid, due_date").eq("user_id", user.id),
    supabase
      .from("transactions")
      .select("id, account_id, kind, amount, occurred_on, description, categories(name, key)")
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

  // Reste à dépenser : argent réellement reçu ce mois − dépenses − ce qui est
  // prévu (épargne des objectifs + cotisations de daret pas encore payées).
  // Basé sur les revenus réels : adapté aux revenus irréguliers.
  const sameCurrency = mainCurrency === defaultCurrency;
  const goalSavings = sameCurrency
    ? (goals ?? []).reduce((s, g) => s + (g.target_date ? (monthlyNeeded(g, today) ?? 0) : 0), 0)
    : 0;
  const daretDue = sameCurrency
    ? (darets ?? []).reduce((s, d) => s + (daretStatus(d, today).mustPayThisMonth ? Number(d.contribution) : 0), 0)
    : 0;
  const planned = goalSavings + daretDue;
  const leftToSpend = monthIncome - monthExpense - planned;
  const daysLeft = daysLeftInMonth(today);
  const money = (n: number) => formatMoney(n, mainCurrency, locale);

  // Rappels doux (désactivables dans les paramètres), 4 au maximum.
  const prefs = (settings?.preferences ?? {}) as { reminders?: boolean };
  const reminders: string[] = [];
  if (prefs.reminders !== false) {
    const lastEntry = transactions?.[0]?.occurred_on;
    if (!lastEntry) reminders.push(t.plan.noEntryEver);
    else if (daysBetween(lastEntry, today) >= 3) reminders.push(fmt(t.plan.noEntry, { days: daysBetween(lastEntry, today) }));
    for (const d of darets ?? []) {
      const s = daretStatus(d, today);
      if (s.myTurnNow) reminders.push(fmt(t.plan.daretTurn, { name: d.name }));
      else if (s.mustPayThisMonth) reminders.push(fmt(t.plan.daretDue, { name: d.name, amount: formatMoney(d.contribution, defaultCurrency, locale) }));
    }
    for (const g of goals ?? []) {
      const missing = Number(g.target_amount) - Number(g.saved_amount);
      if (!g.target_date || missing <= 0 || g.target_date < today) continue;
      const days = daysBetween(today, g.target_date);
      if (days <= 60) reminders.push(fmt(t.plan.goalSoon, { days, name: g.name, amount: formatMoney(missing, defaultCurrency, locale) }));
    }
    const shortDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" });
    for (const d of debts ?? []) {
      const rest = debtRemaining(d);
      if (!rest || !d.due_date) continue;
      const days = daysBetween(today, d.due_date);
      const vars = { person: d.person, amount: formatMoney(rest, defaultCurrency, locale), date: shortDate.format(new Date(`${d.due_date}T00:00:00Z`)) };
      if (d.direction === "i_owe" && days < 0) reminders.push(fmt(t.plan.debtOverdue, vars));
      else if (d.direction === "i_owe" && days <= 7) reminders.push(fmt(t.plan.debtDue, vars));
      else if (d.direction === "owed_to_me" && days <= 7) reminders.push(fmt(t.plan.owedDue, vars));
    }
  }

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

        <div className="stack-col">
          <section className="card left-card">
            <p className="field-label">{t.plan.leftToSpend}</p>
            {monthIncome > 0 ? (
              <>
                <p className={`left-amount ${leftToSpend < 0 ? "neg" : ""}`}>{money(Math.max(0, leftToSpend))}</p>
                {leftToSpend >= 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    {fmt(t.plan.perDay, { amount: money(leftToSpend / daysLeft), days: daysLeft })}
                  </p>
                ) : (
                  <p className="notice soft" style={{ marginTop: 6 }}>{fmt(t.plan.overspent, { amount: money(-leftToSpend) })}</p>
                )}
                <p className="muted small" style={{ margin: "10px 0 0" }}>
                  {fmt(t.plan.breakdown, { income: money(monthIncome), expense: money(monthExpense), planned: money(planned) })}
                </p>
              </>
            ) : (
              <p className="muted" style={{ margin: "6px 0 0" }}>{t.plan.noIncomeYet}</p>
            )}
            <Link href="/add" className="btn btn-block" style={{ marginTop: 14 }}>
              <IconPlus /> {t.nav.add}
            </Link>
          </section>

          {reminders.length > 0 && (
            <section className="card reminders">
              <h2><span className="chip-icon gold"><IconBell /></span>{t.plan.remindersTitle}</h2>
              <ul>
                {reminders.slice(0, 4).map((r) => <li key={r} dir="auto">{r}</li>)}
              </ul>
            </section>
          )}
        </div>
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
                    const catRow = tx.categories as unknown as { name: string; key: string | null } | null;
                    const rawCat = catRow?.name;
                    const cat = catRow ? categoryName(t, catRow.name, catRow.key) : undefined;
                    const account = accountById.get(tx.account_id);
                    const title = tx.description || cat || (tx.kind === "income" ? t.dashboard.income : t.dashboard.expense);
                    const [bg, fg] = toneFor(rawCat ?? title);
                    return (
                      <li className="tx" key={tx.id}>
                        <span className="tx-avatar" style={{ background: bg, color: fg }} aria-hidden="true">
                          {(cat ?? title).slice(0, 1).toUpperCase()}
                        </span>
                        <Link
                          href={`/add?edit=${tx.id}`}
                          className="tx-main"
                          title={t.quickAdd.editHint}
                        >
                          <strong dir="auto">{title}</strong>
                          <span>{[cat, account?.name ?? t.dashboard.archivedAccount].filter(Boolean).join(" · ")}</span>
                        </Link>
                        <span className={`tx-amount ${tx.kind}`}>
                          {formatMoney(tx.amount, account?.currency ?? defaultCurrency, locale, tx.kind === "income" ? "+" : "−")}
                        </span>
                        <ActionForm action={deleteTransaction} className="">
                          <input type="hidden" name="id" value={tx.id} />
                          <ConfirmButton
                            className="tx-del"
                            label={t.common.delete}
                            message={fmt(t.confirm.transaction, {
                              name: title,
                              amount: formatMoney(tx.amount, account?.currency ?? defaultCurrency, locale),
                            })}
                          >
                            <IconX />
                          </ConfirmButton>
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