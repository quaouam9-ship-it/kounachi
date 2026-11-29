"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import {
  applyBankNotification,
  dismissBankNotification,
  issueBankToken,
  revokeBankToken,
  saveBankSettings,
  submitPastedSms,
} from "@/lib/bank-sms";
import { getDict } from "@/lib/i18n/server";

// Messages bancaires (lot G). Personne prise dans la session, client soumis à
// la RLS ; la logique vit dans src/lib/bank-sms.ts (testée de bout en bout).

function refresh() {
  revalidatePath("/dashboard");
  revalidatePath("/settings");
  revalidatePath("/accounts");
}

export async function updateBankSettings(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await saveBankSettings(supabase, user.id, Object.fromEntries(formData), t);
  if (!result.error) refresh();
  return result;
}

export type TokenState = ActionState & { token?: string };

export async function generateBankToken(_prev: TokenState, _formData: FormData): Promise<TokenState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await issueBankToken(supabase, user.id, t);
  if (!result.error) revalidatePath("/settings");
  return result;
}

export async function removeBankToken(_prev: TokenState, _formData: FormData): Promise<TokenState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await revokeBankToken(supabase, user.id, t);
  if (!result.error) revalidatePath("/settings");
  return result;
}

export async function confirmBankNotification(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase } = await requireUser();
  const t = await getDict();
  const result = await applyBankNotification(supabase, formData.get("id"), t);
  if (!result.error) refresh();
  return result;
}

export async function ignoreBankNotification(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await dismissBankNotification(supabase, user.id, formData.get("id"), t);
  if (!result.error) refresh();
  return result;
}

export async function pasteBankSms(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const result = await submitPastedSms(supabase, user.id, formData.get("sms"), t);
  if (!result.error) refresh();
  return result;
}
