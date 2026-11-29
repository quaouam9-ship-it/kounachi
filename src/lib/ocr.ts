// Lecture du texte d'une photo (OCR) avec Tesseract, sur NOTRE serveur :
// la photo n'est envoyée à aucun service extérieur. Gratuit.
import { copyFile, mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createWorker, OEM, PSM, type Worker } from "tesseract.js";

const LANGS = ["fra", "ara", "eng"] as const;
const DATA_DIR = join(tmpdir(), "finance-ai-ocr");

/** Regroupe les fichiers de langue (paquets npm séparés) dans un seul dossier. */
async function prepareLanguageData() {
  await mkdir(DATA_DIR, { recursive: true });
  for (const lang of LANGS) {
    const target = join(DATA_DIR, `${lang}.traineddata.gz`);
    const exists = await stat(target).then(() => true, () => false);
    if (!exists) {
      const source = join(process.cwd(), "node_modules", "@tesseract.js-data", lang, "4.0.0_best_int", `${lang}.traineddata.gz`);
      await copyFile(source, target);
    }
  }
}

const workers = new Map<string, Promise<Worker>>();

/** Un lecteur par jeu de langues, créé à la première utilisation puis réutilisé. */
async function getWorker(langs: string, psm: PSM = PSM.SINGLE_BLOCK) {
  const key = `${langs}/${psm}`;
  let worker = workers.get(key);
  if (!worker) {
    worker = (async () => {
      await prepareLanguageData();
      const w = await createWorker(langs, OEM.LSTM_ONLY, { langPath: DATA_DIR, cacheMethod: "none", gzip: true });
      // Lecture ligne par ligne : les montants restent sur la ligne de leur libellé.
      await w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: "1", user_defined_dpi: "300" });
      return w;
    })();
    workers.set(key, worker);
    worker.catch(() => workers.delete(key));
  }
  return worker;
}

/**
 * Prépare la photo : orientation du téléphone, niveaux de gris, agrandissement
 * (les petits caractères de ticket sont mal lus sinon) et contraste.
 * (Réglages choisis sur les tickets de tests/fixtures/receipts.)
 */
export async function preprocess(image: Buffer) {
  const meta = await sharp(image).metadata();
  const width = meta.width ?? 1000;
  const scale = Math.min(3, Math.max(1, 2400 / width));
  return sharp(image)
    .rotate()
    .grayscale()
    .resize({ width: Math.round(width * scale), kernel: "lanczos3" })
    .normalise()
    .png()
    .toBuffer();
}

export type OcrResult = { text: string; confidence: number; digitsText?: string };

/**
 * Texte d'un ticket (français + arabe + anglais), redressé automatiquement.
 * Pour un ticket en arabe, seconde lecture « chiffres latins » : le modèle
 * arabe lit mal les montants, le modèle anglais les lit bien.
 */
export async function readReceiptText(image: Buffer): Promise<OcrResult> {
  const prepared = await preprocess(image);
  const main = await (await getWorker("fra+ara+eng")).recognize(prepared, { rotateAuto: true });
  const arabicLetters = (main.data.text.match(/[؀-ۿ]/g) ?? []).length;
  let digitsText: string | undefined;
  if (arabicLetters >= 10) {
    // Texte épars : retrouve chaque montant, même isolé en bout de ligne.
    const digits = await (await getWorker("eng", PSM.SPARSE_TEXT)).recognize(prepared, { rotateAuto: true });
    digitsText = digits.data.text;
  }
  return { text: main.data.text, confidence: main.data.confidence, digitsText };
}

export async function closeOcr() {
  for (const w of workers.values()) await (await w).terminate();
  workers.clear();
}
