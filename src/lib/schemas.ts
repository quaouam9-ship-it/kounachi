import { z } from "zod";
import type { Dict } from "./i18n/dict";

/** Validation d'une transaction (messages dans la langue de l'utilisateur). */
export const transactionSchema = (e: Dict["errors"]) =>
  z.object({
    account_id: z.uuid(e.accountOrCategoryNotFound),
    category_id: z.uuid(e.accountOrCategoryNotFound).optional(),
    kind: z.enum(["income", "expense"]),
    amount: z.coerce
      .number(e.invalidAmount)
      .finite(e.invalidAmount)
      .positive(e.amountPositive)
      .max(1e11, e.amountTooBig),
    occurred_on: z.iso.date(e.invalidDate),
    description: z.string().trim().max(200, e.descriptionTooLong).default(""),
  });

/** Montant positif saisi dans un formulaire (virgule acceptée). */
export const positiveAmount = (e: Dict["errors"]) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/\s/g, "").replace(",", ".") : v),
    z.coerce.number(e.invalidAmount).finite(e.invalidAmount).positive(e.amountPositive).max(1e11, e.amountTooBig),
  );
