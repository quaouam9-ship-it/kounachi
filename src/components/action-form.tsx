"use client";

import { createContext, useActionState, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useI18n } from "./i18n-provider";

/**
 * Résultat d'une Server Action. `field` nomme le champ concerné par l'erreur :
 * le message s'affiche alors sous ce champ (si le formulaire contient un
 * <FieldError name=…>), sinon en bas du formulaire.
 */
export type ActionState = { error?: string; notice?: string; field?: string };
type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

type FieldCtx = {
  formId: string;
  field?: string;
  error?: string;
  register: (name: string) => () => void;
};
const FieldErrorContext = createContext<FieldCtx | null>(null);

export const fieldErrorId = (formId: string, name: string) => `${formId}-${name}-error`;

/**
 * Marque un champ en erreur (aria-invalid, bordure d'erreur) et relie le
 * message (aria-describedby). Partagé par ActionForm et la saisie rapide.
 */
export function useFieldInvalid(
  formRef: React.RefObject<HTMLFormElement | null>,
  formId: string,
  field: string | undefined,
  active: boolean,
  hasSlot: boolean,
) {
  useLayoutEffect(() => {
    const form = formRef.current;
    if (!form || !field || !active) return;
    const el = form.elements.namedItem(field);
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
    const describedBy = el.getAttribute("aria-describedby");
    el.setAttribute("aria-invalid", "true");
    if (hasSlot) el.setAttribute("aria-describedby", [describedBy, fieldErrorId(formId, field)].filter(Boolean).join(" "));
    if (el.type !== "hidden") el.focus({ preventScroll: false });
    return () => {
      el.removeAttribute("aria-invalid");
      if (describedBy) el.setAttribute("aria-describedby", describedBy);
      else el.removeAttribute("aria-describedby");
    };
  }, [formRef, formId, field, active, hasSlot]);
}

/**
 * Formulaire relié à une Server Action qui RENVOIE ses erreurs au lieu de les
 * lancer : le message s'affiche sous le champ concerné, ou sous le formulaire,
 * sans page d'erreur. Pendant l'envoi, les boutons sont désactivés et une
 * phrase explique pourquoi.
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
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState(action, {});
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const slots = useRef(new Set<string>());
  const [dismissed, setDismissed] = useState(false);
  const [, startTransition] = useTransition();
  useEffect(() => {
    setDismissed(false);
    // Succès : on vide le formulaire. En cas d'erreur, la saisie reste en place.
    if (state.notice && !state.error) formRef.current?.reset();
  }, [state]);

  const field = state.error ? state.field : undefined;
  const inline = !!field && slots.current.has(field);
  useFieldInvalid(formRef, formId, field, !dismissed, inline);

  const ctx: FieldCtx = {
    formId,
    field: dismissed ? undefined : field,
    error: state.error,
    register: (name) => {
      slots.current.add(name);
      return () => slots.current.delete(name);
    },
  };

  return (
    <FieldErrorContext.Provider value={ctx}>
      <form
        ref={formRef}
        action={formAction}
        className={className}
        style={style}
        aria-busy={pending}
        onSubmit={(e) => {
          // Envoi manuel : React ne réinitialise pas le formulaire, donc une
          // saisie refusée n'est pas perdue.
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
          const data = new FormData(e.currentTarget, submitter);
          startTransition(() => formAction(data));
        }}
        onInput={(e) => {
          // L'erreur d'un champ disparaît dès qu'on le corrige.
          if (field && (e.target as HTMLInputElement).name === field) setDismissed(true);
        }}
      >
        <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0, display: "contents" }}>
          {children}
        </fieldset>
        {pending && <p className="pending-note" role="status">{t.common.sending}</p>}
        {state.error && !inline && <p className="error" role="alert">{state.error}</p>}
        {state.notice && <p className="notice" role="status">{state.notice}</p>}
      </form>
    </FieldErrorContext.Provider>
  );
}

/** Emplacement du message d'erreur d'un champ, à placer juste sous ce champ. */
export function FieldError({ name }: { name: string }) {
  const ctx = useContext(FieldErrorContext);
  const register = ctx?.register;
  useLayoutEffect(() => register?.(name), [register, name]);
  if (!ctx || ctx.field !== name || !ctx.error) return null;
  return (
    <span id={fieldErrorId(ctx.formId, name)} className="field-error" role="alert">
      {ctx.error}
    </span>
  );
}
