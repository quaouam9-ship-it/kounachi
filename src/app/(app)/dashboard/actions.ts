"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES } from "@/lib/format";

// Chaque Server Action est un endpoint HTTP public : elle revérifie donc
// l'utilisateur côté serveur, ignore tout user_id venu du client, et passe par
// un client soumis à la RLS. Les erreurs sont RENVOYÉES (pas lancées) pour être
// affichées dans le formulaire.

const uuid = z.uuid();

const accountSchema = z.object({
  name: z.string().trim().min(1, "Donnez un nom au compte.").max(80, "Nom trop long (80 max)."),
  type: z.enum(["checking", "savings", "credit", "cash", "investment", "mobile_wallet", "daret", "other"]),
  currency: z.enum(CURRENCIES, "Devise non prise en charge."),
  opening_balance: z.coerce
    .number("Solde initial invalide.")
    .finite("Solde initial invalide.")
    .min(-1e11, "Montant trop grand.")
    .max(1e11, "Montant trop grand."),
});

export async function createAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const parsed = accountSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    currency: formData.get("currency"),
    opening_balance: formData.get("opening_balance") || 0,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { error } = await supabase.from("accounts").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: "Impossible de créer le compte. Réessayez." };
  revalidatePath("/dashboard");
  return { notice: "Compte créé." };
}

const transactionSchema = z.object({
  account_id: uuid,
  category_id: uuid.optional(),
  kind: z.enum(["income", "expense"]),
  amount: z.coerce
    .number("Montant invalide.")
    .finite("Montant invalide.")
    .positive("Le montant doit être supérieur à 0.")
    .max(1e11, "Montant trop grand."),
  occurred_on: z.iso.date("Date invalide."),
  description: z.string().trim().max(200, "Description trop longue (200 max).").default(""),
});

export async function createTransaction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const parsed = transactionSchema.safeParse({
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
    return {
      error:
        error.code === "23503"
          ? "Compte ou catégorie introuvable."
          : "Impossible d'enregistrer la transaction. Réessayez.",
    };
  }
  revalidatePath("/dashboard");
  return { notice: "Transaction enregistrée." };
}

export async function deleteTransaction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return { error: "Transaction introuvable." };
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("id", id.data)
    .eq("user_id", user.id);
  if (error) return { error: "Suppression impossible." };
  revalidatePath("/dashboard");
  return {};
}
