"use client";

import { useActionState, useState } from "react";
import { IconCheck, IconLock, IconX } from "@/components/icons";
import { useI18n } from "@/components/i18n-provider";
import { fmt } from "@/lib/i18n/dict";
import { generateBankToken, removeBankToken, type TokenState } from "../bank-actions";

/**
 * Jeton du téléphone : généré sur le serveur, affiché UNE fois pour être copié
 * dans Raccourcis / MacroDroid / Tasker ; seule son empreinte est stockée.
 */
export function BankToken({ since, endpoint }: { since: string | null; endpoint: string }) {
  const { t } = useI18n();
  const b = t.bank;
  const [created, generate, generating] = useActionState(generateBankToken, {} as TokenState);
  const [revoked, revoke, revoking] = useActionState(removeBankToken, {} as TokenState);
  const [copied, setCopied] = useState<string | null>(null);
  // Affiché tant qu'il est actif (après révocation, `since` repasse à null).
  const token = created.token && since ? created.token : null;

  async function copy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="stack bank-token">
      <p className="field-label" style={{ margin: 0 }}><IconLock /> {b.tokenTitle}</p>
      <p className="muted small" style={{ margin: 0 }}>
        {since ? fmt(b.tokenActive, { date: since }) : b.tokenNone}
      </p>

      {token && since && (
        <div className="token-box" role="status">
          <code className="secret" dir="ltr">{token}</code>
          <button type="button" className="secondary" onClick={() => copy(token, "token")}>
            {copied === "token" ? <><IconCheck /> {b.tokenCopied}</> : b.tokenCopy}
          </button>
          <p className="muted small" style={{ margin: 0 }}>{b.tokenOnce}</p>
        </div>
      )}

      <div className="link-row">
        <form action={generate}>
          <button type="submit" className="secondary" disabled={generating}>
            {since ? b.tokenRegenerate : b.tokenGenerate}
          </button>
        </form>
        {since && (
          <form action={revoke}>
            <button type="submit" className="secondary" disabled={revoking}><IconX /> {b.tokenRevoke}</button>
          </form>
        )}
      </div>
      {(generating || revoking) && <p className="pending-note" role="status">{t.common.processing}</p>}
      {created.error && <p className="error" role="alert">{created.error}</p>}
      {revoked.error && <p className="error" role="alert">{revoked.error}</p>}
      {revoked.notice && !since && <p className="notice" role="status">{revoked.notice}</p>}

      <p className="field-label" style={{ margin: "6px 0 0" }}>{b.endpoint}</p>
      <div className="token-box">
        <code className="secret" dir="ltr">{endpoint}</code>
        <button type="button" className="secondary" onClick={() => copy(endpoint, "url")}>
          {copied === "url" ? <><IconCheck /> {b.tokenCopied}</> : b.tokenCopy}
        </button>
      </div>

      <details className="reveal">
        <summary>{b.guideTitle}</summary>
        <ul className="bank-guide">
          <li dir="auto">{b.guideIos}</li>
          <li dir="auto">{b.guideAndroid}</li>
          <li dir="auto">{b.guideNote}</li>
        </ul>
      </details>
    </div>
  );
}
