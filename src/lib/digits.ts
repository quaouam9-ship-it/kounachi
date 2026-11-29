/**
 * Chiffres saisis au clavier arabe : ٠–٩ (arabe oriental) et ۰–۹ (persan)
 * deviennent 0–9 ; le séparateur décimal arabe « ٫ » devient « , » et le
 * séparateur de milliers « ٬ » est retiré. Partagé navigateur / serveur.
 */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ",")
    .replace(/٬/g, "")
    .replace(/−/g, "-");
}

/** Montant saisi (« ١٢٠٠٫٥٠ », « 1 200,50 ») → chaîne prête pour Number(). */
export function cleanAmountInput(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return toLatinDigits(value).replace(/[\s  ]/g, "").replace(",", ".");
}
