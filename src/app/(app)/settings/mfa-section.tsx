"use client";

import { useState, useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import { useI18n } from "@/components/i18n-provider";
import {
  confirmMfaEnrollment,
  disableMfa,
  startMfaEnrollment,
  type EnrollState,
} from "./mfa-actions";

export function MfaSection({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const m = t.mfaSettings;
  const [enroll, setEnroll] = useState<EnrollState | null>(null);
  const [pending, startTransition] = useTransition();

  if (enabled) {
    return (
      <div className="stack">
        <p className="notice">{m.enabled}</p>
        <details className="reveal">
          <summary>{m.disableTitle}</summary>
          <ActionForm action={disableMfa} style={{ marginTop: 10 }}>
            <label>
              {m.codeFromApp}
              <input name="code" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
            </label>
            <button type="submit" className="danger">{m.disable}</button>
          </ActionForm>
        </details>
      </div>
    );
  }

  if (enroll?.factorId && enroll.qr) {
    return (
      <div className="stack">
        <p className="muted">{m.scan}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={enroll.qr} alt={m.qrAlt} width={200} height={200} className="qr" />
        <p className="muted">
          {m.cantScan} <code className="secret">{enroll.secret}</code>
        </p>
        <ActionForm action={confirmMfaEnrollment}>
          <input type="hidden" name="factor_id" value={enroll.factorId} />
          <label>
            {m.step2}
            <input name="code" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
          </label>
          <button type="submit" className="secondary">{m.activate}</button>
        </ActionForm>
      </div>
    );
  }

  return (
    <div className="stack">
      <p className="muted">{m.disabledText}</p>
      {enroll?.error && <p className="error" role="alert">{enroll.error}</p>}
      {pending && <p className="pending-note" role="status">{t.common.processing}</p>}
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() => startTransition(async () => setEnroll(await startMfaEnrollment()))}
      >
        {m.enableButton}
      </button>
    </div>
  );
}
