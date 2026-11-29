"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { goalErrorMessage } from "@/lib/db-errors";
import { getDict } from "@/lib/i18n/server";
import { moveGoalMoney } from "@/lib/savings";
import { goalEditSchema, goalOptionsSchema, positiveAmount } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

// Règles communes : utilisateur pris dans la session, validation Zod (fr / ar),
// RLS + double authentification imposées par la base, filtre user_id, droits
// par colonne (le type d'objectif n'est jamais modifiable). Invariants en base :
// 0 ≤ mis de côté ≤ visé, visé > 0, rien n'est ajouté à un objectif clôturé.

const KINDS = ["custom", "aid_adha", "ramadan", "rentree", "summer"] as const;

function refresh() {
  revalidatePath("/goals");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
}

export async function createGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const schema = z.object({
    name: z.string().trim().min(1, t.errors.goalNameRequired).max(80, t.errors.nameTooLong),
    kind: z.enum(KINDS).catch("custom"),
    target_amount: positiveAmount(t.errors),
    saved_amount: z.preprocess(
      (v) => (v === "" || v == null ? 0 : String(v).replace(/\s/g, "").replace(",", ".")),
      z.coerce.number(t.errors.invalidAmount).min(0, t.errors.invalidAmount).max(1e11, t.errors.amountTooBig),
    ),
    target_date: z.preprocess((v) => (v === "" ? null : v), z.iso.date(t.errors.invalidDate).nullable()),
  });
  const parsed = schema.safeParse({
    name: formData.get("name"),
    kind: formData.get("kind"),
    target_amount: formData.get("target_amount"),
    saved_amount: formData.get("saved_amount"),
    target_date: formData.get("target_date"),
  });
  if (!parsed.success) return invalid(parsed.error);
  if (parsed.data.saved_amount > parsed.data.target_amount) return { error: t.errors.goalSavedAboveTarget, field: "saved_amount" };
  const options = goalOptionsSchema(t.errors).safeParse({
    auto_save_pct: formData.get("auto_save_pct"),
    account_id: formData.get("account_id"),
  });
  if (!options.success) return invalid(options.error);

  const { error } = await supabase.from("goals").insert({ ...parsed.data, ...options.data, user_id: user.id });
  if (error) return { error: goalErrorMessage(error, t.errors) };
  refresh();
  return { notice: t.goals.created };
}

/** Modifier nom, montant visé, montant mis de côté (correction) et date. */
export async function updateGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = goalEditSchema(t.errors).safeParse({
    id: formData.get("id"),
    name: formData.get("name"),
    target_amount: formData.get("target_amount"),
    saved_amount: formData.get("saved_amount"),
    target_date: formData.get("target_date"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const options = goalOptionsSchema(t.errors).safeParse({
    auto_save_pct: formData.get("auto_save_pct"),
    account_id: formData.get("account_id"),
  });
  if (!options.success) return invalid(options.error);
  const { id, ...fields } = parsed.data;

  const { data, error } = await supabase.from("goals").update({ ...fields, ...options.data }).eq("id", id).eq("user_id", user.id).select("id");
  if (error) return { error: goalErrorMessage(error, t.errors) };
  if (!data?.length) return { error: t.errors.goalNotFound };
  refresh();
  return { notice: t.goals.updated };
}

/**
 * Mettre de côté sur un objectif : depuis un autre compte que le compte
 * support = transfert lié (relié à l'objectif) ; sinon simple mise de côté.
 */
export async function addToGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await moveGoalMoney(supabase, user.id, "in", {
    goal_id: formData.get("id"),
    amount: formData.get("amount"),
    account_id: formData.get("account_id"),
  }, t);
  if (!result.error) refresh();
  return result;
}

/** Retirer d'un objectif (vers un autre compte = transfert lié, sinon simple reprise). */
export async function withdrawFromGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await moveGoalMoney(supabase, user.id, "out", {
    goal_id: formData.get("id"),
    amount: formData.get("amount"),
    account_id: formData.get("account_id"),
  }, t);
  if (!result.error) refresh();
  return result;
}

/** Clôturer (après confirmation) ou rouvrir un objectif. */
export async function setGoalClosed(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: t.errors.goalNotFound };
  const close = formData.get("closed") === "true";

  const { data, error } = await supabase
    .from("goals")
    .update({ closed_at: close ? new Date().toISOString() : null })
    .eq("id", id.data)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: goalErrorMessage(error, t.errors) };
  if (!data?.length) return { error: t.errors.goalNotFound };
  refresh();
  return { notice: close ? t.goals.closedNotice : t.goals.reopened };
}

export async function deleteGoal(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  await supabase.from("goals").delete().eq("id", id.data).eq("user_id", user.id);
  refresh();
}
