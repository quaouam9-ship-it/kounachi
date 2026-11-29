"use client";

import { useState, useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import {
  confirmMfaEnrollment,
  disableMfa,
  startMfaEnrollment,
  type EnrollState,
} from "./mfa-actions";

export function MfaSection({ enabled }: { enabled: boolean }) {
  const [enroll, setEnroll] = useState<EnrollState | null>(null);
  const [pending, startTransition] = useTransition();

  if (enabled) {
    return (
      <div className="stack" style={{ display: "grid", gap: 10 }}>
        <p className="notice">Double authentification activée : un code est demandé à chaque connexion.</p>
        <details className="reveal">
          <summary>Désactiver la double authentification</summary>
          <ActionForm action={disableMfa} style={{ marginTop: 10 }}>
            <label>
              Code à 6 chiffres de votre application
              <input name="code" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
            </label>
            <button type="submit" className="danger">Désactiver</button>
          </ActionForm>
        </details>
      </div>
    );
  }

  if (enroll?.factorId && enroll.qr) {
    return (
      <div style={{ display: "grid", gap: 10 }}>
        <p className="muted">
          1. Scannez ce QR code avec une application d'authentification (Google Authenticator,
          Microsoft Authenticator, 1Password…).
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={enroll.qr}
          alt="QR code de double authentification"
          width={200}
          height={200}
          className="qr"
        />
        <p className="muted">
          Impossible de scanner ? Saisissez cette clé : <code className="secret">{enroll.secret}</code>
        </p>
        <ActionForm action={confirmMfaEnrollment}>
          <input type="hidden" name="factor_id" value={enroll.factorId} />
          <label>
            2. Code à 6 chiffres affiché par l'application
            <input name="code" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
          </label>
          <button type="submit">Activer</button>
        </ActionForm>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p className="muted">
        Double authentification désactivée. Activez-la pour qu'un mot de passe volé ne suffise pas à
        accéder à vos finances.
      </p>
      {enroll?.error && <p className="error" role="alert">{enroll.error}</p>}
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(async () => setEnroll(await startMfaEnrollment()))}
      >
        Activer la double authentification
      </button>
    </div>
  );
}
