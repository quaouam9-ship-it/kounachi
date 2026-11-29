import { ActionForm, FieldError } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { IconArchive, IconEdit, IconPlus, IconRestore, IconTrash } from "@/components/icons";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { debtRemaining } from "@/lib/planning";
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
};

/** Une dette / créance : remboursement, modification, clôture, suppression (si aucun remboursement relié). */
export function DebtItem({
  d,
  t,
  money,
  formatDate,
  today,
  accountSelect,
  linkedCount,
  currency,
  locale,
}: {
  d: Debt;
  t: Dict;
  money: (n: number | string) => string;
  formatDate: (d: string) => string;
  today: string;
  accountSelect: React.ReactNode;
  linkedCount: number;
  currency: string;
  locale: string;
}) {
  const c = t.carnet;
  const remaining = debtRemaining(d);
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

      <div className={d.direction === "i_owe" ? "progress terra" : "progress"} aria-hidden="true">
        <i style={{ width: `${Math.round((Number(d.paid) / Number(d.amount)) * 100)}%` }} />
      </div>
      <div className="item-tags">
        {closed ? (
          <span className="badge">{c.closedTag}</span>
        ) : remaining === 0 ? (
          <span className="badge ok">{c.settled}</span>
        ) : (
          <span className={`badge ${d.direction === "i_owe" ? "gold" : "ai"}`}>{fmt(c.remaining, { amount: money(remaining) })}</span>
        )}
        {closed && remaining > 0 && <span className="badge">{fmt(c.remaining, { amount: money(remaining) })}</span>}
        {overdue && <span className="badge expense">{c.overdue}</span>}
        {!finished && d.due_date && !overdue && <span className="badge">{fmt(c.dueOn, { date: formatDate(d.due_date) })}</span>}
        {linkedCount > 0 && <span className="badge">{fmt(c.linkedRepayments, { count: linkedCount })}</span>}
      </div>

      <div className="item-actions debt-actions">
        {!finished && (
          <details className="reveal">
            <summary><IconPlus /> {c.repay}</summary>
            <ActionForm action={repayDebt}>
              <input type="hidden" name="id" value={d.id} />
              <div className="row-2">
                <label>
                  {c.repayAmount}
                  <input name="amount" inputMode="decimal" required defaultValue={remaining.toFixed(2).replace(".", ",")} /><FieldError name="amount" />
                </label>
                <label>
                  {c.recordIn}
                  {accountSelect}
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
                <input name="amount" inputMode="decimal" required defaultValue={Number(d.amount).toFixed(2).replace(".", ",")} /><FieldError name="amount" />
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
