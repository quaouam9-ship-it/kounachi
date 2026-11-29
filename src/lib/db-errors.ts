import type { Dict } from "./i18n/dict";

type DbError = { code?: string; message?: string } | null | undefined;

/** Message clair (fr / ar) pour une transaction refusée par la base. */
export function transactionErrorMessage(error: DbError, e: Dict["errors"]) {
  const msg = error?.message ?? "";
  if (msg.includes("category_kind_mismatch")) return e.categoryKindMismatch;
  if (msg.includes("account_archived")) return e.accountArchived;
  if (error?.code === "23503") return e.accountOrCategoryNotFound;
  return e.transactionFailed;
}
