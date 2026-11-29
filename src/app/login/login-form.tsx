"use client";

import { useActionState, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { requestPasswordReset, signIn, type FormState } from "./actions";

const initial: FormState = {};

export function LoginForm({ message }: { message?: "deleted" | "linkExpired" }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"login" | "reset">(message === "linkExpired" ? "reset" : "login");
  const [loginState, loginAction, loggingIn] = useActionState(signIn, initial);
  const [resetState, resetAction, resetting] = useActionState(requestPasswordReset, initial);
  const kind = message === "linkExpired" ? "error" : "notice";

  return (
    <>
      <h2>{mode === "login" ? t.login.welcome : t.login.forgotTitle}</h2>
      <p className="muted">{mode === "login" ? t.login.intro : t.login.forgotIntro}</p>
      {message && (
        <p className={kind} role={kind === "error" ? "alert" : "status"} style={{ marginBottom: 14 }}>
          {t.login[message]}
        </p>
      )}
      {mode === "login" ? (
        <form action={loginAction} className="stack">
          <label>
            {t.login.email}
            <input name="email" type="email" autoComplete="username" placeholder={t.login.emailPlaceholder} required />
          </label>
          <label>
            {t.login.password}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {loginState.error && <p className="error" role="alert">{loginState.error}</p>}
          <button type="submit" disabled={loggingIn} className="btn-block">
            {loggingIn ? t.login.submitting : t.login.submit}
          </button>
          <button type="button" className="link-btn" onClick={() => setMode("reset")}>
            {t.login.forgotLink}
          </button>
        </form>
      ) : (
        <form action={resetAction} className="stack">
          <label>
            {t.login.email}
            <input name="email" type="email" autoComplete="username" placeholder={t.login.emailPlaceholder} required />
          </label>
          {resetState.notice && <p className="notice">{resetState.notice}</p>}
          <button type="submit" disabled={resetting} className="btn-block">{t.login.sendLink}</button>
          <button type="button" className="link-btn" onClick={() => setMode("login")}>
            {t.login.back}
          </button>
        </form>
      )}
    </>
  );
}
