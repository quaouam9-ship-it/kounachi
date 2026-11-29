"use client";

import { useActionState } from "react";
import { deleteMyAccount, type DeleteState } from "./actions";

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState(deleteMyAccount, {} as DeleteState);
  return (
    <form action={action} className="stack">
      <p className="muted" style={{ marginTop: 0 }}>
        Supprime définitivement votre compte et toutes vos données (comptes, transactions,
        budgets, objectifs, conversations). Les autres utilisateurs ne sont pas affectés.
        Pensez à exporter vos données avant.
      </p>
      <label>
        Mot de passe
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <label>
        Tapez SUPPRIMER pour confirmer
        <input name="confirm" required autoComplete="off" />
      </label>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <button type="submit" className="danger" disabled={pending}>
        Supprimer définitivement mon compte
      </button>
    </form>
  );
}
