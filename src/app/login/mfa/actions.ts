"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requirePasswordSession } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";

export async function verifyMfaCode(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase } = await requirePasswordSession();
  const t = await getDict();
  const code = z.string().trim().regex(/^\d{6}$/).safeParse(formData.get("code"));
  if (!code.success) return { error: t.mfa.code6 };

  const { data: list } = await supabase.auth.mfa.listFactors();
  const factor = list?.totp[0];
  if (!factor) redirect("/dashboard");

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: code.data,
  });
  if (error) return { error: t.mfa.wrongOrExpired };
  redirect("/dashboard");
}
