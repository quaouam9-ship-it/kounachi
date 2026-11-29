// Lecture d'un ticket / facture / avis de virement à partir du TEXTE reconnu
// par l'OCR (src/lib/ocr.ts). Règles simples et déterministes, testées sur
// tests/fixtures/receipts. Aucune donnée n'est envoyée à l'extérieur.

export type CategoryOption = { name: string; kind: "income" | "expense" };

export type ReceiptExtraction = {
  is_document: boolean;
  kind: "expense" | "income";
  total: number | null;
  currency: string | null;
  date: string | null;
  merchant: string | null;
  description: string;
  category: string | null;
  payment_method: "cash" | "card" | "transfer" | "mobile" | "unknown";
  items: { label: string; amount: number }[];
  subtotal: number | null;
  tax: number | null;
  confidence: "high" | "medium" | "low";
};

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------
/** Minuscules, sans accents (les lettres arabes sont conservées). */
export function normalize(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const ARABIC = /[؀-ۿ]/;

/** Montants au format marocain : « 70,60 », « 8 500,00 », « 12 340,55 », « 540.14 ». */
export function findAmounts(line: string): number[] {
  const out: number[] = [];
  const re = /(?<![\w,.])(\d{1,3}(?:[ .  ]\d{3})+|\d+)\s?[,.]\s?(\d{2})(?![\d%])/g;
  for (const m of line.matchAll(re)) {
    const value = Number(`${m[1].replace(/[ .  ]/g, "")}.${m[2]}`);
    if (Number.isFinite(value) && value > 0) out.push(value);
  }
  return out;
}

/** Dates JJ/MM/AAAA (et variantes abîmées par l'OCR : « 22 11/2026 », « 28-11-26 »), avec les mots qui les précèdent. */
export function findDates(line: string): { date: string; before: string }[] {
  const out: { date: string; before: string }[] = [];
  const re = /(?<!\d)(\d{1,2})\s?[\/.\- ]\s?(\d{1,2})\s?[\/.\-]\s?(\d{4}|\d{2})(?!\d)/g;
  for (const m of line.matchAll(re)) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 2000 || y > 2099) continue;
    const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    // Date réelle uniquement (31/02 n'existe pas : JavaScript le changerait en 3 mars).
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) continue;
    const start = m.index ?? 0;
    out.push({ date: iso, before: ` ${normalize(line.slice(Math.max(0, start - 30), start))}` });
  }
  return out;
}

export function findDate(line: string): string | null {
  return findDates(line)[0]?.date ?? null;
}

const has = (text: string, words: string[]) => words.some((w) => text.includes(w));

// ---------------------------------------------------------------------------
// Mots-clés
// ---------------------------------------------------------------------------
const TOTAL_STRONG = [
  "net a payer", "montant a payer", "total a payer", "a payer", "total ttc", "montant credite",
  "montant du", "total general", "المجموع", "مجموع", "المبلغ الاجمالي", "المبلغ الإجمالي", "الصافي",
];
const TOTAL_WEAK = ["total", "montant"];
const NOT_TOTAL = [
  "sous-total", "sous total", "hors tax", "total ht", " ht ", "tva", "taxe", "rendu", "monnaie", "especes",
  "espece", "solde", "remise", "avant le", "index", "credit disponible", "acompte", "deja paye", "cash",
];
const TAX = ["tva", "taxe", "ضريبة"];
const SUBTOTAL = ["hors tax", "total ht", "sous-total", "sous total"];
const DATE_PREFERRED = ["date", "le ", "التاريخ", "operation", "emission", "emis"];
const DATE_AVOID = ["avant", "limite", "echeance", "periode", "valeur", "expire", "naissance"];
const INCOME = [
  "avis de credit", "virement recu", "montant credite", "credit en votre faveur", "salaire", "bulletin de paie",
  "remboursement recu", "اجرة", "أجرة", "راتب",
];

