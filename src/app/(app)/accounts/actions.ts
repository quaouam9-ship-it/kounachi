"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";
import { accountEditSchema } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

// Règles communes : utilisateur pris dans la session (jamais dans le formulaire),
// validation Zod (messages fr / ar), écriture limitée aux colonnes autorisées,
// uniquement sur SES comptes (RLS + double authentification imposées par la base,
// plus filtre user_id). Les règles métier (devise figée, pas d'opération dans un
// compte archivé) sont imposées par la base (lot A).

function refresh() {
  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/add");
}

/** Modifier nom, type, solde initial (et devise si le compte n'a aucune opération). */
export async function updateAccount(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const e = t.errors;
  const parsed = accountEditSchema(e).safeParse({
    id: formData.get("id"),
    name: formData.get("name"),
    type: formData.get("type"),
    opening_balance: formData.get("opening_balance") || 0,
    currency: formData.get("currency") ?? undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const { id, currency, ...fields } = parsed.data;

  const { data, error } = await supabase
    .from("accounts")
    .update(currency ? { ...fields, currency } : fields)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");
  if (error) {
    return { error: error.message.includes("account_currency_locked") ? e.accountCurrencyLocked : e.saveFailed };
  }
  if (!data?.length) return { error: e.accountNotFound };
  refresh();
  return { notice: t.accounts.saved };
}

/** Archiver (après confirmation) ou désarchiver un compte. */
export async function setAccountArchived(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const e = t.errors;
  const id = z.uuid().safeParse(formData.get("id"));
  const archived = formData.get("archived") === "true";
  if (!id.success) return { error: e.accountNotFound };

  if (archived) {
    // On garde toujours au moins un compte actif, sinon plus aucune saisie possible.
    const { data: active } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", user.id)
      .eq("archived", false);
    if (!active?.some((a) => a.id === id.data)) return { error: e.accountNotFound };
    if (active.length <= 1) return { error: e.lastActiveAccount };
  }

  const { data, error } = await supabase
    .from("accounts")
    .update({ archived })
    .eq("id", id.data)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: e.saveFailed };
  if (!data?.length) return { error: e.accountNotFound };
  refresh();
  return { notice: archived ? t.accounts.archived : t.accounts.restored };
}
