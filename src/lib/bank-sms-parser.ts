// Lecture déterministe d'un SMS bancaire marocain (français ou arabe).
// - Aucun appel externe, aucune IA : des règles simples et testées.
// - Filtre OTP strict : tout message contenant un code de sécurité est rejeté
//   AVANT toute analyse ; rien n'en est gardé.
// - Seuls des champs comptables ressortent (sens, montant, devise, banque,
//   libellé court, date) ; les numéros de carte ou de compte sont effacés.
// Fichier sans dépendance serveur : utilisable dans le navigateur (aperçu du
// collage) comme sur le serveur (route d'ingestion, actions).
import { toLatinDigits } from "./digits";

export type BankOperationKind = "withdrawal" | "income" | "expense";

export type ParsedBankSms = {
  operation_kind: BankOperationKind;
  amount: number;
  currency: string;
  bank_label: string;
  merchant_or_ref: string;
  /** ISO 8601 (heure du Maroc) si une date figure dans le message, sinon null. */
  occurred_at: string | null;
};

export type ParseResult =
  | { ok: true; data: ParsedBankSms }
  | { ok: false; reason: "otp" | "empty" | "no_amount" | "unrecognized" };

export const MAX_SMS_LENGTH = 1000;

/** Texte de travail : chiffres latins, espaces simples, sans accents, en minuscules. */
function normalize(text: string) {
  return toLatinDigits(text)
    .replace(/[   ]/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // accents latins seulement
    .normalize("NFC") // recompose l'arabe (أ, إ, آ)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Codes de sécurité : rejet immédiat, sans rien enregistrer.
const OTP_PATTERNS = [
  /\botp\b/,
  /code de confirmation/,
  /code (de )?(securite|validation|verification|activation|d'authentification)/,
  /code secret/,
  /3d[ -]?secure/,
  /mot de passe (a usage unique|temporaire)/,
  /one[- ]time (password|code)/,
  /كود/,
  /رمز التحقق/,
  /رمز (الأمان|السري|التأكيد)/,
  /الرمز السري/,
];

export function containsOtp(text: string) {
  const n = normalize(text);
  return OTP_PATTERNS.some((re) => re.test(n));
}

const BANKS: { label: string; re: RegExp }[] = [
  { label: "CIH", re: /\bcih\b/ },
  { label: "Attijariwafa", re: /attijari|التجاري وفا/ },
  { label: "BCP", re: /\bbcp\b|banque populaire|chaabi|البنك الشعبي/ },
  { label: "Bank of Africa", re: /bank of africa|\bboa\b|bmce|بنك افريقيا|بنك إفريقيا/ },
  { label: "Al Barid Bank", re: /al ?barid|baridbank|البريد بنك|بريد بنك/ },
  { label: "Cash Plus", re: /cash ?plus|كاش بلوس/ },
  { label: "Wafacash", re: /wafa ?cash/ },
  { label: "Crédit Agricole", re: /credit agricole|القرض الفلاحي/ },
  { label: "Société Générale", re: /societe generale|\bsgma\b/ },
  { label: "Crédit du Maroc", re: /credit du maroc|\bcdm\b/ },
  { label: "BMCI", re: /\bbmci\b/ },
  { label: "CFG Bank", re: /cfg ?bank/ },
];

const WITHDRAWAL = /retrait|\bgab\b|\bdab\b|guichet automatique|سحب|الشباك الآلي|الصراف/;
const INCOME = /virement recu|vir(ement)? recu|a ete credite|credite de|credit de votre compte|credit en votre faveur|versement (recu|effectue sur votre compte)|reception d'un virement|vous avez recu|salaire|تم إيداع|تم ايداع|إيداع|ايداع|تحويل وارد|توصلتم|تم تحويل مبلغ .* إلى حسابكم|دائن/;
const EXPENSE = /paiement|achat|a ete debite|debite de|debit de votre compte|prelevement|virement emis|virement effectue|virement envoye|facture|reglement|transfert envoye|تم أداء|تم اداء|أداء|اداء|شراء|خصم|مدين|تحويل صادر|اقتطاع/;

// Montant suivi (ou précédé) de la devise. Milliers : espace, point ou virgule.
const NUM = String.raw`(\d{1,3}(?:[ .,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const CUR = String.raw`(dhs?|mad|dirhams?|درهم|دراهم|eur|€)`;
const AMOUNT_AFTER = new RegExp(`${NUM}\\s*${CUR}(?![a-z])`, "g");
// Pas de « lookbehind » (?<!…) : ce module est aussi chargé dans le navigateur
// (Coller un SMS) et Safari < 16.4 refuse toute la page à cause de cette syntaxe.
// La lettre qui précède la devise est vérifiée dans findAmount.
const AMOUNT_BEFORE = new RegExp(`${CUR}\\s*:?\\s*${NUM}`, "g");
const BALANCE = /(solde|disponible|plafond|رصيد|الرصيد)[^0-9]{0,25}$/;

/** « 1 500,00 », « 1.500,00 », « 1,500.00 », « 500.5 » → nombre. */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/\s/g, "");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  const decimalAt = Math.max(lastDot, lastComma);
  if (decimalAt >= 0 && s.length - decimalAt - 1 <= 2) {
    s = s.slice(0, decimalAt).replace(/[.,]/g, "") + "." + s.slice(decimalAt + 1);
  } else {
    s = s.replace(/[.,]/g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function findAmount(n: string): { amount: number; currency: string } | null {
  const candidates: { index: number; num: string; cur: string }[] = [];
  for (const m of n.matchAll(AMOUNT_AFTER)) candidates.push({ index: m.index!, num: m[1], cur: m[2] });
  for (const m of n.matchAll(AMOUNT_BEFORE)) {
    if (m.index! > 0 && /[a-z]/.test(n[m.index! - 1])) continue; // devise collée à un mot
    candidates.push({ index: m.index!, num: m[2], cur: m[1] });
  }
  candidates.sort((a, b) => a.index - b.index);
  for (const c of candidates) {
    // On ignore le solde affiché après l'opération.
    if (BALANCE.test(n.slice(Math.max(0, c.index - 30), c.index))) continue;
    const amount = parseAmount(c.num);
    if (amount == null) continue;
    const currency = c.cur === "eur" || c.cur === "€" ? "EUR" : "MAD";
    return { amount, currency };
  }
  return null;
}

/** Première occurrence : retrait, sinon le premier des mots « crédit » / « débit » rencontrés. */
function findKind(n: string): BankOperationKind | null {
  if (WITHDRAWAL.test(n)) return "withdrawal";
  const inc = n.search(INCOME);
  const exp = n.search(EXPENSE);
  if (inc < 0 && exp < 0) return null;
  if (inc < 0) return "expense";
  if (exp < 0) return "income";
  return inc < exp ? "income" : "expense";
}

/** Date JJ/MM/AAAA (ou AA), heure facultative → ISO à l'heure du Maroc (UTC+1). */
function findDate(n: string): string | null {
  const m = n.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b(?:\D{0,6}(\d{1,2})[:h](\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h = "12", mi = "00"] = m;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const day = Number(d);
  const month = Number(mo);
  if (month < 1 || month > 12 || day < 1 || day > 31 || Number(h) > 23 || Number(mi) > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1) return null;
  const pad = (v: number | string) => String(v).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}T${pad(h)}:${pad(mi)}:00+01:00`;
}

/** Libellé court (commerçant, émetteur, référence) sans numéro de carte ni de compte. */
function findLabel(original: string, kind: BankOperationKind): string {
  const text = toLatinDigits(original).replace(/\s+/g, " ");
  const patterns =
    kind === "income"
      ? [/(?:de la part de|emetteur\s*:?|émetteur\s*:?|donneur d'ordre\s*:?|من طرف|من)\s+([^\n,.;:]{2,40})/i]
      : [/(?:chez|aupr[eè]s de|marchand\s*:?|commer[cç]ant\s*:?|b[ée]n[ée]ficiaire\s*:?|lieu\s*:?|عند|لدى|لفائدة)\s+([^\n,.;:]{2,40})/i];
  if (kind !== "income") patterns.push(/\b(?:facture|paiement)\s+([A-Z][A-Za-z&' -]{2,30})/);
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const clean = m[1]
        .replace(/\*+\d*|\d{4,}/g, "")
        // Fin du libellé : mot de liaison, date ou montant (\b ne marche pas en arabe).
        .replace(/(^|\s)(le|du|en date|au|a|à|d'un|pour|sur|montant|بتاريخ|في|يوم|بمبلغ)(\s|$).*$/i, "")
        .replace(/\s*\d{1,2}[/.-]\d{1,2}.*$/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (clean.length >= 2) return clean.slice(0, 40);
    }
  }
  return "";
}

export function parseBankSms(text: string): ParseResult {
  if (!text || !text.trim()) return { ok: false, reason: "empty" };
  const clipped = text.slice(0, MAX_SMS_LENGTH);
  if (containsOtp(clipped)) return { ok: false, reason: "otp" };
  const n = normalize(clipped);
  const kind = findKind(n);
  if (!kind) return { ok: false, reason: "unrecognized" };
  const amount = findAmount(n);
  if (!amount) return { ok: false, reason: "no_amount" };
  const bank = BANKS.find((b) => b.re.test(n));
  return {
    ok: true,
    data: {
      operation_kind: kind,
      amount: amount.amount,
      currency: amount.currency,
      bank_label: bank?.label ?? "",
      merchant_or_ref: findLabel(clipped, kind),
      occurred_at: findDate(n),
    },
  };
}
