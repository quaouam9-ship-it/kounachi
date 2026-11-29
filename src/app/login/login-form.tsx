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
    <>
      {mode === "login" ? (
        <>
          <h2>Bon retour</h2>
          <p className="muted">Connectez-vous à votre espace personnel.</p>
        </>
      ) : (
        <>
          <h2>Mot de passe oublié</h2>
          <p className="muted">Recevez un lien pour choisir un nouveau mot de passe.</p>
        </>
      )}
      {message && (
        <p className={message.kind} role={message.kind === "error" ? "alert" : "status"} style={{ marginBottom: 14 }}>
          {message.text}
        </p>
      )}
      {mode === "login" ? (
        <form action={loginAction} className="stack">
          <label>
            E-mail
            <input name="email" type="email" autoComplete="username" placeholder="vous@exemple.com" required />
          </label>
          <label>
            Mot de passe
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {loginState.error && <p className="error" role="alert">{loginState.error}</p>}
          <button type="submit" disabled={loggingIn} className="btn-block">
            {loggingIn ? "Connexion…" : "Se connecter"}
          </button>
          <button type="button" className="link-btn" onClick={() => setMode("reset")}>
            Mot de passe oublié ?
          </button>
        </form>
      ) : (
        <form action={resetAction} className="stack">
          <label>
            E-mail
            <input name="email" type="email" autoComplete="username" placeholder="vous@exemple.com" required />
          </label>
          {resetState.notice && <p className="notice">{resetState.notice}</p>}
          <button type="submit" disabled={resetting} className="btn-block">Envoyer le lien</button>
          <button type="button" className="link-btn" onClick={() => setMode("login")}>
            Retour à la connexion
          </button>
        </form>
      )}
    </>
  );
}
