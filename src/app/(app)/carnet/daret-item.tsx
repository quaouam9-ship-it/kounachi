import { ActionForm, FieldError } from "@/components/action-form";
import { AmountInput } from "@/components/amount-input";
import { ConfirmButton } from "@/components/confirm-button";
import { IconArchive, IconArrowDown, IconArrowUp, IconEdit, IconRestore, IconTrash } from "@/components/icons";
import { Money } from "@/components/money";
import { contributionLeft, potLeft, roundForMonth, type DaretRound } from "@/lib/daret";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { daretStatus } from "@/lib/planning";
import { deleteDaret, editDaret, payDaret, receiveDaret, toggleDaretClosed, toggleRoundClosed } from "./actions";

export type Daret = {
  id: string;
  name: string;
  contribution: number | string;
  members: number;
  my_turn: number;
  start_month: string;
  last_paid_month: string | null;
  received: boolean;
  closed_at: string | null;
};

const amountInput = (n: number) => n.toFixed(2).replace(".", ",");

/**
 * Une daret et ses tours : frise, jauge du tour en cours, pastilles d'état,
 * cotisation et cagnotte (totales ou partielles, avec ou sans compte),
 * clôture du tour ou de la daret, modification des conditions.
 */
export function DaretItem({
  d,
  rounds,
  t,
  today,
  currency,
  locale,
  money,
  formatMonth,
  accountSelect,
  goals,
}: {
  d: Daret;
  rounds: DaretRound[];
  t: Dict;
  today: string;
  currency: string;
  locale: string;
  money: (n: number | string) => string;
  formatMonth: (d: string) => string;
  accountSelect: React.ReactNode;
  /** Objectifs actifs vers lesquels flécher la cagnotte (lot H). */
  goals: { id: string; name: string }[];
}) {
  const c = t.carnet;
  const s = daretStatus(d, today);
  const current = roundForMonth(rounds, today);
  const mine = rounds.find((r) => Number(r.pot_due) > 0);
  const daretClosed = !!d.closed_at;
  const termsLocked = rounds.some((r) => Number(r.contribution_paid) > 0 || Number(r.pot_received) > 0);

  const status = s.finished
    ? c.finished
    : s.notStarted
      ? fmt(c.notStarted, { month: formatMonth(d.start_month) })
      : fmt(c.round, { current: s.round, total: d.members });

  // Rattrapage (lot H) : tours passés ou en cours pas entièrement payés, non clôturés.
  const thisMonth = `${today.slice(0, 7)}-01`;
  const payable = rounds.filter((r) => r.month <= thisMonth && r.contribution_status !== "paid" && !r.closed_at);
  const late = payable.filter((r) => r.month < thisMonth);
  const payDefault = current && payable.some((r) => r.id === current.id) ? current : payable[0];
  const curLeft = current ? contributionLeft(current) : 0;
  const curPct = current ? Math.min(100, Math.round((Number(current.contribution_paid) / Number(current.contribution_due)) * 100)) : 0;
  const mineLeft = mine ? potLeft(mine) : 0;
  // La cagnotte s'encaisse à partir de mon tour, tant qu'elle n'est pas entièrement reçue.
  const potOpen = !!mine && mineLeft > 0 && s.round >= d.my_turn;
  const potPct = mine ? Math.min(100, Math.round((Number(mine.pot_received) / Number(mine.pot_due)) * 100)) : 0;
  const lockReason = daretClosed ? c.daretClosedReason : current?.closed_at ? c.roundClosedReason : null;
  const potLockReason = daretClosed ? c.daretClosedReason : mine?.closed_at ? c.roundClosedReason : null;

  return (
    <article className={`item daret-item ${daretClosed ? "item-archived" : ""}`}>
      <div className="item-head">
        <div>
          <strong dir="auto">{d.name}</strong>
          <span className="muted">
            <Money value={d.contribution} currency={currency} locale={locale} /> × {d.members} · {fmt(c.pot, { amount: money(s.pot) })}
          </span>
        </div>
        <ActionForm action={deleteDaret} className="inline-actions">
          <input type="hidden" name="id" value={d.id} />
          <ConfirmButton className="icon-btn" label={c.deleteItem} message={fmt(t.confirm.daret, { name: d.name })}>
            <IconTrash />
          </ConfirmButton>
        </ActionForm>
      </div>

      {/* Frise : un segment par tour, dans l'ordre de lecture (tour 1 à droite en arabe). */}
      <div className="daret-track" aria-hidden="true">
        {rounds.map((r) => (
          <i
            key={r.id}
            className={[
              r.contribution_status === "paid" ? "paid" : r.contribution_status === "partial" ? "partial" : "",
              r.id === current?.id ? "now" : "",
              Number(r.pot_due) > 0 ? "mine" : "",
              r.pot_status === "received" ? "received" : "",
              r.closed_at ? "closed" : "",
            ].filter(Boolean).join(" ")}
          />
        ))}
      </div>

      {current && (
        <div className="progress clay" aria-hidden="true"><i style={{ width: `${curPct}%` }} /></div>
      )}

      <div className="item-tags">
        <span className="badge">{status}</span>
        {daretClosed && <span className="badge">{c.daretClosedTag}</span>}
        {current && current.closed_at && <span className="badge">{c.roundClosed}</span>}
        {current && (current.contribution_status === "paid" ? (
          <span className="badge ok">{c.paidThisMonth}</span>
        ) : (
          <span className="badge gold">{fmt(c.contributionLeft, { amount: money(curLeft) })}</span>
        ))}
        {mine && (mine.pot_status === "received" ? (
          <span className="badge ok">{c.received}</span>
        ) : s.round === d.my_turn ? (
          <span className="badge feast">{c.myTurnNow}</span>
        ) : s.round < d.my_turn ? (
          <span className="badge">{fmt(c.myTurnOn, { month: formatMonth(s.payoutMonth) })}</span>
        ) : null)}
        {late.length > 0 && !daretClosed && (
          <span className="badge gold">{fmt(c.lateRounds, { count: late.length })}</span>
        )}
        {mine && mine.pot_status === "partial" && (
          <span className="badge gold">{fmt(c.potLeft, { amount: money(mineLeft) })}</span>
        )}
      </div>

      <div className="item-actions">
        {payDefault && !daretClosed && (payable.length > 1 || payDefault.id !== current?.id) ? (
          <ActionForm action={payDaret} className="inline-form">
            <label className="field-label daret-round-choice">
              {c.roundChoice}
              <select name="round_id" defaultValue={payDefault.id}>
                {payable.map((r) => (
                  <option key={r.id} value={r.id}>
                    {fmt(c.roundOption, { round: r.round_no, month: formatMonth(r.month), amount: money(contributionLeft(r)) })}
                    {r.id === current?.id ? ` ${c.currentRound}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <AmountInput name="amount" required defaultValue={amountInput(contributionLeft(payDefault))} aria-label={c.amount} />
            <FieldError name="amount" />
            {accountSelect}
            <button type="submit" className="clay"><IconArrowUp /> {c.payContribution}</button>
          </ActionForm>
        ) : current && curLeft > 0 && (lockReason ? (
          <div className="locked-action">
            <button type="button" className="clay" disabled aria-describedby={`lock-${current.id}`}>
              <IconArrowUp /> {c.payContribution}
            </button>
            <p id={`lock-${current.id}`} className="disabled-reason">{lockReason}</p>
          </div>
        ) : (
          <ActionForm action={payDaret} className="inline-form">
            <input type="hidden" name="round_id" value={current.id} />
            <AmountInput name="amount" required defaultValue={amountInput(curLeft)} aria-label={c.amount} />
            <FieldError name="amount" />
            {accountSelect}
            <button type="submit" className="clay"><IconArrowUp /> {c.payContribution}</button>
          </ActionForm>
        ))}

        {potOpen && mine && (potLockReason ? (
          <div className="locked-action">
            <button type="button" className="clay-outline" disabled aria-describedby={`lock-pot-${mine.id}`}>
              <IconArrowDown /> {c.receivePot}
            </button>
            <p id={`lock-pot-${mine.id}`} className="disabled-reason">{potLockReason}</p>
          </div>
        ) : (
          <>
            <div className="progress clay" aria-hidden="true"><i style={{ width: `${potPct}%` }} /></div>
            <ActionForm action={receiveDaret} className="inline-form">
              <input type="hidden" name="round_id" value={mine.id} />
              <AmountInput name="amount" required defaultValue={amountInput(mineLeft)} aria-label={c.amount} />
              <FieldError name="amount" />
              {accountSelect}
              {goals.length > 0 && (
                <select name="goal_id" aria-label={t.goals.potToGoal} defaultValue="">
                  <option value="">{t.goals.potToGoal}</option>
                  {goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              )}
              <FieldError name="goal_id" />
              <button type="submit" className="clay-outline"><IconArrowDown /> {c.receivePot}</button>
            </ActionForm>
          </>
        ))}
      </div>

      <div className="item-actions daret-actions">
        <details className="reveal">
          <summary><IconEdit /> {c.edit}</summary>
          <ActionForm action={editDaret}>
            <input type="hidden" name="id" value={d.id} />
            <label>
              {c.daretName}
              <input name="name" required maxLength={80} dir="auto" defaultValue={d.name} />
              <FieldError name="name" />
            </label>
            {/* Conditions : désactivées (donc non envoyées) dès qu'un paiement existe. */}
            <div className="row-2">
              <label>
                {c.contribution} ({currency})
                <AmountInput name="contribution" required disabled={termsLocked} defaultValue={amountInput(Number(d.contribution))}
                  aria-describedby={termsLocked ? `terms-${d.id}` : undefined} />
                <FieldError name="contribution" />
              </label>
              <label>
                {c.members}
                <input name="members" inputMode="numeric" pattern="[0-9]*" maxLength={3} required disabled={termsLocked}
                  defaultValue={d.members} aria-describedby={termsLocked ? `terms-${d.id}` : undefined} />
                <FieldError name="members" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.myTurn}
                <input name="my_turn" inputMode="numeric" pattern="[0-9]*" maxLength={3} required disabled={termsLocked}
                  defaultValue={d.my_turn} aria-describedby={termsLocked ? `terms-${d.id}` : undefined} />
                <FieldError name="my_turn" />
              </label>
              <label>
                {c.startMonth}
                <input name="start_month" type="month" required disabled={termsLocked}
                  defaultValue={d.start_month.slice(0, 7)} aria-describedby={termsLocked ? `terms-${d.id}` : undefined} />
                <FieldError name="start_month" />
              </label>
            </div>
            {termsLocked && <p id={`terms-${d.id}`} className="disabled-reason">{c.termsLockedReason}</p>}
            <button type="submit" className="secondary">{t.common.save}</button>
          </ActionForm>
        </details>

        <div className="inline-actions">
          {current && !daretClosed && (
            <ActionForm action={toggleRoundClosed} className="inline-actions">
              <input type="hidden" name="round_id" value={current.id} />
              <input type="hidden" name="closed" value={current.closed_at ? "false" : "true"} />
              <button type="submit" className="secondary">
                {current.closed_at ? <><IconRestore /> {c.reopenRound}</> : <><IconArchive /> {c.closeRound}</>}
              </button>
            </ActionForm>
          )}
          <ActionForm action={toggleDaretClosed} className="inline-actions">
            <input type="hidden" name="id" value={d.id} />
            <input type="hidden" name="closed" value={daretClosed ? "false" : "true"} />
            <button type="submit" className="secondary">
              {daretClosed ? <><IconRestore /> {c.reopenDaret}</> : <><IconArchive /> {c.closeDaret}</>}
            </button>
          </ActionForm>
        </div>
      </div>
    </article>
  );
}
