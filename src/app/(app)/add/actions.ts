"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { transactionErrorMessage } from "@/lib/db-errors";
import { getDict } from "@/lib/i18n/server";
import { transactionSchema } from "@/lib/schemas";

export type AddState = ActionState & { ok?: boolean; at?: number };

/**
 * Saisie d'une transaction. L'utilisateur vient de la session ; si le compte ou
 * la catégorie appartiennent à quelqu'un d'autre, la clé étrangère composite
 * (id, user_id) fait échouer l'insertion.
 */
export async function addTransaction(_prev: AddState, formData: FormData): Promise<AddState> {
  const { supabase, user } = await requireUser();
  const { errors: e, quickAdd } = await getDict();
  const parsed = transactionSchema(e).safeParse({
    account_id: formData.get("account_id"),
    category_id: formData.get("category_id") || undefined,
    kind: formData.get("kind"),
    amount: String(formData.get("amount") ?? "").replace(/\s/g, "").replace(",", "."),
    occurred_on: formData.get("occurred_on"),
    description: formData.get("description") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { error } = await supabase.from("transactions").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: transactionErrorMessage(error, e) };

  revalidatePath("/dashboard");
  return { ok: true, notice: quickAdd.saved, at: Date.now() };
}
