"use client";

import { useActionState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { useI18n } from "@/components/i18n-provider";
import { fmt } from "@/lib/i18n/dict";
import { deleteMyAccount, type DeleteState } from "./actions";

export function DeleteAccountForm() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState(deleteMyAccount, {} as DeleteState);
  return (
    <form action={action} className="stack">
      <p className="muted" style={{ marginTop: 0 }}>{t.settings.deleteIntro}</p>
      <label>
        {t.login.password}
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <label>
        {fmt(t.settings.typeWord, { word: t.settings.deleteWord })}
        <input name="confirm" required autoComplete="off" />
      </label>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      {pending ? (
        <>
          <p className="pending-note" role="status">{t.common.processing}</p>
          <button type="button" className="danger" disabled>{t.settings.deleteButton}</button>
        </>
      ) : (
        <ConfirmButton className="danger" message={t.confirm.account}>
          {t.settings.deleteButton}
        </ConfirmButton>
      )}
    </form>
  );
}
