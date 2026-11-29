import type { Dict } from "./i18n/dict";

type DbError = { code?: string; message?: string } | null | undefined;

/** Refus liés aux dettes et à leurs remboursements reliés (lot E). */
function debtRule(msg: string, e: Dict["errors"]) {
  if (msg.includes("debt_overpaid")) return e.debtOverpaid;
  if (msg.includes("debt_closed")) return e.debtClosed;
  if (msg.includes("debt_kind_mismatch")) return e.debtKindMismatch;
  if (msg.includes("debt_link_locked")) return e.debtLinkLocked;
  if (msg.includes("debt_direction_locked")) return e.debtDirectionLocked;
  if (msg.includes("debts_check")) return e.debtBelowPaid;
  return null;
}

/** Message clair (fr / ar) pour une transaction refusée par la base. */
export function transactionErrorMessage(error: DbError, e: Dict["errors"]) {
  const msg = error?.message ?? "";
  if (msg.includes("category_kind_mismatch")) return e.categoryKindMismatch;
  if (msg.includes("account_archived")) return e.accountArchived;
  const debt = debtRule(msg, e);
  if (debt) return debt;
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
