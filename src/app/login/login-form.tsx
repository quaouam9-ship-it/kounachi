"use client";

import { useActionState, useState } from "react";
import { requestPasswordReset, signIn, type FormState } from "./actions";

const initial: FormState = {};

export function LoginForm({
  message,
}: {
  message?: { text: string; kind: "notice" | "error" };
}) {
  const [mode, setMode] = useState<"login" | "reset">(message?.kind === "error" ? "reset" : "login");
  const [loginState, loginAction, loggingIn] = useActionState(signIn, initial);
  const [resetState, resetAction, resetting] = useActionState(requestPasswordReset, initial);

  return (
    <main className="auth-page">
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Finance AI</h1>
        {message && (
          <p className={message.kind} role={message.kind === "error" ? "alert" : "status"}>
            {message.text}
          </p>
        )}
        {mode === "login" ? (
          <form action={loginAction} className="stack">
            <p className="muted">Connectez-vous à votre espace personnel.</p>
            <label>
              E-mail
              <input name="email" type="email" autoComplete="username" required />
            </label>
            <label>
              Mot de passe
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            {loginState.error && <p className="error" role="alert">{loginState.error}</p>}
            <button type="submit" disabled={loggingIn}>
              {loggingIn ? "Connexion…" : "Se connecter"}
            </button>
            <button type="button" className="secondary" onClick={() => setMode("reset")}>
              Mot de passe oublié ?
            </button>
          </form>
        ) : (
          <form action={resetAction} className="stack">
            <p className="muted">Recevez un lien pour choisir un nouveau mot de passe.</p>
            <label>
              E-mail
              <input name="email" type="email" autoComplete="username" required />
            </label>
            {resetState.notice && <p className="notice">{resetState.notice}</p>}
            <button type="submit" disabled={resetting}>Envoyer le lien</button>
            <button type="button" className="secondary" onClick={() => setMode("login")}>
              Retour à la connexion
            </button>
          </form>
        )}
        <p className="muted">
          Les comptes sont créés sur invitation. Chaque personne a ses propres identifiants :
          ne partagez jamais votre mot de passe.
        </p>
      </div>
    </main>
  );
}
