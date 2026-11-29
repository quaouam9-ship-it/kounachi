"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getDict, setLangCookie } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";

export type FormState = { error?: string; notice?: string };

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const t = await getDict();
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: t.login.invalid };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  // Message volontairement générique : ne révèle pas si le compte existe.
  if (error) return { error: t.login.wrong };

  // Applique la langue choisie par cette personne sur cet appareil.
  const { data: settings } = await supabase
    .from("user_settings")
    .select("locale")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (settings?.locale) await setLangCookie(settings.locale.startsWith("ar") ? "ar" : "fr");

  redirect("/dashboard");
}

export async function requestPasswordReset(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const t = await getDict();
  const email = z.string().trim().toLowerCase().email().safeParse(formData.get("email"));
  if (email.success) {
    const supabase = await createClient();
    await supabase.auth.resetPasswordForEmail(email.data, {
      redirectTo: `${env.siteUrl()}/auth/confirm?next=/account/password`,
    });
  }
  // Même réponse dans tous les cas (pas d'énumération des comptes).
  return { notice: t.login.resetSent };
}
