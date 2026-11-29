"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { debtErrorMessage, transactionErrorMessage } from "@/lib/db-errors";
import { localDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { debtRemaining } from "@/lib/planning";
import { recordDaretPayment, removeDaret, setDaretClosed, setRoundClosed, updateDaret } from "@/lib/daret";
import { recordOffAccountRepayment, removeOffAccountRepayment } from "@/lib/loans";
import { debtEditSchema, debtRepaySchema, loanOptionsSchema, positiveAmount } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

// Toutes ces actions : utilisateur pris dans la session, client soumis à la RLS,
// filtre user_id en plus (défense en profondeur).

function refresh() {
  revalidatePath("/carnet");
  revalidatePath("/dashboard");
}

/** Catégorie par défaut retrouvée par sa CLÉ (fiable même si la personne l'a renommée). */
async function categoryId(supabase: SupabaseClient, userId: string, key: string, kind: "income" | "expense") {
  const { data } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("key", key)
    .eq("kind", kind)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function recordTransaction(
  supabase: SupabaseClient,
  userId: string,
  tx: { account_id: string; kind: "income" | "expense"; amount: number; description: string; categoryKey: string; debt_id?: string },
) {
  const category_id = await categoryId(supabase, userId, tx.categoryKey, tx.kind);
  return supabase.from("transactions").insert({
    user_id: userId,
    account_id: tx.account_id,
    kind: tx.kind,
    amount: tx.amount,
    description: tx.description.slice(0, 200),
    category_id,
    occurred_on: localDate(),
    ...(tx.debt_id ? { debt_id: tx.debt_id } : {}),
  });
}

// ---------------------------------------------------------------------------
// Daret
// ---------------------------------------------------------------------------
export async function createDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const c = t.carnet;
  const parsed = z
    .object({
      name: z.string().trim().min(1, c.daretInvalid).max(80, c.daretInvalid),
      contribution: positiveAmount(t.errors),
      members: z.coerce.number(c.daretInvalid).int(c.daretInvalid).min(2, c.daretInvalid).max(100, c.daretInvalid),
      my_turn: z.coerce.number(c.turnTooHigh).int(c.turnTooHigh).min(1, c.turnTooHigh),
      start_month: z.string().regex(/^\d{4}-\d{2}$/, c.daretInvalid),
    })
    .refine((d) => d.my_turn <= d.members, { message: c.turnTooHigh, path: ["my_turn"] })
    .safeParse({
      name: formData.get("name"),
      contribution: formData.get("contribution"),
      members: formData.get("members"),
      my_turn: formData.get("my_turn"),
      start_month: formData.get("start_month"),
    });
  if (!parsed.success) return invalid(parsed.error);

  const { error } = await supabase
    .from("darets")
    .insert({ ...parsed.data, start_month: `${parsed.data.start_month}-01`, user_id: user.id });
  if (error) return { error: c.daretInvalid };
  refresh();
  return { notice: c.saved };
}

/** Cotisation (totale ou partielle) sur un tour, avec ou sans opération reliée. */
export async function payDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await recordDaretPayment(supabase, user.id, "contribution", {
    round_id: formData.get("round_id"),
    amount: formData.get("amount"),
    account_id: formData.get("account_id"),
  }, t);
  if (!result.error) refresh();
  return result;
}

/** Cagnotte (totale ou partielle) reçue sur MON tour. */
export async function receiveDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await recordDaretPayment(supabase, user.id, "pot", {
    round_id: formData.get("round_id"),
    amount: formData.get("amount"),
    account_id: formData.get("account_id"),
    goal_id: formData.get("goal_id"),
  }, t);
  if (!result.error) revalidatePath("/goals");
  if (!result.error) refresh();
  return result;
}

export async function toggleRoundClosed(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await setRoundClosed(supabase, user.id, formData.get("round_id"), formData.get("closed") === "true", t);
  if (!result.error) refresh();
  return result;
}

export async function toggleDaretClosed(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await setDaretClosed(supabase, user.id, formData.get("id"), formData.get("closed") === "true", t);
  if (!result.error) refresh();
  return result;
}

export async function editDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await updateDaret(supabase, user.id, Object.fromEntries(formData), t);
  if (!result.error) refresh();
  return result;
}

export async function deleteDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await removeDaret(supabase, user.id, formData.get("id"), t);
  if (!result.error) refresh();
  return result;
}

