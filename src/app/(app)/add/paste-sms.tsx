"use client";

import { useMemo, useState } from "react";
import { ActionForm, FieldError } from "@/components/action-form";
import { IconPlus } from "@/components/icons";
import { useI18n } from "@/components/i18n-provider";
import { parseBankSms } from "@/lib/bank-sms-parser";
import { formatMoney } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { pasteBankSms } from "../bank-actions";

/**
 * « Coller un SMS bancaire » : aperçu immédiat dans le navigateur (même
 * parseur que le serveur), puis enregistrement via le serveur qui relit le
 * message, applique l'anti-doublon ± 48 h et oublie le texte.
 * Un message contenant un code de sécurité n'est ni lu ni envoyé.
 */
export function PasteSms() {
  const { t, lang } = useI18n();
  const q = t.quickAdd;
  const b = t.bank;
  const [text, setText] = useState("");
  const preview = useMemo(() => (text.trim() ? parseBankSms(text) : null), [text]);

  const previewText = (() => {
    if (!preview) return null;
    if (!preview.ok) {
      const e = t.errors;
      return {
        tone: "error" as const,
        text: preview.reason === "otp" ? e.smsOtp : preview.reason === "no_amount" ? e.smsNoAmount : e.smsUnrecognized,
      };
    }
    const d = preview.data;
    const kind = d.operation_kind === "withdrawal" ? b.kindWithdrawal : d.operation_kind === "income" ? b.kindIncome : b.kindExpense;
    const label = [d.bank_label, d.merchant_or_ref].filter(Boolean).join(" · ");
    return {
      tone: "ok" as const,
      text: `${fmt(q.pastePreview, { kind, amount: formatMoney(d.amount, d.currency, intlLocale(lang)) })}${label ? ` — ${label}` : ""}`,
    };
  })();
  const otp = preview && !preview.ok && preview.reason === "otp";

  return (
    <details className="reveal paste-sms">
      <summary><IconPlus /> {q.pasteSms}</summary>
      <ActionForm action={pasteBankSms}>
        <p className="muted small" style={{ margin: 0 }}>{q.pasteHint}</p>
        <label>
          {q.pasteLabel}
          <textarea
            name="sms"
            dir="auto"
            rows={4}
            maxLength={1000}
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
          />
          <FieldError name="sms" />
        </label>
        {previewText && (
          <p className={previewText.tone === "ok" ? "notice" : "error"} role="status" dir="auto">{previewText.text}</p>
        )}
        <button type="submit" className="secondary" disabled={!preview?.ok} aria-describedby={otp ? "sms-otp" : undefined}>
          {q.pasteSubmit}
        </button>
        {otp && <span id="sms-otp" className="disabled-reason">{t.errors.smsOtp}</span>}
      </ActionForm>
    </details>
  );
}
