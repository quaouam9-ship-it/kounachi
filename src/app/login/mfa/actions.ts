"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requirePasswordSession } from "@/lib/auth";

export async function verifyMfaCode(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase } = await requirePasswordSession();
  const code = z.string().trim().regex(/^\d{6}$/).safeParse(formData.get("code"));
  if (!code.success) return { error: "Le code doit contenir 6 chiffres." };

  const { data: list } = await supabase.auth.mfa.listFactors();
  const factor = list?.totp[0];
  if (!factor) redirect("/dashboard");

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: code.data,
  });
  if (error) return { error: "Code incorrect ou expiré." };
  redirect("/dashboard");
}
