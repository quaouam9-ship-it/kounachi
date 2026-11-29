"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";

const code = z.string().trim().regex(/^\d{6}$/);

export type EnrollState = ActionState & { factorId?: string; qr?: string; secret?: string };

/** Étape 1 : crée un facteur TOTP (non vérifié) et renvoie le QR code. */
export async function startMfaEnrollment(): Promise<EnrollState> {
  const { supabase } = await requireUser();
  const t = await getDict();

  // Nettoie les tentatives précédentes jamais terminées.
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Téléphone ${new Date().toISOString().slice(0, 10)}`,
    issuer: "Finance AI",
  });
  if (error || !data) {
    console.error("mfa enroll failed:", error?.code ?? error?.message);
    return { error: t.mfaSettings.startFailed };
  }
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Étape 2 : vérifie le premier code ; la session passe alors en aal2. */
export async function confirmMfaEnrollment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase } = await requireUser();
  const t = await getDict();
  const factorId = z.uuid().safeParse(formData.get("factor_id"));
  const parsed = code.safeParse(formData.get("code"));
  if (!factorId.success) return { error: t.mfaSettings.restart };
  if (!parsed.success) return { error: t.mfa.code6 };

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factorId.data,
    code: parsed.data,
  });
  if (error) return { error: t.mfaSettings.wrongCodeClock };
  revalidatePath("/settings");
  return { notice: t.mfaSettings.activated };
}

/** Désactivation : exige un code valide (pas seulement une session ouverte). */
export async function disableMfa(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase } = await requireUser();
  const t = await getDict();
  const parsed = code.safeParse(formData.get("code"));
  if (!parsed.success) return { error: t.mfa.code6 };

  const { data: list } = await supabase.auth.mfa.listFactors();
  const factor = list?.totp[0];
  if (!factor) return { error: t.mfaSettings.noneActive };

  const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code: parsed.data,
  });
  if (verifyError) return { error: t.mfaSettings.wrongCode };

  for (const f of list.totp) await supabase.auth.mfa.unenroll({ factorId: f.id });
  revalidatePath("/settings");
  return { notice: t.mfaSettings.deactivated };
}
