import { ActionForm, FieldError } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { IconArchive, IconBook, IconEdit, IconMoon, IconPlus, IconRestore, IconSheep, IconSun, IconTarget, IconTrash } from "@/components/icons";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { daysBetween, monthlyNeeded, type GoalKind } from "@/lib/planning";
import { addToGoal, deleteGoal, setGoalClosed, updateGoal } from "./actions";

export const KIND_STYLE: Record<GoalKind, { Icon: typeof IconMoon; tone: string }> = {
  aid_adha: { Icon: IconSheep, tone: "gold" },
  ramadan: { Icon: IconMoon, tone: "ai" },
  rentree: { Icon: IconBook, tone: "" },
  summer: { Icon: IconSun, tone: "income" },
  custom: { Icon: IconTarget, tone: "" },
};

export type Goal = {
  id: string;
  name: string;
  kind: string;
  target_amount: number | string;
  saved_amount: number | string;
  target_date: string | null;
  closed_at: string | null;
};

const amountInput = (n: number | string) => Number(n).toFixed(2).replace(".", ",");

/** Carte d'un objectif : mettre de côté, modifier, clôturer / rouvrir, supprimer. */
export function GoalCard({
  g,
  t,
  money,
  formatDate,
  today,
  currency,
  locale,
}: {
  g: Goal;
  t: Dict;
  money: (n: number) => string;
  formatDate: (d: string) => string;
  today: string;
  currency: string;
  locale: string;
}) {
  const { Icon, tone } = KIND_STYLE[(g.kind as GoalKind) ?? "custom"] ?? KIND_STYLE.custom;
  const target = Number(g.target_amount);
  const saved = Number(g.saved_amount);
  const pct = Math.min(100, Math.round((saved / target) * 100));
  const closed = Boolean(g.closed_at);
  const monthly = closed ? null : monthlyNeeded(g, today);
  const reached = saved >= target;

  return (
    <section className={`card goal ${closed ? "item-archived" : ""}`}>
      <div className="card-head">
        <h2><span className={`chip-icon ${tone}`}><Icon /></span><span dir="auto">{g.name}</span></h2>
        {/* Aucune opération n'est reliée à un objectif : la suppression ne laisse rien d'orphelin. */}
        <form action={deleteGoal}>
          <input type="hidden" name="id" value={g.id} />
          <ConfirmButton className="icon-btn" label={t.goals.deleteGoal} message={fmt(t.confirm.goal, { name: g.name })}>
            <IconTrash />
          </ConfirmButton>
        </form>
      </div>
      <p className="goal-amounts">
        <strong><Money value={saved} currency={currency} locale={locale} /></strong> <span className="muted">/ <Money value={target} currency={currency} locale={locale} /></span>
        {closed && <span className="badge" style={{ marginInlineStart: 8 }}>{t.goals.closedTag}</span>}
      </p>
      {/* Jauge : terre cuite pour les fêtes (Aïd, Ramadan), sauge sinon. */}
      <div className={g.kind === "aid_adha" || g.kind === "ramadan" ? "progress terra" : "progress"} aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>

      {!closed && (reached ? (
        <p className="notice" style={{ marginTop: 12 }}>{t.goals.reached}</p>
      ) : (
        <div className="goal-facts">
          <span>{fmt(t.goals.remaining, { amount: money(target - saved) })}</span>
          {g.target_date && (
            <span>
              {formatDate(g.target_date)} ·{" "}
              {g.target_date < today ? <span className="badge gold">{t.goals.datePassed}</span> : fmt(t.goals.inDays, { days: daysBetween(today, g.target_date) })}
            </span>
          )}
          {monthly !== null && <strong className="goal-monthly">{fmt(t.goals.monthly, { amount: money(monthly) })}</strong>}
        </div>
      ))}

      {!closed && !reached && (
        <ActionForm action={addToGoal} className="inline-form">
          <input type="hidden" name="id" value={g.id} />
          <input
            name="amount"
            inputMode="decimal"
            placeholder={monthly ? String(monthly).replace(".", ",") : "0,00"}
            aria-label={t.goals.addMoney}
            required
          /><FieldError name="amount" />
          <button type="submit" className={g.kind === "aid_adha" || g.kind === "ramadan" ? "clay-outline" : "secondary"}><IconPlus /> {t.goals.addMoney}</button>
        </ActionForm>
      )}

      <div className="item-actions goal-actions">
        <details className="reveal">
          <summary><IconEdit /> {t.goals.edit}</summary>
          <ActionForm action={updateGoal}>
            <input type="hidden" name="id" value={g.id} />
            <label>
              {t.goals.name}
              <input name="name" required maxLength={80} dir="auto" defaultValue={g.name} /><FieldError name="name" />
            </label>
            <div className="row-2">
              <label>
                {t.goals.target}
                <input name="target_amount" inputMode="decimal" required defaultValue={amountInput(g.target_amount)} /><FieldError name="target_amount" />
              </label>
              <label>
                {t.goals.alreadySaved}
                <input name="saved_amount" inputMode="decimal" defaultValue={amountInput(g.saved_amount)} /><FieldError name="saved_amount" />
              </label>
            </div>
            <label>
              {t.goals.targetDate}
              <input name="target_date" type="date" defaultValue={g.target_date ?? ""} /><FieldError name="target_date" />
            </label>
            <button type="submit" className="secondary">{t.common.save}</button>
          </ActionForm>
        </details>

        <ActionForm action={setGoalClosed} className="inline-actions">
          <input type="hidden" name="id" value={g.id} />
          {closed ? (
            <>
              <input type="hidden" name="closed" value="false" />
              <button type="submit" className="secondary"><IconRestore /> {t.goals.reopen}</button>
            </>
          ) : (
            <>
              <input type="hidden" name="closed" value="true" />
              <ConfirmButton
                variant="archive"
                className="secondary"
                title={t.goals.closeTitle}
                confirmLabel={t.goals.closeYes}
                message={fmt(t.goals.closeMessage, { name: g.name })}
              >
                <IconArchive /> {t.goals.close}
              </ConfirmButton>
            </>
          )}
        </ActionForm>
      </div>
    </section>
  );
}