/** Groupes de catégories : candidats (catégories par défaut, puis anciennes) et mots-clés. */
const CATEGORY_RULES: { kind: "income" | "expense"; names: string[]; words: string[] }[] = [
  { kind: "income", names: ["Salaire"], words: ["salaire", "bulletin de paie", "paie ", "اجرة", "أجرة", "راتب"] },
  {
    kind: "expense",
    names: ["Courses & hanout", "Alimentation"],
    words: [
      "supermarche", "hypermarche", "epicerie", "hanout", "superette", "marjane", "carrefour", "acima", "bim ",
      "aswak", "label vie", "lait", "pain", "sucre", "huile", "farine", "legumes", "محلبة", "بقالة", "حانوت",
      "حليب", "ياغورت", "جبن", "خضر",
    ],
  },
  {
    kind: "expense",
    names: ["Loisirs & sorties", "Loisirs"],
    words: ["cafe", "restaurant", "snack", "pizz", "glacier", "patisserie", "jus ", "msemen", "table ", "cinema", "مقهى", "مطعم"],
  },
  {
    kind: "expense",
    names: ["Santé & pharmacie", "Santé"],
    words: ["pharmacie", "clinique", "cabinet", "medecin", "docteur", "laboratoire", "doliprane", "vitamine", "صيدلية", "مصحة", "دواء"],
  },
  {
    kind: "expense",
    names: ["Eau & électricité", "Factures"],
    words: ["electricite", "d'eau", "eau et", "kwh", "regie", "lydec", "redal", "amendis", "onee", "compteur", "ماء", "كهرباء"],
  },
  {
    kind: "expense",
    names: ["Transport & carburant", "Transport"],
    words: [
      "station", "carburant", "gasoil", "gazole", "essence", "sans plomb", "afriquia", "shell", "petrom", "pompe",
      "peage", "autoroute", "taxi", "tramway", "oncf", "بنزين", "محطة", "وقود",
    ],
  },
  {
    kind: "expense",
    names: ["Téléphone & internet", "Factures"],
    words: ["maroc telecom", "iam ", "inwi", "orange", "recharge", "forfait", "internet", "fibre", "اتصالات"],
  },
  { kind: "expense", names: ["Loyer / crédit logement", "Logement"], words: ["loyer", "syndic", "كراء"] },
  { kind: "expense", names: ["Scolarité & enfants"], words: ["ecole", "scolarite", "college", "lycee", "fournitures", "librairie", "مدرسة"] },
];

// ---------------------------------------------------------------------------
// Analyse
// ---------------------------------------------------------------------------
type Line = { raw: string; n: string; amounts: number[] };

/**
 * Transforme le texte OCR en champs de transaction.
 * `digitsText` : seconde lecture en mode « chiffres latins », utile pour les
 * tickets en arabe dont les montants sont mal lus par le modèle arabe.
 */
