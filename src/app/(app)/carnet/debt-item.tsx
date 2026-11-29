import { ActionForm, FieldError } from "@/components/action-form";
import { AmountInput } from "@/components/amount-input";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { IconArchive, IconEdit, IconPlus, IconRestore, IconTrash } from "@/components/icons";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { loanState, nextDueDate, repaymentTimeline, type Repayment } from "@/lib/loans";
import { deleteDebt, repayDebt, setDebtClosed, updateDebt } from "./actions";

export type Debt = {
  id: string;
  person: string;
  direction: "i_owe" | "owed_to_me";
  amount: number | string;
  paid: number | string;
  due_date: string | null;
  note: string;
  closed_at: string | null;
  monthly_installment: number | string | null;
  due_day: number | null;
  account_id: string | null;
  status: "active" | "paid_off" | "archived";
};

export type LoanAccount = { id: string; name: string; currency: string };

/**
 * Un prêt emprunté (« je dois ») ou accordé (« on me doit ») : pastille d'état,
 * jauge terre cuite, déjà remboursé / reste dû, mensualité et échéance,
 * remboursement partiel (avec ou sans compte), chronologie des versements,
 * modification, clôture, suppression (si aucun remboursement relié).
 */
export function DebtItem({
  d,
  t,
  money,
  formatDate,
  today,
  linkedCount,
  currency,
  locale,
  accounts,
  repayments,
}: {
  d: Debt;
  t: Dict;
  money: (n: number | string) => string;
  formatDate: (d: string) => string;
  today: string;
  linkedCount: number;
  currency: string;
  locale: string;
  accounts: LoanAccount[];
  repayments: Repayment[];
}) {
  const c = t.carnet;
  const state = loanState(d);
  const remaining = state.remaining;
  const timeline = repaymentTimeline(d, repayments);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? t.dashboard.archivedAccount;
  const installment = Number(d.monthly_installment ?? 0);
  const pillClass = { active: "badge ai", partial: "badge gold", paid_off: "badge ok", archived: "badge" }[state.pill];
  const pillText = { active: c.loanActive, partial: c.loanPartial, paid_off: c.loanPaidOff, archived: c.closedTag }[state.pill];
  // Compte proposé pour un remboursement : celui du prêt, sinon le premier.
  const repayAccount = (
    <select name="account_id" aria-label={c.recordIn} defaultValue={d.account_id ?? accounts[0]?.id ?? ""}>
      {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
      <option value="">{c.dontRecord}</option>
    </select>
  );
  const closed = Boolean(d.closed_at);
  const finished = closed || remaining === 0;
  const overdue = !finished && d.due_date && d.due_date < today;
  const total = d.direction === "i_owe" ? c.iOweTotal : c.owedTotal;

  return (
    <article className={`item ${finished ? "item-done" : ""}`}>
      <div className="item-head">
        <div>
          <strong dir="auto">{d.person}</strong>
          <span className="muted">
            {d.direction === "i_owe" ? c.iOwe : c.owedToMe} · <Money value={d.amount} currency={currency} locale={locale} />
            {d.note && <> · <span dir="auto">{d.note}</span></>}
          </span>
        </div>
        {/* Supprimer : seulement sans remboursement relié (la base l'impose aussi). */}
        {linkedCount === 0 && (
          <ActionForm action={deleteDebt} className="inline-actions">
            <input type="hidden" name="id" value={d.id} />
            <ConfirmButton className="icon-btn" label={c.deleteItem} message={fmt(t.confirm.debt, { name: d.person })}>
              <IconTrash />
            </ConfirmButton>
          </ActionForm>
        )}
      </div>

      {/* Jauge 8 px terre cuite (#A9573A / #E39570), remplie depuis la droite en arabe. */}
      <div className="progress clay" aria-hidden="true"><i style={{ width: `${state.pct}%` }} /></div>
      <dl className="loan-amounts">
        <div>
          <dt>{c.repaidLabel}</dt>
          <dd><Money value={state.paid} currency={currency} locale={locale} /></dd>
        </div>
        <div>
          <dt>{c.remainingLabel}</dt>
          <dd><Money value={remaining} currency={currency} locale={locale} /></dd>
        </div>
      </dl>
      <div className="item-tags">
        <span className={pillClass}>{pillText}</span>
        {installment > 0 && d.due_day && (
          <span className="badge">{fmt(c.installmentPill, { amount: money(installment), day: d.due_day })}</span>
        )}
        {installment > 0 && d.due_day && state.status === "active" && (
          <span className="badge">{fmt(c.nextDue, { date: formatDate(nextDueDate(d.due_day, today)) })}</span>
        )}
        {overdue && <span className="badge expense">{c.overdue}</span>}
        {!finished && d.due_date && !overdue && <span className="badge">{fmt(c.dueOn, { date: formatDate(d.due_date) })}</span>}
      </div>

      {(timeline.linked.length > 0 || timeline.offAccount > 0) && (
        <details className="reveal loan-timeline">
          <summary>{fmt(c.timeline, { count: timeline.linked.length + (timeline.offAccount > 0 ? 1 : 0) })}</summary>
          <ul>
            {timeline.linked.map((r) => (
              <li key={r.id}>
                <span>{formatDate(r.occurred_on)}</span>
                <span dir="auto" className="muted">{accountName(r.account_id)}</span>
                <strong><Money value={r.amount} currency={currency} locale={locale} /></strong>
              </li>
            ))}
            {timeline.offAccount > 0 && (
              <li>
                <span className="muted">{fmt(c.timelineOffAccount, { amount: "" }).replace(/\s*:?\s*$/, "")}</span>
                <strong><Money value={timeline.offAccount} currency={currency} locale={locale} /></strong>
              </li>
            )}
          </ul>
        </details>
      )}

      <div className="item-actions debt-actions">
        {!finished && (
          <details className="reveal">
            <summary><IconPlus /> {c.repay}</summary>
            <ActionForm action={repayDebt}>
              <input type="hidden" name="id" value={d.id} />
              <div className="row-2">
                <label>
                  {c.repayAmount}
                  <AmountInput name="amount" required
                    defaultValue={(installment > 0 ? Math.min(installment, remaining) : remaining).toFixed(2).replace(".", ",")} />
                  <FieldError name="amount" />
                </label>
                <label>
                  {c.recordIn}
                  {repayAccount}
                </label>
              </div>
              <button type="submit" className="secondary">{t.common.save}</button>
            </ActionForm>
          </details>
        )}

        <details className="reveal">
          <summary><IconEdit /> {c.edit}</summary>
          <ActionForm action={updateDebt}>
            <input type="hidden" name="id" value={d.id} />
            {/* Le sens n'est modifiable que sans remboursement (règle imposée par la base). */}
            {Number(d.paid) === 0 && (
              <div className="segmented" role="radiogroup" aria-label={c.direction}>
                <input type="radio" id={`dir-owe-${d.id}`} name="direction" value="i_owe" defaultChecked={d.direction === "i_owe"} />
                <label htmlFor={`dir-owe-${d.id}`} className="seg-expense">{c.iOwe}</label>
                <input type="radio" id={`dir-owed-${d.id}`} name="direction" value="owed_to_me" defaultChecked={d.direction === "owed_to_me"} />
                <label htmlFor={`dir-owed-${d.id}`} className="seg-income">{c.owedToMe}</label>
              </div>
            )}
            <div className="row-2">
              <label>
                {c.person}
                <input name="person" required maxLength={80} dir="auto" defaultValue={d.person} /><FieldError name="person" />
              </label>
              <label>
                {c.amount}
                <AmountInput name="amount" required defaultValue={Number(d.amount).toFixed(2).replace(".", ",")} /><FieldError name="amount" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.dueDate}
                <input name="due_date" type="date" defaultValue={d.due_date ?? ""} /><FieldError name="due_date" />
              </label>
              <label>
                {c.note}
                <input name="note" maxLength={200} dir="auto" defaultValue={d.note} />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.installment}
                <AmountInput name="monthly_installment"
                  defaultValue={installment > 0 ? installment.toFixed(2).replace(".", ",") : undefined} />
                <FieldError name="monthly_installment" />
              </label>
              <label>
                {c.dueDay}
                <input name="due_day" inputMode="numeric" pattern="[0-9]*" maxLength={2} defaultValue={d.due_day ?? ""} />
                <FieldError name="due_day" />
              </label>
            </div>
            <label>
              {c.loanAccount}
              <select name="loan_account_id" defaultValue={d.account_id ?? ""}>
                <option value="">{c.noLoanAccount}</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
              </select>
              <FieldError name="loan_account_id" />
            </label>
            <button type="submit" className="secondary">{t.common.save}</button>
          </ActionForm>
        </details>

        <ActionForm action={setDebtClosed} className="inline-actions">
          <input type="hidden" name="id" value={d.id} />
          {closed ? (
            <>
              <input type="hidden" name="closed" value="false" />
              <button type="submit" className="secondary"><IconRestore /> {c.reopen}</button>
            </>
          ) : remaining > 0 ? (
            <>
              <input type="hidden" name="closed" value="true" />
              <ConfirmButton
                variant="archive"
                className="secondary"
                title={c.closeTitle}
                confirmLabel={c.closeYes}
                message={fmt(c.closeMessage, { person: d.person, amount: money(remaining), total })}
              >
                <IconArchive /> {c.close}
              </ConfirmButton>
            </>
          ) : null}
        </ActionForm>
      </div>
    </article>
  );
}
