import { ActionForm, FieldError } from "@/components/action-form";
import { AmountInput } from "@/components/amount-input";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { IconArchive, IconBook, IconEdit, IconMinus, IconMoon, IconPlus, IconRestore, IconSheep, IconSun, IconTarget, IconTrash } from "@/components/icons";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { daysBetween, monthlyNeeded, type GoalKind } from "@/lib/planning";
import { goalPercent, type GoalStatus } from "@/lib/savings";
import { addToGoal, deleteGoal, setGoalClosed, updateGoal, withdrawFromGoal } from "./actions";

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
  auto_save_pct: number | null;
  account_id: string | null;
  status: GoalStatus;
};

export type GoalAccount = { id: string; name: string; currency: string };

const amountInput = (n: number | string) => Number(n).toFixed(2).replace(".", ",");

/**
 * Carte d'un objectif : statut, % atteint, effort mensuel, suggestion d'épargne
 * automatique, versement / retrait (transfert lié si un autre compte est
 * choisi, sinon simple mise de côté), modifier, clôturer / rouvrir, supprimer.
 */
export function GoalCard({
  g,
  t,
  money,
  formatDate,
  today,
  currency,
  locale,
  accounts,
  suggestion,
}: {
  g: Goal;
  t: Dict;
  money: (n: number) => string;
  formatDate: (d: string) => string;
  today: string;
  currency: string;
  locale: string;
  accounts: GoalAccount[];
  /** Suggestion d'épargne du mois (épargne automatique), 0 si aucune. */
  suggestion: number;
}) {
  const { Icon, tone } = KIND_STYLE[(g.kind as GoalKind) ?? "custom"] ?? KIND_STYLE.custom;
  const target = Number(g.target_amount);
  const saved = Number(g.saved_amount);
  const pct = goalPercent(g);
  const closed = Boolean(g.closed_at);
  const monthly = closed ? null : monthlyNeeded(g, today);
  const reached = saved >= target;
  const support = accounts.find((a) => a.id === g.account_id);
  const festive = g.kind === "aid_adha" || g.kind === "ramadan";
  const statusPill =
    g.status === "archived" ? <span className="badge">{t.goals.statusArchived}</span>
      : g.status === "completed" ? <span className="badge ok">{t.goals.statusCompleted}</span>
      : <span className="badge ai">{t.goals.statusActive}</span>;
  // Compte d'où vient / où va l'argent : proposé seulement si l'objectif a un compte support.
  const accountChoice = (label: string) =>
    support ? (
      <select name="account_id" aria-label={label} defaultValue="">
        <option value="">{t.goals.earmarkOnly}</option>
        {accounts.filter((a) => a.id !== support.id && a.currency === support.currency).map((a) => (
          <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
        ))}
      </select>
    ) : null;

  return (
    <section className={`card goal ${closed ? "item-archived" : ""}`}>
      <div className="card-head">
        <h2><span className={`chip-icon ${tone}`}><Icon /></span><span dir="auto">{g.name}</span></h2>
        {/* Les opérations reliées sont gardées : leur lien est retiré (ON DELETE SET NULL). */}
        <form action={deleteGoal}>
          <input type="hidden" name="id" value={g.id} />
          <ConfirmButton className="icon-btn" label={t.goals.deleteGoal} message={fmt(t.confirm.goal, { name: g.name })}>
            <IconTrash />
          </ConfirmButton>
        </form>
      </div>
      <p className="goal-amounts">
        <strong><Money value={saved} currency={currency} locale={locale} /></strong> <span className="muted">/ <Money value={target} currency={currency} locale={locale} /></span>
      </p>
      <div className="item-tags" style={{ marginBottom: 8 }}>
        {statusPill}
        <span className="badge">{fmt(t.goals.percent, { pct })}</span>
        {support && <span className="badge" dir="auto">{support.name}</span>}
      </div>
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
          {suggestion > 0 && g.auto_save_pct ? (
            <span className="goal-suggestion">{fmt(t.goals.suggestion, { amount: money(suggestion), pct: g.auto_save_pct })}</span>
          ) : null}
        </div>
      ))}

      {!closed && !reached && (
        <ActionForm action={addToGoal} className="inline-form">
          <input type="hidden" name="id" value={g.id} />
          <AmountInput
            name="amount"
            placeholder={(suggestion || monthly) ? String(suggestion || monthly).replace(".", ",") : "0,00"}
            aria-label={t.goals.addMoney}
            required
          /><FieldError name="amount" />
          {accountChoice(t.goals.fromAccount)}
          <button type="submit" className={festive ? "clay-outline" : "secondary"}><IconPlus /> {t.goals.addMoney}</button>
        </ActionForm>
      )}

      <div className="item-actions goal-actions">
        {!closed && saved > 0 && (
          <details className="reveal">
            <summary><IconMinus /> {t.goals.withdraw}</summary>
            <ActionForm action={withdrawFromGoal} className="inline-form">
              <input type="hidden" name="id" value={g.id} />
              <AmountInput name="amount" required aria-label={t.goals.withdraw} placeholder={amountInput(saved)} />
              <FieldError name="amount" />
              {accountChoice(t.goals.toAccount)}
              <button type="submit" className="secondary">{t.goals.withdraw}</button>
            </ActionForm>
          </details>
        )}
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
                <AmountInput name="target_amount" required defaultValue={amountInput(g.target_amount)} /><FieldError name="target_amount" />
              </label>
              <label>
                {t.goals.alreadySaved}
                <AmountInput name="saved_amount" defaultValue={amountInput(g.saved_amount)} /><FieldError name="saved_amount" />
              </label>
            </div>
            <label>
              {t.goals.targetDate}
              <input name="target_date" type="date" defaultValue={g.target_date ?? ""} /><FieldError name="target_date" />
            </label>
            <div className="row-2">
              <label>
                {t.goals.autoSave}
                <input name="auto_save_pct" inputMode="numeric" pattern="[0-9]*" maxLength={2} placeholder="10"
                  defaultValue={g.auto_save_pct ?? ""} aria-describedby={"pct-" + g.id} />
                <span id={"pct-" + g.id} className="muted small">{t.goals.autoSaveHint}</span>
                <FieldError name="auto_save_pct" />
              </label>
              <label>
                {t.goals.supportAccount}
                <select name="account_id" defaultValue={g.account_id ?? ""}>
                  <option value="">{t.goals.noSupport}</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                </select>
                <FieldError name="account_id" />
              </label>
            </div>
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
