/** Devises proposées (dirham en premier). La base accepte tout code ISO à 3 lettres. */
export const CURRENCIES = ["MAD", "EUR", "USD", "GBP", "CAD", "CHF", "XOF"] as const;
export const DEFAULT_CURRENCY = "MAD";

/** Fuseau horaire de l'application : les dates « aujourd'hui » et « ce mois-ci » suivent l'heure marocaine. */
export const APP_TIMEZONE = "Africa/Casablanca";

// Isolement « gauche à droite » (U+2066 … U+2069) : en arabe, le signe et les
// chiffres restent ensemble au lieu d'être réordonnés par le sens d'écriture.
const LTR = (s: string) => `⁦${s}⁩`;

/**
 * Montant formaté. Les chiffres suivent toujours le format « 1 250,00 » (usage au Maroc).
 * `sign` ajoute « + » ou « − » devant le nombre.
 */
export function formatMoney(
  value: number | string,
  currency: string = DEFAULT_CURRENCY,
  locale = "fr-FR",
  sign: "" | "+" | "−" = "",
) {
  const n = typeof value === "string" ? Number(value) : value;
  const arabic = locale.startsWith("ar");
  // Au Maroc, on écrit « 1 250,00 DH » (ou « 1 250,00 درهم » en arabe) plutôt que « MAD ».
  if (currency === "MAD") {
    const amount = sign + new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    return arabic ? `${LTR(amount)} درهم` : `${amount} DH`;
  }
  let text: string;
  try {
    text = sign + new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(n);
  } catch {
    text = `${sign}${n.toFixed(2)} ${currency}`;
  }
  return arabic ? LTR(text) : text;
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
