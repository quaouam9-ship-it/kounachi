import { ActionForm } from "@/components/action-form";
import { IconBell, IconCheck, IconX } from "@/components/icons";
import { Money } from "@/components/money";
import type { Dict } from "@/lib/i18n/dict";
import { confirmBankNotification, ignoreBankNotification } from "../bank-actions";

export type PendingBankNotification = {
  id: string;
  bank_label: string;
  operation_kind: "withdrawal" | "income" | "expense";
  amount: number | string;
  currency: string;
  occurred_at: string;
  merchant_or_ref: string;
  account_id: string | null;
  target_account_id: string | null;
};

/**
 * Carte compacte « À confirmer » : opérations lues dans les SMS bancaires,
 * en attente d'un geste (Valider applique avec l'anti-doublon ± 48 h).
 * Pastille Info : le sens ; Alerte : un compte manque encore.
 */
export function BankInbox({
  items,
  t,
  locale,
  hasCash,
}: {
  items: PendingBankNotification[];
  t: Dict;
  locale: string;
  hasCash: boolean;
}) {
  const b = t.bank;
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Casablanca" });
  return (
    <section className="card bank-inbox">
      <h2>
        <span className="chip-icon ai"><IconBell /></span>{b.toConfirm}
        <span className="badge ai" style={{ marginInlineStart: "auto" }}>{items.length}</span>
      </h2>
      <p className="muted small" style={{ marginTop: 0 }}>{b.toConfirmHint}</p>
      <ul className="bank-list">
        {items.map((n) => {
          const kindLabel = n.operation_kind === "withdrawal" ? b.kindWithdrawal : n.operation_kind === "income" ? b.kindIncome : b.kindExpense;
          const missing = !n.account_id || (n.operation_kind === "withdrawal" && !n.target_account_id && !hasCash);
          const title = [n.bank_label, n.merchant_or_ref].filter(Boolean).join(" · ") || kindLabel;
          return (
            <li key={n.id} className="bank-item">
              <div className="bank-item-head">
                <div className="bank-item-info">
                  <strong dir="auto">{title}</strong>
                  <span className="muted small">{dateFmt.format(new Date(n.occurred_at))}</span>
                </div>
                <span className={`tx-amount ${n.operation_kind === "income" ? "income" : "expense"}`}>
                  <Money value={n.amount} currency={n.currency} locale={locale} sign={n.operation_kind === "income" ? "+" : "−"} />
                </span>
              </div>
              <div className="item-tags">
                <span className="badge ai">{kindLabel}</span>
                {missing && <span className="badge gold">{b.noAccount}</span>}
              </div>
              <div className="bank-item-actions">
                <ActionForm action={confirmBankNotification} className="inline-actions">
                  <input type="hidden" name="id" value={n.id} />
                  <button type="submit" className="secondary"><IconCheck /> {b.validate}</button>
                </ActionForm>
                <ActionForm action={ignoreBankNotification} className="inline-actions">
                  <input type="hidden" name="id" value={n.id} />
                  <button type="submit" className="ghost"><IconX /> {b.ignore}</button>
                </ActionForm>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
