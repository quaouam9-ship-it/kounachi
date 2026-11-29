"use client";

import { useActionState } from "react";

export type ActionState = { error?: string; notice?: string };
type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/**
 * Formulaire relié à une Server Action qui RENVOIE ses erreurs au lieu de les
 * lancer : le message s'affiche sous le formulaire, sans page d'erreur.
 */
export function ActionForm({
  action,
  children,
  className = "stack",
  style,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={className} style={style} aria-busy={pending}>
      <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0, display: "contents" }}>
        {children}
      </fieldset>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      {state.notice && <p className="notice" role="status">{state.notice}</p>}
    </form>
  );
}