// ---------------------------------------------------------------------------
// Dettes
// ---------------------------------------------------------------------------
export async function createDebt(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const c = t.carnet;
  const parsed = z
    .object({
      person: z.string().trim().min(1, c.debtInvalid).max(80, c.debtInvalid),
      direction: z.enum(["i_owe", "owed_to_me"], c.debtInvalid),
      amount: positiveAmount(t.errors),
      due_date: z.preprocess((v) => (v === "" ? null : v), z.iso.date(t.errors.invalidDate).nullable()),
      note: z.string().trim().max(200, t.errors.descriptionTooLong).default(""),
    })
    .safeParse({
      person: formData.get("person"),
      direction: formData.get("direction"),
      amount: formData.get("amount"),
      due_date: formData.get("due_date"),
      note: formData.get("note") ?? "",
    });
  if (!parsed.success) return invalid(parsed.error);
  // Prêt (lot I) : mensualité, jour d'échéance, compte habituel — facultatifs.
  const options = loanOptionsSchema(t.errors).safeParse({
    monthly_installment: formData.get("monthly_installment"),
    due_day: formData.get("due_day"),
    account_id: formData.get("loan_account_id"),
  });
  if (!options.success) return invalid(options.error);

  const { error } = await supabase.from("debts").insert({ ...parsed.data, ...options.data, user_id: user.id });
  if (error) return { error: c.debtInvalid };
  refresh();
  return { notice: c.saved };
}

/**
 * Rembourser une dette.
 * - Avec un compte : l'opération est créée RELIÉE à la dette (debt_id) ; c'est la
 *   base qui met à jour le montant remboursé (et refuse un dépassement, une dette
 *   clôturée ou un mauvais type d'opération).
 * - Sans compte : seul le compteur de la dette avance, avec les mêmes garde-fous.
 */
export async function repayDebt(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = debtRepaySchema(t.errors).safeParse({
    id: formData.get("id"),
    amount: formData.get("amount"),
    account_id: formData.get("account_id"),
  });
  if (!parsed.success) return invalid(parsed.error);

  const { data: debt } = await supabase
    .from("debts")
    .select("id, person, direction, amount, paid, closed_at")
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!debt) return { error: t.errors.debtNotFound };
  if (debt.closed_at) return { error: t.errors.debtClosed };
  if (parsed.data.amount > debtRemaining(debt) + 0.001) return { error: t.errors.debtOverpaid, field: "amount" };

  if (parsed.data.account_id) {
    const iOwe = debt.direction === "i_owe";
    const { error } = await recordTransaction(supabase, user.id, {
      account_id: parsed.data.account_id,
      kind: iOwe ? "expense" : "income",
      amount: parsed.data.amount,
      description: fmt(t.carnet.txRepay, { person: debt.person }),
      categoryKey: iOwe ? "loan" : "other_income",
      debt_id: debt.id,
    });
    if (error) return { error: transactionErrorMessage(error, t.errors) };
  } else {
    // Hors compte : un versement traçable (et annulable) ; la base met à jour le remboursé.
    const result = await recordOffAccountRepayment(supabase, user.id, { debt_id: debt.id, amount: parsed.data.amount }, t);
    if (result.error) return result;
  }
  refresh();
  return { notice: t.carnet.saved };
}

/** Modifier personne, montant (≥ remboursé), échéance, note et sens (sans remboursement). */
export async function updateDebt(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = debtEditSchema(t.errors).safeParse({
    id: formData.get("id"),
    person: formData.get("person"),
    amount: formData.get("amount"),
    due_date: formData.get("due_date"),
    note: formData.get("note") ?? "",
    direction: formData.get("direction") ?? undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const options = loanOptionsSchema(t.errors).safeParse({
    monthly_installment: formData.get("monthly_installment"),
    due_day: formData.get("due_day"),
    account_id: formData.get("loan_account_id"),
  });
  if (!options.success) return invalid(options.error);
  const { id, direction, ...fields } = parsed.data;
  const values = { ...fields, ...options.data };

  const { data, error } = await supabase
    .from("debts")
    .update(direction ? { ...values, direction } : values)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: debtErrorMessage(error, t.errors) };
  if (!data?.length) return { error: t.errors.debtNotFound };
  refresh();
  return { notice: t.carnet.saved };
}

/** Clôturer (après confirmation) ou rouvrir une dette / créance. */
export async function setDebtClosed(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: t.errors.debtNotFound };
  const close = formData.get("closed") === "true";

  const { data, error } = await supabase
    .from("debts")
    .update({ closed_at: close ? new Date().toISOString() : null })
    .eq("id", id.data)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: debtErrorMessage(error, t.errors) };
  if (!data?.length) return { error: t.errors.debtNotFound };
  refresh();
  return { notice: close ? t.carnet.closedNotice : t.carnet.reopened };
}

/**
 * Supprimer une dette : refusé par la base (ON DELETE RESTRICT) dès qu'un
 * remboursement est relié, pour ne jamais laisser d'opération orpheline.
 */
export async function deleteDebt(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return { error: t.errors.debtNotFound };
  const { error } = await supabase.from("debts").delete().eq("id", id.data).eq("user_id", user.id);
  if (error) return { error: error.code === "23503" ? t.errors.debtHasRepayments : t.errors.deleteFailed };
  refresh();
  return {};
}
/**
 * Annuler un versement noté hors compte (depuis la chronologie du prêt).
 * Personne prise dans la session, propriété vérifiée (RLS + user_id) ; la base
 * recalcule le remboursé, le reste dû et le statut (soldé → en cours).
 */
export async function deleteOffAccountRepayment(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await removeOffAccountRepayment(supabase, user.id, formData.get("id"), t);
  if (!result.error) refresh();
  return result;
}
