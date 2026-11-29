"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { transactionErrorField, transactionErrorMessage } from "@/lib/db-errors";
import { getDict } from "@/lib/i18n/server";
import { transactionSchema } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

export type AddState = ActionState & { ok?: boolean; at?: number };

/**
 * Enregistre une transaction : création, ou modification si le formulaire
 * contient un `id`.
 * - L'utilisateur vient de la session ; tout user_id envoyé par le navigateur est ignoré.
 * - Modification : seules les colonnes du formulaire sont écrites (jamais
 *   user_id, id ou created_at), et uniquement sur SA ligne (RLS + filtre user_id).
 * - Compte ou catégorie d'un autre : refusé par les clés composites (id, user_id).
 * - Catégorie d'un autre type, compte archivé : refusés par la base (lot A).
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
  if (!parsed.success) return invalid(parsed.error);
  const values = { ...parsed.data, category_id: parsed.data.category_id ?? null };

  const rawId = formData.get("id");
  if (rawId) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) return { error: e.transactionNotFound };
    const { data, error } = await supabase
      .from("transactions")
      .update(values)
      .eq("id", id.data)
      .eq("user_id", user.id)
      .select("id");
    if (error) return { error: transactionErrorMessage(error, e), field: transactionErrorField(error, e) };
    if (!data?.length) return { error: e.transactionNotFound };
  } else {
    const { error } = await supabase.from("transactions").insert({ ...values, user_id: user.id });
    if (error) return { error: transactionErrorMessage(error, e), field: transactionErrorField(error, e) };
  }

  revalidatePath("/dashboard");
  return { ok: true, notice: quickAdd.saved, at: Date.now() };
}

/** Suppression depuis l'écran de modification (après confirmation), puis retour à l'accueil. */
export async function removeTransaction(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (id.success) {
    await supabase.from("transactions").delete().eq("id", id.data).eq("user_id", user.id);
    revalidatePath("/dashboard");
  }
  redirect("/dashboard");
}