export function parseReceiptText(
  text: string,
  categories: CategoryOption[],
  options: { ocrConfidence?: number; digitsText?: string } = {},
): ReceiptExtraction {
  const lines: Line[] = text
    .split(/\r?\n/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => ({ raw, n: ` ${normalize(raw)} `, amounts: findAmounts(raw) }));
  const all = normalize(text);

  // --- Total ---------------------------------------------------------------
  let total: number | null = null;
  let totalIndex = -1;
  let totalFrom: "keyword" | "sum" | "single" | null = null;
  for (const tier of [TOTAL_STRONG, TOTAL_WEAK]) {
    for (let i = lines.length - 1; i >= 0 && total === null; i--) {
      const l = lines[i];
      if (!has(l.n, tier) || has(l.n, NOT_TOTAL)) continue;
      const amount = l.amounts.at(-1) ?? lines[i + 1]?.amounts[0];
      if (amount !== undefined) {
        total = amount;
        totalIndex = i;
        totalFrom = "keyword";
      }
    }
    if (total !== null) break;
  }

  // Montants des lignes d'articles (avant le total, hors TVA / sous-total / espèces / rendu).
  const itemLines = lines.filter((l, i) => (totalIndex < 0 || i < totalIndex) && l.amounts.length && !has(l.n, NOT_TOTAL) && !findDate(l.raw));
  let items = itemLines.map((l) => ({ label: l.raw.replace(/[\d\s.,]+(dh|mad|dhs)?$/i, "").trim(), amount: l.amounts.at(-1)! }));
  const taxLine = lines.find((l) => has(l.n, TAX) && !has(l.n, SUBTOTAL) && l.amounts.length);
  const tax = taxLine ? taxLine.amounts.at(-1)! : null;
  const subLine = lines.find((l) => has(l.n, SUBTOTAL) && l.amounts.length);
  const subtotal = subLine ? subLine.amounts.at(-1)! : null;

  // Sans mot-clé lisible : un montant égal à la somme des montants qui le précèdent est le total.
  const sumRule = (amounts: number[]) => {
    for (let i = amounts.length - 1; i >= 2; i--) {
      const before = round2(amounts.slice(0, i).reduce((s, a) => s + a, 0));
      if (Math.abs(before - amounts[i]) <= 0.01) return { total: amounts[i], items: amounts.slice(0, i) };
    }
    return null;
  };
  if (total === null) {
    const amounts = lines.flatMap((l) => (has(l.n, NOT_TOTAL) ? [] : l.amounts));
    const digitAmounts = options.digitsText
      ? options.digitsText.split(/\r?\n/).flatMap((l) => (has(normalize(l), NOT_TOTAL) ? [] : findAmounts(l)))
      : [];
    const found = sumRule(amounts) ?? sumRule(digitAmounts);
    if (found) {
      total = found.total;
      totalFrom = "sum";
      items = found.items.map((amount) => ({ label: "", amount }));
    } else if (amounts.length === 1) {
      total = amounts[0];
      totalFrom = "single";
    }
  }

  // --- Date ----------------------------------------------------------------
  const sources = [...lines.map((l) => l.raw), ...(options.digitsText?.split(/\r?\n/) ?? [])];
  // On juge chaque date d'après les mots juste avant elle (« Date d'émission : … » oui, « avant le … » non).
  const dated = sources.flatMap((raw) => findDates(raw));
  const date =
    dated.find((d) => has(d.before, DATE_PREFERRED) && !has(d.before, DATE_AVOID))?.date ??
    dated.find((d) => !has(d.before, DATE_AVOID))?.date ??
    null;

  // --- Type, devise, paiement ---------------------------------------------
  const kind: "income" | "expense" = has(all, INCOME) ? "income" : "expense";
  const currency = /(€|\beur\b|euros?\b)/.test(all)
    ? "EUR"
    : /(\$|\busd\b)/.test(all)
      ? "USD"
      : "MAD"; // DH, DHS, MAD, dirhams, درهم… et par défaut au Maroc
  const payment_method: ReceiptExtraction["payment_method"] = has(all, ["virement", "avis de credit"])
    ? "transfer"
    : has(all, ["carte", " cb ", "visa", "mastercard", "tpe", "بطاقة"])
      ? "card"
      : has(all, ["espece", "cash", "نقدا"])
        ? "cash"
        : has(all, ["wallet", "portefeuille", "cih pay", "barid cash"])
          ? "mobile"
          : "unknown";

  // --- Catégorie -------------------------------------------------------------
  const available = new Set(categories.filter((c) => c.kind === kind).map((c) => c.name));
  let category: string | null = null;
  let best = 0;
  for (const rule of CATEGORY_RULES) {
    if (rule.kind !== kind) continue;
    const score = rule.words.filter((w) => ` ${all} `.includes(w)).length;
    const name = rule.names.find((n) => available.has(n));
    if (name && score > best) {
      best = score;
      category = name;
    }
  }

  // --- Commerce ---------------------------------------------------------------
  const merchantLine = lines.find(
    (l) => /[a-zA-Z؀-ۿ]{3}/.test(l.raw) && !l.amounts.length && !findDate(l.raw) && !has(l.n, ["ticket", "facture n", "date"]),
  );
  const merchant = merchantLine ? merchantLine.raw.replace(/\s+/g, " ").slice(0, 60) : null;

  // --- Confiance -------------------------------------------------------------
  const crossChecked =
    total !== null &&
    (items.length === 0 ||
      Math.abs(round2(items.reduce((s, i) => s + i.amount, 0)) - total) <= 0.05 ||
      (tax !== null && Math.abs(round2(items.reduce((s, i) => s + i.amount, 0) + tax) - total) <= 0.05) ||
      (subtotal !== null && tax !== null && Math.abs(round2(subtotal + tax) - total) <= 0.05));
  let level = totalFrom === "keyword" && crossChecked && date ? 2 : totalFrom === "keyword" || totalFrom === "sum" ? 1 : 0;
  if ((options.ocrConfidence ?? 100) < 60) level = Math.max(0, level - 1);
  const confidence = (["low", "medium", "high"] as const)[level];

  return {
    is_document: total !== null,
    kind,
    total,
    currency: total !== null ? currency : null,
    date,
    merchant,
    description: merchant ?? "",
    category,
    payment_method,
    items,
    subtotal,
    tax,
    confidence,
  };
}

