/** Devises proposées (dirham en premier). La base accepte tout code ISO à 3 lettres. */
export const CURRENCIES = ["MAD", "EUR", "USD", "GBP", "CAD", "CHF", "XOF"] as const;
export const DEFAULT_CURRENCY = "MAD";

/** Fuseau horaire de l'application : les dates « aujourd'hui » et « ce mois-ci » suivent l'heure marocaine. */
export const APP_TIMEZONE = "Africa/Casablanca";

// ---------------------------------------------------------------------------
// Montants — règle unique de la charte v1.1 (écran : <Money>, textes : formatMoney)
// - chiffres 0–9, milliers séparés par une espace fine insécable (U+202F),
//   virgule décimale : « 1 435,10 » ;
// - signe collé au nombre, vrai signe moins « − » (U+2212) ;
// - le nombre est isolé en gauche-à-droite ; la devise (DH / درهم, €…) est
//   HORS de ce bloc et suit le sens de lecture de la page.
// ---------------------------------------------------------------------------
export const NNBSP = " ";
const LRI = "⁦";
const PDI = "⁩";

const CURRENCY_LABELS: Record<string, { fr: string; ar: string }> = {
  MAD: { fr: "DH", ar: "درهم" },
  EUR: { fr: "€", ar: "€" },
  USD: { fr: "$", ar: "$" },
  GBP: { fr: "£", ar: "£" },
};

export function currencyLabel(currency: string, locale = "fr-FR") {
  const labels = CURRENCY_LABELS[currency];
  return labels ? (locale.startsWith("ar") ? labels.ar : labels.fr) : currency;
}

/** Partie chiffrée d'un montant : « −1 435,10 » (signe explicite ou négatif). */
export function formatAmountNumber(value: number | string, sign: "" | "+" | "−" = "") {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = Number.isFinite(n) ? n : 0;
  const prefix = sign || (safe < 0 ? "−" : "");
  const [int, dec] = Math.abs(safe).toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
  return `${prefix}${grouped},${dec}`;
}

/** Les deux morceaux d'un montant, partagés par <Money> et formatMoney. */
export function moneyParts(value: number | string, currency: string = DEFAULT_CURRENCY, locale = "fr-FR", sign: "" | "+" | "−" = "") {
  return { number: formatAmountNumber(value, sign), currency: currencyLabel(currency, locale) };
}

/**
 * Montant en TEXTE (messages, rappels, confirmations). En arabe, le nombre est
 * isolé en gauche-à-droite (U+2066 … U+2069) et la devise reste dehors.
 */
export function formatMoney(
  value: number | string,
  currency: string = DEFAULT_CURRENCY,
  locale = "fr-FR",
  sign: "" | "+" | "−" = "",
) {
  const { number, currency: label } = moneyParts(value, currency, locale, sign);
  return locale.startsWith("ar") ? `${LRI}${number}${PDI}${NNBSP}${label}` : `${number}${NNBSP}${label}`;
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
