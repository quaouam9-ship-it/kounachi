import type { Dict } from "./i18n/dict";

type DbError = { code?: string; message?: string } | null | undefined;

/** Refus liés aux dettes et à leurs remboursements reliés (lot E). */
function debtRule(msg: string, e: Dict["errors"]) {
  if (msg.includes("debt_overpaid")) return e.debtOverpaid;
  if (msg.includes("debt_paid_managed")) return e.debtPaidManaged;
  if (msg.includes("debt_closed")) return e.debtClosed;
  if (msg.includes("debt_kind_mismatch")) return e.debtKindMismatch;
  if (msg.includes("debt_link_locked")) return e.debtLinkLocked;
  if (msg.includes("debt_direction_locked")) return e.debtDirectionLocked;
  if (msg.includes("debts_check")) return e.debtBelowPaid;
  return null;
}

/**
 * Refus liés à la daret (lot F), avec le champ du formulaire concerné :
 * le message s'affiche sous ce champ (<FieldError>).
 */
export function daretRule(msg: string, e: Dict["errors"]): { error: string; field?: string } | null {
  if (msg.includes("daret_contribution_overpaid") || msg.includes("daret_rounds_contribution_range"))
    return { error: e.daretContributionOverpaid, field: "amount" };
  if (msg.includes("daret_pot_overpaid") || msg.includes("daret_rounds_pot_range"))
    return { error: e.daretPotOverpaid, field: "amount" };
  if (msg.includes("daret_pot_not_my_turn")) return { error: e.daretPotNotMyTurn, field: "amount" };
  if (msg.includes("daret_kind_mismatch")) return { error: e.daretKindMismatch, field: "kind" };
  if (msg.includes("daret_terms_locked")) return { error: e.daretTermsLocked, field: "contribution" };
  if (msg.includes("daret_paid_below_linked")) return { error: e.daretPaidBelowLinked, field: "amount" };
  if (msg.includes("daret_link_user_locked")) return { error: e.daretLinkUserLocked };
  if (msg.includes("daret_round_not_found")) return { error: e.daretRoundNotFound };
  if (msg.includes("daret_closed")) return { error: e.daretClosed };
  return null;
}

/** Message clair (fr / ar) pour une écriture de daret refusée par la base. */
export function daretErrorMessage(error: DbError, e: Dict["errors"]): { error: string; field?: string } {
  const rule = daretRule(error?.message ?? "", e);
  if (rule) return rule;
  if (error?.code === "23503") return { error: e.daretHasPayments };
  return { error: e.saveFailed };
}

/** Champ concerné par le refus d'une transaction (montant au-delà d'un plafond…). */
export function transactionErrorField(error: DbError, e: Dict["errors"]) {
  return daretRule(error?.message ?? "", e)?.field;
}

/** Message clair (fr / ar) pour une transaction refusée par la base. */
export function transactionErrorMessage(error: DbError, e: Dict["errors"]) {
  const msg = error?.message ?? "";
  if (msg.includes("category_kind_mismatch")) return e.categoryKindMismatch;
  if (msg.includes("account_archived")) return e.accountArchived;
  const debt = debtRule(msg, e);
  if (debt) return debt;
  const daret = daretRule(msg, e);
  if (daret) return daret.error;
  // Objectifs reliés (lot H).
  if (msg.includes("goals_saved_le_target")) return e.goalSavedAboveTarget;
  if (msg.includes("goals_saved_amount_check")) return e.goalInsufficient;
  if (msg.includes("goal_closed")) return e.goalClosed;
  if (msg.includes("transactions_savings_link")) return e.savingsLinkInvalid;
  // Transferts internes (lot G) : sens et compte d'une jambe figés, lien figé.
  if (msg.includes("transfer_leg_locked")) return e.transferLegLocked;
  if (msg.includes("transfer_link_locked") || msg.includes("transfer_not_linkable")) return e.transferLinkLocked;
  if (msg.includes("transfer_currency_mismatch")) return e.transferCurrencyMismatch;
  if (error?.code === "23503") return e.accountOrCategoryNotFound;
  return e.transactionFailed;
}

/** Message clair (fr / ar) pour une dette refusée par la base. */
export function debtErrorMessage(error: DbError, e: Dict["errors"]) {
  return debtRule(error?.message ?? "", e) ?? e.saveFailed;
}

/** Message clair (fr / ar) pour un objectif refusé par la base. */
export function goalErrorMessage(error: DbError, e: Dict["errors"]) {
  const msg = error?.message ?? "";
  if (msg.includes("goals_saved_le_target")) return e.goalSavedAboveTarget;
  if (msg.includes("goal_closed")) return e.goalClosed;
  return e.saveFailed;
}
