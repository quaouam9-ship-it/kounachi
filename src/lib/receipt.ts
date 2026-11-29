import "server-only";
import { readReceiptText } from "./ocr";
import { parseReceiptText, type CategoryOption } from "./receipt-core";

export * from "./receipt-core";

export const RECEIPT_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Photo → texte (OCR sur notre serveur) → champs de transaction. Gratuit, rien n'est envoyé à l'extérieur. */
export async function readReceipt(image: Buffer, categories: CategoryOption[]) {
  const ocr = await readReceiptText(image);
  return parseReceiptText(ocr.text, categories, { ocrConfidence: ocr.confidence, digitsText: ocr.digitsText });
}
