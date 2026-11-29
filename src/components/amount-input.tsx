import type { InputHTMLAttributes } from "react";

/**
 * Champ de montant (charte v1.1) : clavier numérique, chiffres ٠–٩ convertis
 * en 0–9 pendant la frappe (DigitNormalizer), nombre écrit de gauche à droite
 * même en arabe. Le serveur normalise de nouveau (cleanAmountInput / Zod).
 */
export function AmountInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      pattern="[0-9]+([.,][0-9]{1,2})?"
      dir="ltr"
      className={`amount-field ${className}`.trim()}
      {...props}
    />
  );
}
