import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { AccountCreateForm } from "@/components/account-create-form";
import { AccountIcon } from "@/components/account-style";
import { IconArrowDown, IconArrowUp, IconBell, IconList, IconPiggy, IconPlus, IconWallet, IconX } from "@/components/icons";
import { accountBalances, totalsByCurrency } from "@/lib/balances";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate, localHour } from "@/lib/format";
import { categoryName, fmt, intlLocale } from "@/lib/i18n/dict";
import { daretStatus, daysBetween, daysLeftInMonth, debtRemaining, monthlyNeeded } from "@/lib/planning";
import { getDict, getLang } from "@/lib/i18n/server";
import { deleteTransaction } from "./actions";
import { BankInbox, type PendingBankNotification } from "./bank-inbox";
import { SpendingCard, type CategorySpending } from "./spending-card";
import { detectRecurring, perDayAfterRecurring, unpaidRecurring } from "@/lib/spending-insights";
import { installmentsDue, type Repayment } from "@/lib/loans";


// Couleurs douces pour distinguer les catégories d'un coup d'œil.
// Paires de la charte v1.1 (fond / texte), adaptées au thème clair ou sombre.
const CATEGORY_TONES = [
  ["var(--k-pill-success-bg)", "var(--k-pill-success)"],
  ["var(--k-pill-warning-bg)", "var(--k-pill-warning)"],
  ["var(--k-pill-info-bg)", "var(--k-pill-info)"],
  ["var(--k-pill-danger-bg)", "var(--k-pill-danger)"],
  ["var(--k-sage-100)", "var(--k-on-sage-100)"],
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
      .select("id, name, type, currency, opening_balance, archived")
      .eq("user_id", user.id)
      .order("created_at"),
    // Objectifs et dettes clôturés : exclus du reste à dépenser et des rappels.
    supabase.from("goals").select("name, target_amount, saved_amount, target_date").eq("user_id", user.id).is("closed_at", null),
    supabase
      .from("darets")
      .select("name, contribution, members, my_turn, start_month, last_paid_month, received")
      .eq("user_id", user.id),
    supabase
      .from("debts")
      .select("id, person, direction, amount, paid, due_date, monthly_installment, due_day, status")
      .eq("user_id", user.id)
      .is("closed_at", null),
    supabase
      .from("transactions")
      .select(
        `id, account_id, kind, amount, occurred_on, description, source, transfer_id, categories(name, key),
         goal:goals!transactions_savings_goal_fk(name),
         debt:debts!transactions_debt_fk(person),
         contribution:daret_rounds!transactions_daret_contribution_fk(round_no, darets(name)),
         pot:daret_rounds!transactions_daret_pot_fk(round_no, darets(name))`,
      )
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

  // Solde de chaque compte, dans SA devise. Les comptes archivés ne comptent
  // plus dans le total (annoncé lors de l'archivage) mais restent nommés dans l'historique.
  const allAccounts = accounts ?? [];
  const activeAccounts = allAccounts.filter((a) => !a.archived);
  const archivedAccounts = allAccounts.filter((a) => a.archived);
  const anyAccountById = new Map(allAccounts.map((a) => [a.id, a]));
  const accountCurrency = new Map(activeAccounts.map((a) => [a.id, a.currency]));
  const balances = accountBalances(allAccounts, allTx ?? []);

  // Totaux PAR DEVISE : on n'additionne jamais des euros et des dirhams.
  const totals = totalsByCurrency(activeAccounts, balances);
  const archivedNotCounted = archivedAccounts.filter((a) => (balances.get(a.id) ?? 0) !== 0);
  const archivedTotals = totalsByCurrency(archivedNotCounted, balances);
  if (totals.size === 0) totals.set(defaultCurrency, 0);
  const sortedTotals = [...totals.entries()].sort(([a], [b]) =>
    a === defaultCurrency ? -1 : b === defaultCurrency ? 1 : a.localeCompare(b),
  );
  const [mainCurrency, mainTotal] = sortedTotals[0];

  // Ce mois-ci (heure marocaine), dans la devise principale affichée.
  const today = localDate();
  const yesterday = localDate(-1);
  const month = today.slice(0, 7);
  // Totaux du mois lus dans la vue monthly_flows : les virements internes
  // (retrait GAB → Espèces…) en sont exclus par la base (lot G).
  const { data: flows } = await supabase
    .from("monthly_flows")
    .select("currency, income, expense")
    .eq("user_id", user.id)
    .eq("month", `${month}-01`);
  const flow = (flows ?? []).find((f) => f.currency === mainCurrency);
  const monthIncome = Number(flow?.income ?? 0);
  const monthExpense = Number(flow?.expense ?? 0);

  // Pilotage des dépenses (lot H) : par catégorie, plafonds, charges récurrentes.
  const [py, pm] = month.split("-").map(Number);
  const prevMonth = new Date(Date.UTC(py, pm - 2, 1)).toISOString().slice(0, 7);
  const fourMonthsAgo = new Date(Date.UTC(py, pm - 4, 1)).toISOString().slice(0, 10);
  const [{ data: catSpend }, { data: catBudgets }, { data: catNames }, { data: recentExpenses }, { data: prevFlows }] = await Promise.all([
    supabase
      .from("category_spending_summary")
      .select("month, category_id, currency, spent")
      .eq("user_id", user.id)
      .in("month", [`${month}-01`, `${prevMonth}-01`]),
    supabase.from("category_budgets").select("category_id, monthly_limit").eq("user_id", user.id),
    supabase.from("categories").select("id, name, key").eq("user_id", user.id),
    supabase
      .from("transactions")
      .select("id, amount, occurred_on, category_id, description, transfer_id, debt_id, account_id")
      .eq("user_id", user.id)
      .eq("kind", "expense")
      .gte("occurred_on", fourMonthsAgo),
    supabase.from("monthly_flows").select("currency, expense").eq("user_id", user.id).eq("month", `${prevMonth}-01`),
  ]);
  const catLabel = new Map((catNames ?? []).map((c) => [c.id as string, categoryName(t, c.name, c.key)]));
  const limitOf = new Map((catBudgets ?? []).map((b) => [b.category_id as string, Number(b.monthly_limit)]));
  const spendRows = new Map<string, CategorySpending>();
  for (const r of catSpend ?? []) {
    if (r.currency !== mainCurrency || !r.category_id) continue;
    const row = spendRows.get(r.category_id) ?? {
      id: r.category_id, label: catLabel.get(r.category_id) ?? "", spent: 0, previous: 0, limit: limitOf.get(r.category_id) ?? null,
    };
    if (r.month === `${month}-01`) row.spent += Number(r.spent);
    else row.previous += Number(r.spent);
    spendRows.set(r.category_id, row);
  }
  // Catégories plafonnées sans dépense ce mois-ci : affichées à 0.
  for (const [id, limit] of limitOf) {
    if (!spendRows.has(id)) spendRows.set(id, { id, label: catLabel.get(id) ?? "", spent: 0, previous: 0, limit });
  }
  const previousExpense = Number((prevFlows ?? []).find((f) => f.currency === mainCurrency)?.expense ?? 0);
  // Charges récurrentes connues (même compte de devise principale), pas encore payées ce mois-ci.
  const recurring = detectRecurring(
    (recentExpenses ?? []).filter((e) => accountCurrency.get(e.account_id) === mainCurrency),
    today,
  );
  const recurringExpenses = unpaidRecurring(recurring);
  // Mensualités d'emprunts encore dues ce mois-ci (lot I) : charges récurrentes connues.
  const loanInstallments = installmentsDue(
    (debts ?? []) as Parameters<typeof installmentsDue>[0],
    (recentExpenses ?? []).filter((e) => e.debt_id) as Repayment[],
    today,
  );
  const pendingRecurring = {
    count: recurringExpenses.count + loanInstallments.count,
    total: Math.round((recurringExpenses.total + loanInstallments.total) * 100) / 100,
  };

  // Messages bancaires en attente (carte « À confirmer »).
  const [{ data: pendingBank }, { data: bankSettings }] = await Promise.all([
    supabase
      .from("bank_notifications")
      .select("id, bank_label, operation_kind, amount, currency, occurred_at, merchant_or_ref, account_id, target_account_id")
      .eq("user_id", user.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(8),
    supabase.from("bank_sync_settings").select("enabled, cash_account_id").eq("user_id", user.id).maybeSingle(),
  ]);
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
        <p className="amount"><Money value={mainTotal} currency={mainCurrency} locale={locale} /></p>
        {sortedTotals.slice(1).map(([currency, amount]) => (
          <p key={currency} className="amount secondary-amount"><Money value={amount} currency={currency} locale={locale} /></p>
        ))}
        {sortedTotals.length > 1 && <p className="hero-note">{t.dashboard.perCurrencyNote}</p>}

        <div className="hero-stats">
          <div className="hero-stat up">
            <span><IconArrowDown /> {fmt(t.dashboard.monthIncome, { month: monthName })}</span>
            <strong><Money value={monthIncome} currency={mainCurrency} locale={locale} sign="+" /></strong>
          </div>
          <div className="hero-stat down">
            <span><IconArrowUp /> {fmt(t.dashboard.monthExpense, { month: monthName })}</span>
            <strong><Money value={monthExpense} currency={mainCurrency} locale={locale} sign="−" /></strong>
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
            <Link href="/accounts" className="manage-link">{t.accounts.manage}</Link>
          </div>
          {activeAccounts.length ? (
            <div className="account-list">
              {activeAccounts.map((a) => {
                const bal = balances.get(a.id) ?? 0;
                return (
                  <div className="account" key={a.id}>
                    <AccountIcon type={a.type} />
                    <div className="account-info">
                      <strong dir="auto">{a.name}</strong>
                      <span>{t.accountTypes[a.type] ?? a.type} · {a.currency}</span>
                    </div>
                    <span className={`account-balance ${bal < 0 ? "neg" : ""}`}>
                      <Money value={bal} currency={a.currency} locale={locale} />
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
          {archivedNotCounted.length > 0 && (
            <p className="not-counted">
              {fmt(t.accounts.notCounted, {
                count: archivedNotCounted.length,
                amount: [...archivedTotals.entries()].map(([c, v]) => formatMoney(v, c, locale)).join(" · "),
              })}
              {" — "}
              <Link href="/accounts">{t.accounts.manage}</Link>
            </p>
          )}
          <AccountCreateForm t={t} defaultCurrency={defaultCurrency} open={!allAccounts.length} primary={!allAccounts.length} />
        </section>

        <div className="stack-col">
          {bankSettings?.enabled && (pendingBank?.length ?? 0) > 0 && (
            <BankInbox
              items={pendingBank as PendingBankNotification[]}
              t={t}
              locale={locale}
              hasCash={!!bankSettings.cash_account_id}
            />
          )}
          <section className="card left-card">
            <p className="field-label">{t.plan.leftToSpend}</p>
            {monthIncome > 0 ? (
              <>
                <p className={`left-amount ${leftToSpend < 0 ? "neg" : ""}`}><Money value={Math.max(0, leftToSpend)} currency={mainCurrency} locale={locale} /></p>
                {leftToSpend >= 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    {fmt(t.plan.perDay, { amount: money(leftToSpend / daysLeft), days: daysLeft })}
                  </p>
                ) : (
                  <p className="notice soft" style={{ marginTop: 6 }}>{fmt(t.plan.overspent, { amount: money(-leftToSpend) })}</p>
                )}
                {/* Reste par jour une fois payées les charges récurrentes connues de la fin du mois (lot H). */}
                {leftToSpend >= 0 && pendingRecurring.count > 0 && (
                  <p className="muted small recurring-left" style={{ margin: "6px 0 0" }}>
                    {fmt(t.plan.recurringLeft, { amount: money(pendingRecurring.total), count: pendingRecurring.count })}
                    {" — "}
                    {fmt(t.plan.perDayAfterRecurring, { amount: money(perDayAfterRecurring(leftToSpend, pendingRecurring.total, daysLeft)) })}
                  </p>
                )}
                <p className="muted small" style={{ margin: "10px 0 0" }}>
                  {fmt(t.plan.breakdown, { income: money(monthIncome), expense: money(monthExpense), planned: money(planned) })}
                </p>
              </>
            ) : (
              <p className="muted" style={{ margin: "6px 0 0" }}>{t.plan.noIncomeYet}</p>
            )}
            <Link href="/add" className={allAccounts.length ? "btn btn-block" : "btn secondary btn-block"} style={{ marginTop: 14 }}>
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

      {(spendRows.size > 0 || monthExpense > 0) && (
        <SpendingCard
          rows={[...spendRows.values()]}
          monthTotal={monthExpense}
          previousTotal={previousExpense}
          currency={mainCurrency}
          locale={locale}
          t={t}
        />
      )}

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
                    // Compte archivé : vrai nom + « (archivé) », et montant dans SA devise.
                    const account = anyAccountById.get(tx.account_id);
                    const accountLabel = account
                      ? account.archived ? `${account.name} ${t.quickAdd.archivedTag}` : account.name
                      : t.dashboard.archivedAccount;
                    const title = tx.description || cat || (tx.kind === "income" ? t.dashboard.income : t.dashboard.expense);
                    const [bg, fg] = toneFor(rawCat ?? title);
                    // Opération reliée à une cotisation ou à une cagnotte de daret (lot F).
                    const daretLink = daretLinkOf(tx);
                    const goalName = (tx.goal as unknown as { name: string } | null)?.name ?? null;
                    const debtPerson = (tx.debt as unknown as { person: string } | null)?.person ?? null;
                    const daretLabel = daretLink
                      ? fmt(daretLink.role === "pot" ? t.carnet.linkedPot : t.carnet.linkedContribution, daretLink)
                      : null;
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
                          <span>{[cat, accountLabel].filter(Boolean).join(" · ")}</span>
                          {daretLabel && <span className="badge tx-link" dir="auto">{daretLabel}</span>}
                          {(tx.transfer_id || tx.source === "bank_sms" || goalName || debtPerson) && (
                            <span className="tx-pills">
                              {tx.transfer_id && <span className="badge tx-link">{t.bank.pillTransfer}</span>}
                              {goalName && <span className="badge ok tx-link" dir="auto">{fmt(t.goals.linkedGoal, { name: goalName })}</span>}
                              {debtPerson && <span className="badge tx-link" dir="auto">{fmt(t.carnet.linkedRepayment, { person: debtPerson })}</span>}
                              {tx.source === "bank_sms" && <span className="badge ai tx-link">{t.bank.pillSms}</span>}
                            </span>
                          )}
                        </Link>
                        <span className={`tx-amount ${tx.kind}`}>
                          <Money value={tx.amount} currency={account?.currency ?? defaultCurrency} locale={locale} sign={tx.kind === "income" ? "+" : "−"} />
                        </span>
                        <ActionForm action={deleteTransaction} className="">
                          <input type="hidden" name="id" value={tx.id} />
                          <ConfirmButton
                            className="tx-del"
                            label={t.common.delete}
                            message={tx.transfer_id
                              ? fmt(t.confirm.transactionTransfer, {
                                  name: title,
                                  amount: formatMoney(tx.amount, account?.currency ?? defaultCurrency, locale),
                                })
                              : daretLink
                              ? fmt(t.confirm.transactionDaret, {
                                  name: title,
                                  amount: formatMoney(tx.amount, account?.currency ?? defaultCurrency, locale),
                                  daret: daretLink.name,
                                  round: daretLink.round,
                                })
                              : fmt(t.confirm.transaction, {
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
type DaretLinkRow = { round_no: number; darets: { name: string } | null } | null;

/** Lien daret d'une opération : rôle (cotisation / cagnotte), nom de la daret, numéro du tour. */
function daretLinkOf(tx: { contribution?: unknown; pot?: unknown }) {
  const contribution = tx.contribution as DaretLinkRow;
  const pot = tx.pot as DaretLinkRow;
  const row = contribution ?? pot;
  if (!row) return null;
  return { role: pot ? ("pot" as const) : ("contribution" as const), name: row.darets?.name ?? "", round: row.round_no };
}
