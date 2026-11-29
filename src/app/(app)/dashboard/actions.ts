"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES } from "@/lib/format";
import type { Dict } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";

// Chaque Server Action est un endpoint HTTP public : elle revérifie donc
// l'utilisateur côté serveur, ignore tout user_id venu du client, et passe par
// un client soumis à la RLS. Les erreurs sont RENVOYÉES (pas lancées) pour être
// affichées dans le formulaire, dans la langue de l'utilisateur.

const accountSchema = (e: Dict["errors"]) =>
  z.object({
    name: z.string().trim().min(1, e.nameRequired).max(80, e.nameTooLong),
    type: z.enum(["checking", "savings", "credit", "cash", "investment", "mobile_wallet", "daret", "other"]),
    currency: z.enum(CURRENCIES, e.currencyUnsupported),
    opening_balance: z.coerce
      .number(e.invalidOpening)
      .finite(e.invalidOpening)
      .min(-1e11, e.amountTooBig)
      .max(1e11, e.amountTooBig),
  });

export async function createAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const { errors: e } = await getDict();
  const parsed = accountSchema(e).safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    currency: formData.get("currency"),
    opening_balance: formData.get("opening_balance") || 0,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { error } = await supabase.from("accounts").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: e.accountCreateFailed };
  revalidatePath("/dashboard");
  return { notice: e.accountCreated };
}

const transactionSchema = (e: Dict["errors"]) =>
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

export async function createTransaction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const { errors: e } = await getDict();
  const parsed = transactionSchema(e).safeParse({
    account_id: formData.get("account_id"),
    category_id: formData.get("category_id") || undefined,
    kind: formData.get("kind"),
    amount: formData.get("amount"),
    occurred_on: formData.get("occurred_on"),
    description: formData.get("description") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  // Si account_id/category_id appartiennent à quelqu'un d'autre, la clé
  // étrangère composite (id, user_id) fait échouer l'insertion.
  const { error } = await supabase
    .from("transactions")
    .insert({ ...parsed.data, user_id: user.id });
  if (error) {
    return { error: error.code === "23503" ? e.accountOrCategoryNotFound : e.transactionFailed };
  }
  revalidatePath("/dashboard");
  return { notice: e.transactionSaved };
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
