"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";
import { accountCreateSchema } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

// Chaque Server Action est un endpoint HTTP public : elle revérifie donc
// l'utilisateur côté serveur, ignore tout user_id venu du client, et passe par
// un client soumis à la RLS. Les erreurs sont RENVOYÉES (pas lancées) pour être
// affichées dans le formulaire, dans la langue de l'utilisateur.

export async function createAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const { errors: e } = await getDict();
  const parsed = accountCreateSchema(e).safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    currency: formData.get("currency"),
    opening_balance: formData.get("opening_balance") || 0,
  });
  if (!parsed.success) return invalid(parsed.error);

  const { error } = await supabase.from("accounts").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: e.accountCreateFailed };
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  return { notice: e.accountCreated };
}

export async function deleteTransaction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const { errors: e } = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: e.transactionNotFound };
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("id", id.data)
    .eq("user_id", user.id);
  if (error) return { error: e.deleteFailed };
  revalidatePath("/dashboard");
  return {};
}
