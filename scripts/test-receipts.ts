// Test RÉEL de la lecture des photos (OCR gratuit sur le serveur + règles),
// sur les tickets de tests/fixtures/receipts (réponses attendues dans expected.json).
// Usage : npm run test:receipts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { closeOcr, readReceiptText } from "../src/lib/ocr";
import { checkExtraction, parseReceiptText, type CategoryOption } from "../src/lib/receipt-core";

const DIR = join(process.cwd(), "tests", "fixtures", "receipts");
const TODAY = "2026-11-29";

// Catégories créées par défaut pour un nouveau compte (migration 20261130000000_morocco.sql).
const CATEGORIES: CategoryOption[] = [
  ["Salaire", "income", "salary"], ["Commerce / freelance", "income", "business"],
  ["Argent reçu de la famille", "income", "family_received"], ["Transferts de l'étranger", "income", "transfers_abroad"],
  ["Daret reçue", "income", "daret_received"], ["Autres revenus", "income", "other_income"],
  ["Loyer / crédit logement", "expense", "housing"], ["Courses & hanout", "expense", "groceries"],
  ["Eau & électricité", "expense", "utilities"], ["Téléphone & internet", "expense", "phone"],
  ["Transport & carburant", "expense", "transport"], ["Santé & pharmacie", "expense", "health"],
  ["Scolarité & enfants", "expense", "school"], ["Aide à la famille", "expense", "family_help"],
  ["Zakat & sadaqa", "expense", "zakat"], ["Ramadan & Aïd", "expense", "ramadan_aid"],
  ["Mariages & fêtes", "expense", "celebrations"], ["Cotisation daret", "expense", "daret_contribution"],
  ["Crédit / remboursement", "expense", "loan"], ["Loisirs & sorties", "expense", "leisure"],
  ["Autres dépenses", "expense", "other_expense"],
].map(([name, kind, key]) => ({ name, kind: kind as "income" | "expense", key }));

type Expected = {
  file: string;
  label: string;
  is_document: boolean;
  kind: "income" | "expense" | null;
  total: number | null;
  currency: string | null;
  date: string | null;
  category: string | null;
  payment_method: string | null;
};

async function main() {
  const cases: Expected[] = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8"));
  let criticalFailures = 0;
  let softFailures = 0;

  for (const c of cases) {
    const started = Date.now();
    const ocr = await readReceiptText(readFileSync(join(DIR, c.file)));
    const r = parseReceiptText(ocr.text, CATEGORIES, { ocrConfidence: ocr.confidence, digitsText: ocr.digitsText });
    const warnings = checkExtraction(r, TODAY);
    const ms = Date.now() - started;

    // Champs critiques : une erreur ici fausserait la comptabilité.
    const critical: [string, boolean][] = c.is_document
      ? [
          ["document", r.is_document],
          ["type", r.kind === c.kind],
          ["montant", r.total !== null && Math.abs(r.total - (c.total ?? 0)) < 0.005],
          ["date", r.date === c.date],
          ["devise", r.currency === c.currency],
        ]
      : [["rejeté", !r.is_document]];
    // Champs pré-remplis que l'utilisateur peut corriger d'un geste.
    const soft: [string, boolean][] = c.is_document
      ? [
          ["catégorie", r.category === c.category],
          ...(c.payment_method ? [["paiement", r.payment_method === c.payment_method] as [string, boolean]] : []),
          ["sans alerte", warnings.length === 0],
        ]
      : [];

    const badCritical = critical.filter(([, ok]) => !ok).map(([k]) => k);
    const badSoft = soft.filter(([, ok]) => !ok).map(([k]) => k);
    criticalFailures += badCritical.length;
    softFailures += badSoft.length;

    console.log(
      `${badCritical.length ? "ÉCHEC" : "OK   "} ${c.file}  ${c.label}  (${(ms / 1000).toFixed(1)} s)\n` +
        `      lu : ${r.kind} ${r.total} ${r.currency} le ${r.date} · ${r.category} · ${r.payment_method} · confiance ${r.confidence}` +
        `${warnings.length ? ` · alertes : ${warnings.join(", ")}` : ""}\n` +
        (badCritical.length ? `      critique faux : ${badCritical.join(", ")}\n` : "") +
        (badSoft.length ? `      à corriger par l'utilisateur : ${badSoft.join(", ")}\n` : ""),
    );
  }

  await closeOcr();
  console.log(`\nRésultat : ${criticalFailures} erreur(s) critique(s), ${softFailures} point(s) à corriger à la main.`);
  process.exit(criticalFailures ? 1 : 0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
