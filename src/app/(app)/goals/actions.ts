"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";
import { positiveAmount } from "@/lib/schemas";

const KINDS = ["custom", "aid_adha", "ramadan", "rentree", "summer"] as const;

export async function createGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const schema = z.object({
    name: z.string().trim().min(1, t.goals.invalid).max(80, t.goals.invalid),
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
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = parsed.data;

  const { error } = await supabase.from("goals").insert({
    ...data,
    saved_amount: Math.min(data.saved_amount, data.target_amount),
    user_id: user.id,
  });
  if (error) return { error: t.goals.invalid };
  revalidatePath("/goals");
  revalidatePath("/dashboard");
  return { notice: t.goals.created };
}

export async function addToGoal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = z.uuid().safeParse(formData.get("id"));
  const amount = positiveAmount(t.errors).safeParse(formData.get("amount"));
  if (!id.success) return { error: t.goals.notFound };
  if (!amount.success) return { error: amount.error.issues[0].message };

  // La RLS garantit qu'on ne lit / modifie que ses propres objectifs.
  const { data: goal } = await supabase
    .from("goals")
    .select("saved_amount, target_amount")
    .eq("id", id.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!goal) return { error: t.goals.notFound };

  const saved = Math.min(Number(goal.target_amount), Number(goal.saved_amount) + amount.data);
  const { error } = await supabase.from("goals").update({ saved_amount: saved }).eq("id", id.data).eq("user_id", user.id);
  if (error) return { error: t.errors.saveFailed };
  revalidatePath("/goals");
  revalidatePath("/dashboard");
  return { notice: t.goals.added };
}

export async function deleteGoal(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  await supabase.from("goals").delete().eq("id", id.data).eq("user_id", user.id);
  revalidatePath("/goals");
  revalidatePath("/dashboard");
}
