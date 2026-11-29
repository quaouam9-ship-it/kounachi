"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { transactionErrorMessage } from "@/lib/db-errors";
import { localDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { daretStatus, debtRemaining, monthStart } from "@/lib/planning";
import { positiveAmount } from "@/lib/schemas";

// Toutes ces actions : utilisateur pris dans la session, client soumis à la RLS,
// filtre user_id en plus (défense en profondeur).

function refresh() {
  revalidatePath("/carnet");
  revalidatePath("/dashboard");
}

const optionalAccount = z.preprocess((v) => (v === "" || v == null ? undefined : v), z.uuid().optional());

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
  tx: { account_id: string; kind: "income" | "expense"; amount: number; description: string; categoryKey: string },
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
    .refine((d) => d.my_turn <= d.members, { message: c.turnTooHigh })
    .safeParse({
      name: formData.get("name"),
      contribution: formData.get("contribution"),
      members: formData.get("members"),
      my_turn: formData.get("my_turn"),
      start_month: formData.get("start_month"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { error } = await supabase
    .from("darets")
    .insert({ ...parsed.data, start_month: `${parsed.data.start_month}-01`, user_id: user.id });
  if (error) return { error: c.daretInvalid };
  refresh();
  return { notice: c.saved };
}

async function loadDaret(supabase: SupabaseClient, userId: string, id: unknown) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return null;
  const { data } = await supabase
    .from("darets")
    .select("id, name, contribution, members, my_turn, start_month, last_paid_month, received")
    .eq("id", parsed.data)
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}

export async function payDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const daret = await loadDaret(supabase, user.id, formData.get("id"));
  const account = optionalAccount.safeParse(formData.get("account_id"));
  if (!daret || !account.success) return { error: t.carnet.notFound };
  if (daretStatus(daret, localDate()).paidThisMonth) return { notice: t.carnet.paidThisMonth };

  if (account.data) {
    const { error } = await recordTransaction(supabase, user.id, {
      account_id: account.data,
      kind: "expense",
      amount: Number(daret.contribution),
      description: fmt(t.carnet.txContribution, { name: daret.name }),
      categoryKey: "daret_contribution",
    });
    if (error) return { error: transactionErrorMessage(error, t.errors) };
  }
  const { error } = await supabase
    .from("darets")
    .update({ last_paid_month: monthStart(localDate()) })
    .eq("id", daret.id)
    .eq("user_id", user.id);
  if (error) return { error: t.errors.saveFailed };
  refresh();
  return { notice: t.carnet.paidThisMonth };
}

export async function receiveDaret(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const daret = await loadDaret(supabase, user.id, formData.get("id"));
  const account = optionalAccount.safeParse(formData.get("account_id"));
  if (!daret || !account.success) return { error: t.carnet.notFound };
  if (daret.received) return { notice: t.carnet.received };

  if (account.data) {
    const { error } = await recordTransaction(supabase, user.id, {
      account_id: account.data,
      kind: "income",
      amount: Number(daret.contribution) * daret.members,
      description: fmt(t.carnet.txPot, { name: daret.name }),
      categoryKey: "daret_received",
    });
    if (error) return { error: transactionErrorMessage(error, t.errors) };
  }
  const { error } = await supabase.from("darets").update({ received: true }).eq("id", daret.id).eq("user_id", user.id);
  if (error) return { error: t.errors.saveFailed };
  refresh();
  return { notice: t.carnet.received };
}

export async function deleteDaret(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  await supabase.from("darets").delete().eq("id", id.data).eq("user_id", user.id);
  refresh();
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
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { error } = await supabase.from("debts").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: c.debtInvalid };
  refresh();
  return { notice: c.saved };
}

export async function repayDebt(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  const amount = positiveAmount(t.errors).safeParse(formData.get("amount"));
  const account = optionalAccount.safeParse(formData.get("account_id"));
  if (!id.success || !account.success) return { error: t.carnet.notFound };
  if (!amount.success) return { error: amount.error.issues[0].message };

  const { data: debt } = await supabase
    .from("debts")
    .select("id, person, direction, amount, paid")
    .eq("id", id.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!debt) return { error: t.carnet.notFound };
  if (amount.data > debtRemaining(debt) + 0.001) return { error: t.carnet.repayTooMuch };

  if (account.data) {
    const iOwe = debt.direction === "i_owe";
    const { error } = await recordTransaction(supabase, user.id, {
      account_id: account.data,
      kind: iOwe ? "expense" : "income",
      amount: amount.data,
      description: fmt(t.carnet.txRepay, { person: debt.person }),
      categoryKey: iOwe ? "loan" : "other_income",
    });
    if (error) return { error: transactionErrorMessage(error, t.errors) };
  }
  const paid = Math.min(Number(debt.amount), Number(debt.paid) + amount.data);
  const { error } = await supabase.from("debts").update({ paid }).eq("id", debt.id).eq("user_id", user.id);
  if (error) return { error: t.errors.saveFailed };
  refresh();
  return { notice: t.carnet.saved };
}

export async function deleteDebt(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  await supabase.from("debts").delete().eq("id", id.data).eq("user_id", user.id);
  refresh();
}