// ---------------------------------------------------------------------------
// Contrôles de cohérence : ce qui doit être vérifié par la personne.
// ---------------------------------------------------------------------------
export type ReceiptWarning =
  | "not_document"
  | "no_total"
  | "no_date"
  | "date_future"
  | "date_old"
  | "items_mismatch"
  | "low_confidence"
  | "no_category";

export function checkExtraction(r: ReceiptExtraction, today: string): ReceiptWarning[] {
  const warnings: ReceiptWarning[] = [];
  if (!r.is_document) return ["not_document"];
  if (r.total === null || !(r.total > 0)) warnings.push("no_total");

  if (!r.date || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || Number.isNaN(Date.parse(r.date))) {
    warnings.push("no_date");
  } else {
    const days = (Date.parse(r.date) - Date.parse(today)) / 86_400_000;
    if (days > 1) warnings.push("date_future");
    if (days < -366) warnings.push("date_old");
  }

  // Le total doit correspondre à la somme des lignes (éventuellement + TVA), ou à hors taxes + TVA.
  if (r.total !== null && r.items.length > 0) {
    const sum = round2(r.items.reduce((s, i) => s + i.amount, 0));
    const near = (x: number | null) => x !== null && Math.abs(x - r.total!) <= 0.05;
    const ok =
      near(sum) ||
      near(r.tax !== null ? round2(sum + r.tax) : null) ||
      near(r.subtotal !== null && r.tax !== null ? round2(r.subtotal + r.tax) : null);
    if (!ok) warnings.push("items_mismatch");
  }

  if (r.confidence === "low") warnings.push("low_confidence");
  if (!r.category) warnings.push("no_category");
  return warnings;
}

/** Compte le plus probable : même devise, puis moyen de paiement (espèces → compte « Espèces »…). */
export function suggestAccount(
  r: Pick<ReceiptExtraction, "currency" | "payment_method">,
  accounts: { id: string; type: string; currency: string }[],
  fallbackId: string,
) {
  // Une daret ou un placement ne servent pas à payer ses courses : écartés sauf s'il n'y a rien d'autre.
  const everyday = accounts.filter((a) => a.type !== "daret" && a.type !== "investment");
  const usable = everyday.length ? everyday : accounts;
  const sameCurrency = usable.filter((a) => !r.currency || a.currency === r.currency);
  const pool = sameCurrency.length ? sameCurrency : usable;
  const preferred: Record<string, string[]> = {
    cash: ["cash"],
    card: ["checking", "credit"],
    transfer: ["checking", "savings"],
    mobile: ["mobile_wallet"],
    unknown: [],
  };
  for (const type of preferred[r.payment_method] ?? []) {
    const hit = pool.find((a) => a.type === type);
    if (hit) return hit.id;
  }
  return pool.find((a) => a.id === fallbackId)?.id ?? pool[0]?.id ?? fallbackId;
}
