import { z } from "zod";
import { CURRENCIES } from "./format";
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

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------
export const ACCOUNT_TYPES = ["checking", "savings", "credit", "cash", "investment", "mobile_wallet", "daret", "other"] as const;

/** Montant signé (solde initial d'une carte de crédit : négatif possible), format « 1 200,50 » accepté. */
const signedAmount = (e: Dict["errors"]) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/[\s  ]/g, "").replace(",", ".") : v),
    z.coerce.number(e.invalidOpening).finite(e.invalidOpening).min(-1e11, e.amountTooBig).max(1e11, e.amountTooBig),
  );

const accountName = (e: Dict["errors"]) => z.string().trim().min(1, e.nameRequired).max(80, e.nameTooLong);

/** Création d'un compte. */
export const accountCreateSchema = (e: Dict["errors"]) =>
  z.object({
    name: accountName(e),
    type: z.enum(ACCOUNT_TYPES, e.invalidAccountType),
    currency: z.enum(CURRENCIES, e.currencyUnsupported),
    opening_balance: signedAmount(e),
  });

/**
 * Modification d'un compte. La devise est facultative : le formulaire ne
 * l'envoie que si le compte n'a aucune opération (la base refuse sinon).
 */
export const accountEditSchema = (e: Dict["errors"]) =>
  z.object({
    id: z.uuid(e.accountNotFound),
    name: accountName(e),
    type: z.enum(ACCOUNT_TYPES, e.invalidAccountType),
    opening_balance: signedAmount(e),
    currency: z.enum(CURRENCIES, e.currencyUnsupported).optional(),
  });

// ---------------------------------------------------------------------------
// Catégories
// ---------------------------------------------------------------------------
const categoryName = (e: Dict["errors"]) =>
  z.string().trim().min(1, e.categoryNameRequired).max(60, e.categoryNameTooLong);

export const categoryCreateSchema = (e: Dict["errors"]) =>
  z.object({ name: categoryName(e), kind: z.enum(["expense", "income"], e.invalidCategoryKind) });

export const categoryRenameSchema = (e: Dict["errors"]) =>
  z.object({ id: z.uuid(e.categoryNotFound), name: categoryName(e) });

export const categoryVisibilitySchema = (e: Dict["errors"]) =>
  z.object({ id: z.uuid(e.categoryNotFound), hidden: z.enum(["true", "false"]).transform((v) => v === "true") });

// ---------------------------------------------------------------------------
// Objectifs et dettes (lot E)
// ---------------------------------------------------------------------------
const cleanNumber = (v: unknown) => (typeof v === "string" ? v.replace(/[\s  ]/g, "").replace(",", ".") : v);
const nonNegativeAmount = (e: Dict["errors"]) =>
  z.preprocess(
    (v) => (v === "" || v == null ? 0 : cleanNumber(v)),
    z.coerce.number(e.invalidAmount).finite(e.invalidAmount).min(0, e.invalidAmount).max(1e11, e.amountTooBig),
  );
const optionalDate = (e: Dict["errors"]) =>
  z.preprocess((v) => (v === "" || v == null ? null : v), z.iso.date(e.invalidDate).nullable());

export const goalEditSchema = (e: Dict["errors"]) =>
  z
    .object({
      id: z.uuid(e.goalNotFound),
      name: z.string().trim().min(1, e.goalNameRequired).max(80, e.nameTooLong),
      target_amount: positiveAmount(e),
      saved_amount: nonNegativeAmount(e),
      target_date: optionalDate(e),
    })
    .refine((g) => g.saved_amount <= g.target_amount, { message: e.goalSavedAboveTarget, path: ["saved_amount"] });

export const debtEditSchema = (e: Dict["errors"]) =>
  z.object({
    id: z.uuid(e.debtNotFound),
    person: z.string().trim().min(1, e.debtPersonRequired).max(80, e.nameTooLong),
    amount: positiveAmount(e),
    due_date: optionalDate(e),
    note: z.string().trim().max(200, e.descriptionTooLong).default(""),
    direction: z.enum(["i_owe", "owed_to_me"], e.debtNotFound).optional(),
  });

export const debtRepaySchema = (e: Dict["errors"]) =>
  z.object({
    id: z.uuid(e.debtNotFound),
    amount: positiveAmount(e),
    account_id: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.uuid(e.accountNotFound).optional()),
  });

/** Montant positif saisi dans un formulaire (virgule acceptée). */
export const positiveAmount = (e: Dict["errors"]) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/\s/g, "").replace(",", ".") : v),
    z.coerce.number(e.invalidAmount).finite(e.invalidAmount).positive(e.amountPositive).max(1e11, e.amountTooBig),
  );
