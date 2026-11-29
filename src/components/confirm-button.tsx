"use client";

import { useRef } from "react";
import { useI18n } from "./i18n-provider";
import { IconTrash } from "./icons";

/**
 * Bouton qui demande confirmation avant une suppression.
 * Par défaut, il soumet le formulaire qui le contient une fois confirmé ;
 * `onConfirm` permet une autre action (ex. effacer une saisie locale).
 */
export function ConfirmButton({
  message,
  children,
  className,
  label,
  onConfirm,
}: {
  message: string;
  children: React.ReactNode;
  className?: string;
  label?: string;
  onConfirm?: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const confirm = () => {
    dialog.current?.close();
    if (onConfirm) onConfirm();
    else trigger.current?.form?.requestSubmit();
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        onClick={() => dialog.current?.showModal()}
      >
        {children}
      </button>
      <dialog
        ref={dialog}
        className="confirm-dialog"
        aria-labelledby="confirm-title"
        onClick={(e) => {
          // Un clic à côté de la fenêtre l'annule.
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className="confirm-body">
          <span className="chip-icon danger"><IconTrash /></span>
          <h2 id="confirm-title">{t.confirm.title}</h2>
          <p dir="auto">{message}</p>
          <p className="muted small">{t.confirm.irreversible}</p>
          <div className="confirm-actions">
            <button type="button" className="secondary" autoFocus onClick={() => dialog.current?.close()}>
              {t.common.cancel}
            </button>
            <button type="button" className="danger" onClick={confirm}>
              {t.confirm.yes}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
