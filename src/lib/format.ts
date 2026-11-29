/** Devises proposées (dirham en premier). La base accepte tout code ISO à 3 lettres. */
export const CURRENCIES = ["MAD", "EUR", "USD", "GBP", "CAD", "CHF", "XOF"] as const;
export const DEFAULT_CURRENCY = "MAD";

/** Fuseau horaire de l'application : les dates « aujourd'hui » et « ce mois-ci » suivent l'heure marocaine. */
export const APP_TIMEZONE = "Africa/Casablanca";

export function formatMoney(value: number | string, currency: string = DEFAULT_CURRENCY, locale = "fr-FR") {
  const n = typeof value === "string" ? Number(value) : value;
  // Au Maroc, on écrit « 1 250,00 DH » plutôt que « 1 250,00 MAD ».
  if (currency === "MAD") {
    const amount = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    return `${amount} DH`;
  }
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** Date AAAA-MM-JJ à l'heure marocaine (décalage de `offsetDays` jours). */
export function localDate(offsetDays = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );
}

/** Heure actuelle (0-23) à l'heure marocaine. */
export function localHour() {
  return Number(
    new Intl.DateTimeFormat("fr-FR", { hour: "numeric", hour12: false, timeZone: APP_TIMEZONE }).format(new Date()),
  );
}
