// Affiche le texte lu par l'OCR sur les tickets de test (aide au réglage).
// Usage : npx tsx scripts/ocr-dump.ts [numéros séparés par des virgules]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { closeOcr, readReceiptText } from "../src/lib/ocr";

const DIR = join(process.cwd(), "tests", "fixtures", "receipts");
const only = process.argv[2]?.split(",").map(Number) ?? [1, 2, 3, 4, 5, 6, 7, 8];

async function main() {
  for (const n of only) {
    const t0 = Date.now();
    const { text, confidence } = await readReceiptText(readFileSync(join(DIR, `receipt-${n}.jpg`)));
    console.log(`===== receipt-${n}.jpg  (confiance ${confidence.toFixed(0)}, ${Date.now() - t0} ms)\n${text.trim()}\n`);
  }
  await closeOcr();
}
main();
