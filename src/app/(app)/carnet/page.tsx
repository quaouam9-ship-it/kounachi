import { ActionForm, FieldError } from "@/components/action-form";
import { Money } from "@/components/money";
import { IconCircleUsers, IconNotebook, IconPlus } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { ROUND_COLUMNS, type DaretRound } from "@/lib/daret";
import { debtRemaining } from "@/lib/planning";
import type { OffAccountRepayment, Repayment } from "@/lib/loans";
import { AmountInput } from "@/components/amount-input";
import { DaretItem, type Daret } from "./daret-item";
import { DebtItem, type Debt } from "./debt-item";
import { createDaret, createDebt } from "./actions";

export default async function CarnetPage() {
  const { supabase, user } = await requireUser();
  const [lang, t] = await Promise.all([getLang(), getDict()]);
  const c = t.carnet;
  const locale = intlLocale(lang);
  const today = localDate();

  const [{ data: darets }, { data: debts }, { data: accounts }, { data: settings }] = await Promise.all([
    supabase
      .from("darets")
      .select("id, name, contribution, members, my_turn, start_month, last_paid_month, received, closed_at")
      .eq("user_id", user.id)
      .order("created_at"),
    supabase
      .from("debts")
      .select("id, person, direction, amount, paid, due_date, note, closed_at, monthly_installment, due_day, account_id, status")
      .eq("user_id", user.id)
      .order("due_date", { ascending: true, nullsFirst: false }),
    supabase.from("accounts").select("id, name, currency").eq("user_id", user.id).eq("archived", false).order("created_at"),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
  ]);
  // Objectifs actifs : une cagnotte encaissée peut y être fléchée (lot H).
  const { data: activeGoals } = await supabase
    .from("goals")
    .select("id, name")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("target_date", { ascending: true, nullsFirst: false });

  // Tours de chaque daret (lot F) : cotisations et cagnotte tenues par la base.
  const { data: rounds } = await supabase
    .from("daret_rounds")
    .select(ROUND_COLUMNS)
    .eq("user_id", user.id)
    .order("round_no");
  const roundsByDaret = new Map<string, DaretRound[]>();
  for (const r of (rounds ?? []) as DaretRound[]) {
    roundsByDaret.set(r.daret_id, [...(roundsByDaret.get(r.daret_id) ?? []), r]);
  }

  // Remboursements reliés à chaque dette (une dette qui en a ne peut pas être supprimée).
  // Ils forment aussi la chronologie des versements de chaque prêt (lot I).
  const { data: repayments } = await supabase
    .from("transactions")
    .select("id, debt_id, amount, occurred_on, account_id")
    .eq("user_id", user.id)
    .not("debt_id", "is", null);
  const loanRepayments = (repayments ?? []) as Repayment[];
  const { data: offRows } = await supabase
    .from("debt_offaccount_repayments")
    .select("id, debt_id, amount, occurred_on, note, created_at")
    .eq("user_id", user.id)
    .order("occurred_on", { ascending: false });
  const offAccount = (offRows ?? []) as OffAccountRepayment[];
  const linked = new Map<string, number>();
  for (const r of loanRepayments) linked.set(r.debt_id, (linked.get(r.debt_id) ?? 0) + 1);

  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const money = (n: number | string) => formatMoney(n, currency, locale);
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const formatMonth = (d: string) => monthFmt.format(new Date(`${d.slice(0, 7)}-15T00:00:00Z`));
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" });
  const formatDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  const accountSelect = (
    <select name="account_id" aria-label={c.account} defaultValue={accounts?.[0]?.id ?? ""}>
      {accounts?.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
      <option value="">{c.dontRecord}</option>
    </select>
  );

  // En cours : ni clôturée ni intégralement remboursée. Les autres vont dans « Terminées ».
  const allDebts = (debts ?? []) as Debt[];
  const activeDebts = allDebts.filter((d) => !d.closed_at && debtRemaining(d) > 0);
  const finishedDebts = allDebts.filter((d) => d.closed_at || debtRemaining(d) === 0);
  const open = activeDebts;
  const iOwe = open.filter((d) => d.direction === "i_owe").reduce((s, d) => s + debtRemaining(d), 0);
  const owed = open.filter((d) => d.direction === "owed_to_me").reduce((s, d) => s + debtRemaining(d), 0);

  return (
    <>
      <div className="page-head">
        <h1>{c.title}</h1>
        <p>{c.subtitle}</p>
      </div>

      {/* ----------------------------- Daret ----------------------------- */}
      <section className="card">
        <div className="card-head">
          <h2><span className="chip-icon gold"><IconCircleUsers /></span>{c.daretTitle}</h2>
        </div>
        {darets?.length ? (
          <div className="item-list">
            {(darets as Daret[]).map((d) => (
              <DaretItem
                key={d.id}
                d={d}
                rounds={roundsByDaret.get(d.id) ?? []}
                t={t}
                today={today}
                currency={currency}
                locale={locale}
                money={money}
                formatMonth={formatMonth}
                accountSelect={accountSelect}
                goals={activeGoals ?? []}
              />
            ))}
          </div>
        ) : (
          <div className="empty">
            <p><strong>{c.daretEmpty}</strong></p>
            <p>{c.daretEmptyHint}</p>
          </div>
        )}
        <details className="reveal" open={!darets?.length}>
          <summary><IconPlus /> {c.newDaret}</summary>
          <ActionForm action={createDaret}>
            <label>
              {c.daretName}
              <input name="name" required maxLength={80} dir="auto" placeholder={c.daretNamePlaceholder} /><FieldError name="name" />
            </label>
            <div className="row-2">
              <label>
                {c.contribution} ({currency})
                <AmountInput name="contribution" required placeholder="500" /><FieldError name="contribution" />
              </label>
              <label>
                {c.members}
                <input name="members" inputMode="numeric" pattern="[0-9]*" maxLength={3} required placeholder="10" /><FieldError name="members" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.myTurn}
                <input name="my_turn" inputMode="numeric" pattern="[0-9]*" maxLength={3} required placeholder="3" /><FieldError name="my_turn" />
              </label>
              <label>
                {c.startMonth}
                <input name="start_month" type="month" required defaultValue={today.slice(0, 7)} /><FieldError name="start_month" />
              </label>
            </div>
            <button type="submit" className="clay-outline"><IconPlus /> {c.createDaret}</button>
          </ActionForm>
        </details>
      </section>

      {/* ----------------------------- Dettes ---------------------------- */}
      <section className="card">
        <div className="card-head">
          <h2><span className="chip-icon"><IconNotebook /></span>{c.debtsTitle}</h2>
        </div>
        <div className="debt-totals">
          <div className="debt-total owe"><span>{c.iOweTotal}</span><strong><Money value={iOwe} currency={currency} locale={locale} /></strong></div>
          <div className="debt-total owed"><span>{c.owedTotal}</span><strong><Money value={owed} currency={currency} locale={locale} /></strong></div>
        </div>

        {activeDebts.length ? (
          <div className="item-list">
            {activeDebts.map((d) => (
              <DebtItem key={d.id} d={d} t={t} money={money} currency={currency} locale={locale} formatDate={formatDate} today={today} linkedCount={linked.get(d.id) ?? 0} accounts={accounts ?? []} repayments={loanRepayments} offAccount={offAccount} />
            ))}
          </div>
        ) : (
          <div className="empty">
            <p><strong>{c.debtsEmpty}</strong></p>
            <p>{c.debtsEmptyHint}</p>
          </div>
        )}

        {finishedDebts.length > 0 && (
          <details className="archived-section finished-debts">
            <summary>{fmt(c.finishedSection, { count: finishedDebts.length })}</summary>
            <div className="item-list" style={{ marginTop: 12 }}>
              {finishedDebts.map((d) => (
                <DebtItem key={d.id} d={d} t={t} money={money} currency={currency} locale={locale} formatDate={formatDate} today={today} linkedCount={linked.get(d.id) ?? 0} accounts={accounts ?? []} repayments={loanRepayments} offAccount={offAccount} />
              ))}
            </div>
          </details>
        )}

        <details className="reveal" open={!debts?.length}>
          <summary><IconPlus /> {c.newDebt}</summary>
          <ActionForm action={createDebt}>
            <div className="segmented" role="radiogroup" aria-label={c.direction}>
              <input type="radio" id="dir-owe" name="direction" value="i_owe" defaultChecked />
              <label htmlFor="dir-owe" className="seg-expense">{c.iOwe}</label>
              <input type="radio" id="dir-owed" name="direction" value="owed_to_me" />
              <label htmlFor="dir-owed" className="seg-income">{c.owedToMe}</label>
            </div>
            <div className="row-2">
              <label>
                {c.person}
                <input name="person" required maxLength={80} dir="auto" placeholder={c.personPlaceholder} /><FieldError name="person" />
              </label>
              <label>
                {c.amount} ({currency})
                <AmountInput name="amount" required placeholder="0,00" /><FieldError name="amount" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.dueDate}
                <input name="due_date" type="date" /><FieldError name="due_date" />
              </label>
              <label>
                {c.note}
                <input name="note" maxLength={200} dir="auto" />
              </label>
            </div>
            {/* Prêt remboursé par mensualités (lot I) : facultatif. */}
            <div className="row-2">
              <label>
                {c.installment}
                <AmountInput name="monthly_installment" placeholder="0,00" />
                <FieldError name="monthly_installment" />
              </label>
              <label>
                {c.dueDay}
                <input name="due_day" inputMode="numeric" pattern="[0-9]*" maxLength={2} placeholder="5" />
                <FieldError name="due_day" />
              </label>
            </div>
            <label>
              {c.loanAccount}
              <select name="loan_account_id" defaultValue="">
                <option value="">{c.noLoanAccount}</option>
                {accounts?.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
              </select>
              <FieldError name="loan_account_id" />
            </label>
            <button type="submit"><IconPlus /> {c.createDebt}</button>
          </ActionForm>
        </details>
      </section>
    </>
  );
}