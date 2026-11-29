import { z } from "zod";
import { CURRENCIES } from "./format";
import { cleanAmountInput, toLatinDigits } from "./digits";
import type { Dict } from "./i18n/dict";

/** Validation d'une transaction (messages dans la langue de l'utilisateur). */
export const transactionSchema = (e: Dict["errors"]) =>
  z.object({
    account_id: z.uuid(e.accountOrCategoryNotFound),
    category_id: z.uuid(e.accountOrCategoryNotFound).optional(),
    kind: z.enum(["income", "expense"]),
    amount: positiveAmount(e),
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
    cleanAmountInput,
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
const cleanNumber = cleanAmountInput;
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

/** Montant positif saisi dans un formulaire (virgule et chiffres ٠–٩ acceptés). */
export const positiveAmount = (e: Dict["errors"]) =>
  z.preprocess(
    cleanAmountInput,
    z.coerce.number(e.invalidAmount).finite(e.invalidAmount).positive(e.amountPositive).max(1e11, e.amountTooBig),
  );

// ---------------------------------------------------------------------------
// Daret (lot F) : versements sur un tour, modification des conditions
// ---------------------------------------------------------------------------
const optionalUuid = (message: string) =>
  z.preprocess((v) => (v === "" || v == null ? undefined : v), z.uuid(message).optional());

/** Cotisation ou cagnotte versée sur un tour ; sans compte = paiement noté à part. */
export const daretPaySchema = (e: Dict["errors"]) =>
  z.object({
    round_id: z.uuid(e.daretRoundNotFound),
    amount: positiveAmount(e),
    account_id: optionalUuid(e.accountNotFound),
    /** Cagnotte seulement (lot H) : objectif à alimenter. */
    goal_id: optionalUuid(e.goalNotFound),
  });

/** Entier saisi (chiffres ٠–٩ acceptés) ; champ absent = non modifié (verrouillé). */
const optionalInt = (message: string, min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v == null ? undefined : typeof v === "string" ? toLatinDigits(v).trim() : v),
    z.coerce.number(message).int(message).min(min, message).max(max, message).optional(),
  );

export const daretEditSchema = (e: Dict["errors"], c: { daretInvalid: string; turnTooHigh: string }) =>
  z
    .object({
      id: z.uuid(c.daretInvalid),
      name: z.string().trim().min(1, c.daretInvalid).max(80, e.nameTooLong),
      contribution: z.preprocess((v) => (v === "" || v == null ? undefined : v), positiveAmount(e).optional()),
      members: optionalInt(c.daretInvalid, 2, 100),
      my_turn: optionalInt(c.turnTooHigh, 1, 100),
      start_month: z.preprocess(
        (v) => (v === "" || v == null ? undefined : v),
        z.string().regex(/^\d{4}-\d{2}$/, c.daretInvalid).optional(),
      ),
    })
    .refine((d) => d.members == null || d.my_turn == null || d.my_turn <= d.members, {
      message: c.turnTooHigh,
      path: ["my_turn"],
    });

// ---------------------------------------------------------------------------
// Messages bancaires (lot G)
// ---------------------------------------------------------------------------
export const bankSettingsSchema = (e: Dict["errors"]) =>
  z
    .object({
      enabled: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()),
      mode: z.enum(["manual", "auto"], e.saveFailed).default("manual"),
      default_bank_account_id: optionalUuid(e.accountNotFound),
      cash_account_id: optionalUuid(e.accountNotFound),
    })
    .refine((s) => !s.enabled || !!s.default_bank_account_id, {
      message: e.bankAccountMissing,
      path: ["default_bank_account_id"],
    })
    .refine((s) => !s.cash_account_id || s.cash_account_id !== s.default_bank_account_id, {
      message: e.transferSameAccount,
      path: ["cash_account_id"],
    });

// ---------------------------------------------------------------------------
// Épargne par objectifs et plafonds (lot H)
// ---------------------------------------------------------------------------
/** Versement / retrait sur un objectif ; compte vide = sans mouvement. */
export const goalMoveSchema = (e: Dict["errors"]) =>
  z.object({
    goal_id: z.uuid(e.goalNotFound),
    amount: positiveAmount(e),
    account_id: optionalUuid(e.accountNotFound),
  });

/** Pourcentage d'épargne automatique : vide = aucun ; 0 à 50 (chiffres ٠–٩ acceptés). */
export const autoSavePct = (e: Dict["errors"]) =>
  z.preprocess(
    (v) => (v === "" || v == null ? null : typeof v === "string" ? toLatinDigits(v).replace(/\s|%/g, "") : v),
    z.coerce.number(e.invalidPct).int(e.invalidPct).min(0, e.invalidPct).max(50, e.invalidPct).nullable(),
  );

/** Options d'épargne d'un objectif (création / modification). */
export const goalOptionsSchema = (e: Dict["errors"]) =>
  z.object({
    auto_save_pct: autoSavePct(e),
    account_id: z.preprocess((v) => (v === "" || v == null ? null : v), z.uuid(e.accountNotFound).nullable()),
  });

/** Plafond mensuel d'une catégorie de dépense. */
export const categoryBudgetSchema = (e: Dict["errors"]) =>
  z.object({
    category_id: z.uuid(e.categoryNotFound),
    monthly_limit: positiveAmount(e),
  });

// ---------------------------------------------------------------------------
// Prêts empruntés / accordés (lot I) : options d'une dette
// ---------------------------------------------------------------------------
export const loanOptionsSchema = (e: Dict["errors"]) =>
  z.object({
    monthly_installment: z.preprocess(
      (v) => (v === "" || v == null ? null : cleanAmountInput(v)),
      z.coerce.number(e.invalidAmount).finite(e.invalidAmount).min(0, e.invalidAmount).max(1e11, e.amountTooBig).nullable(),
    ),
    due_day: z.preprocess(
      (v) => (v === "" || v == null ? null : typeof v === "string" ? toLatinDigits(v).trim() : v),
      z.coerce.number(e.invalidDueDay).int(e.invalidDueDay).min(1, e.invalidDueDay).max(31, e.invalidDueDay).nullable(),
    ),
    account_id: z.preprocess((v) => (v === "" || v == null ? null : v), z.uuid(e.accountNotFound).nullable()),
  });
