"use client";

import { useId, useRef } from "react";
import { useI18n } from "./i18n-provider";
import { IconArchive, IconTrash } from "./icons";

/**
 * Bouton qui demande confirmation avant une action sensible.
 * Par défaut : suppression (définitive). `variant="archive"` : action
 * réversible, sans icône poubelle ni mention « définitive ».
 * Il soumet le formulaire qui le contient une fois confirmé ; `onConfirm`
 * permet une autre action (ex. effacer une saisie locale).
 */
export function ConfirmButton({
  message,
  children,
  className,
  label,
  onConfirm,
  variant = "delete",
  title,
  confirmLabel,
  dismissLabel,
}: {
  message: string;
  children: React.ReactNode;
  className?: string;
  label?: string;
  onConfirm?: () => void;
  variant?: "delete" | "archive";
  /** Titre et bouton de confirmation personnalisés (ex. « Clôturer cette dette ? »). */
  title?: string;
  confirmLabel?: string;
  /** Libellé du bouton qui referme sans rien faire (par défaut « Annuler »). */
  dismissLabel?: string;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const archive = variant === "archive";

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
        aria-labelledby={titleId}
        onClick={(e) => {
          // Un clic à côté de la fenêtre l'annule.
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className="confirm-body">
          <span className={`chip-icon ${archive ? "gold" : "danger"}`}>{archive ? <IconArchive /> : <IconTrash />}</span>
          <h2 id={titleId}>{title ?? (archive ? t.confirm.archiveTitle : t.confirm.title)}</h2>
          <p dir="auto">{message}</p>
          {!archive && <p className="muted small">{t.confirm.irreversible}</p>}
          <div className="confirm-actions">
            <button type="button" className="secondary" autoFocus onClick={() => dialog.current?.close()}>
              {dismissLabel ?? t.common.cancel}
            </button>
            <button type="button" className={archive ? "" : "danger"} onClick={confirm}>
              {confirmLabel ?? (archive ? t.confirm.archiveYes : t.confirm.yes)}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
