/** Devises proposées. La base accepte tout code ISO à 3 lettres. */
export const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD", "MAD", "XOF"] as const;

export function formatMoney(value: number | string, currency = "EUR", locale = "fr-FR") {
  const n = typeof value === "string" ? Number(value) : value;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}
