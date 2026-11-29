import { NNBSP, moneyParts } from "@/lib/format";

/**
 * Montant affiché — composant unique de la charte v1.1.
 * Le nombre (avec son signe) est isolé en gauche-à-droite par <bdi dir="ltr"> ;
 * la devise est hors du bloc et suit le sens de la page (à droite en français,
 * à gauche en arabe). Utilisable côté serveur comme côté navigateur.
 */
export function Money({
  value,
  currency,
  locale = "fr-FR",
  sign = "",
  className = "",
}: {
  value: number | string;
  currency: string;
  locale?: string;
  sign?: "" | "+" | "−";
  className?: string;
}) {
  const parts = moneyParts(value, currency, locale, sign);
  return (
    <span className={`money ${className}`.trim()}>
      <bdi dir="ltr" className="money-num">{parts.number}</bdi>
      {NNBSP}
      <span className="money-cur">{parts.currency}</span>
    </span>
  );
}
