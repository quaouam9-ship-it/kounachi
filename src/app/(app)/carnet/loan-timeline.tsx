import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { IconX } from "@/components/icons";
import { Money } from "@/components/money";
import { formatMoney } from "@/lib/format";
import { fmt, type Dict } from "@/lib/i18n/dict";
import type { TimelineEntry } from "@/lib/loans";

type Action = (prev: { error?: string; notice?: string }, formData: FormData) => Promise<{ error?: string; notice?: string }>;

/**
 * Chronologie dépliable des versements d'un prêt (plus récents d'abord).
 * - Versement relié à un compte : une opération, supprimable depuis l'historique.
 * - Versement « Hors compte » : pastille dédiée et bouton Annuler (≥ 48 px)
 *   avec une confirmation courte ; la base recalcule le reste dû et le statut.
 */
export function LoanTimeline({
  entries,
  unrecorded,
  person,
  t,
  currency,
  locale,
  formatDate,
  accountName,
  cancelAction,
}: {
  entries: TimelineEntry[];
  unrecorded: number;
  person: string;
  t: Dict;
  currency: string;
  locale: string;
  formatDate: (d: string) => string;
  accountName: (id: string) => string;
  cancelAction: Action;
}) {
  const c = t.carnet;
  if (!entries.length && unrecorded <= 0) return null;
  const amountText = (n: number) => formatMoney(n, currency, locale);

  return (
    <details className="reveal loan-timeline">
      <summary>{fmt(c.timeline, { count: entries.length + (unrecorded > 0 ? 1 : 0) })}</summary>
      <ul>
        {entries.map((e) =>
          e.kind === "account" ? (
            <li key={e.id} className="timeline-account" title={c.accountRepaymentHint}>
              <span>{formatDate(e.occurred_on)}</span>
              <span dir="auto" className="muted">{accountName(e.account_id)}</span>
              <strong><Money value={e.amount} currency={currency} locale={locale} /></strong>
            </li>
          ) : (
            <li key={e.id} className="timeline-off">
              <span>{formatDate(e.occurred_on)}</span>
              <span className="timeline-off-label">
                <span className="badge">{c.offAccountTag}</span>
                {e.note && <span dir="auto" className="muted">{e.note}</span>}
              </span>
              <strong><Money value={e.amount} currency={currency} locale={locale} /></strong>
              <ActionForm action={cancelAction} className="timeline-cancel">
                <input type="hidden" name="id" value={e.id} />
                <ConfirmButton
                  variant="archive"
                  className="secondary"
                  label={fmt(c.cancelRepaymentLabel, { amount: amountText(e.amount), date: formatDate(e.occurred_on) })}
                  title={c.cancelRepaymentTitle}
                  confirmLabel={c.cancelRepaymentYes}
                  dismissLabel={c.keepRepayment}
                  message={fmt(c.cancelRepaymentMessage, {
                    amount: amountText(e.amount),
                    date: formatDate(e.occurred_on),
                    person,
                  })}
                >
                  <IconX /> {c.cancelRepayment}
                </ConfirmButton>
              </ActionForm>
            </li>
          ),
        )}
        {unrecorded > 0 && (
          <li>
            <span className="muted">{fmt(c.timelineOffAccount, { amount: "" }).replace(/\s*:?\s*$/, "")}</span>
            <strong><Money value={unrecorded} currency={currency} locale={locale} /></strong>
          </li>
        )}
      </ul>
    </details>
  );
}
