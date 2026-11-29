"use server";

import { createClient as createStatelessClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES } from "@/lib/format";
import { DICTS, fmt, type Dict } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalid } from "@/lib/form-errors";

const prefsSchema = (e: Dict["errors"]) =>
  z.object({
    display_name: z.string().trim().max(80, e.nameTooLong),
    currency: z.enum(CURRENCIES, e.currencyUnsupported),
    ai_enabled: z.boolean(),
  });

export async function updatePreferences(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const { errors: e } = await getDict();
  const parsed = prefsSchema(e).safeParse({
    display_name: formData.get("display_name") ?? "",
    currency: formData.get("currency"),
    ai_enabled: formData.get("ai_enabled") === "on",
  });
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  // Les préférences libres (jsonb) sont fusionnées : on ne touche qu'aux clés connues.
  const { data: current } = await supabase
    .from("user_settings")
    .select("preferences")
    .eq("user_id", user.id)
    .single();
  const preferences = { ...((current?.preferences as object) ?? {}), reminders: formData.get("reminders") === "on" };
  const [p, s] = await Promise.all([
    supabase.from("profiles").update({ display_name: data.display_name }).eq("user_id", user.id),
    supabase
      .from("user_settings")
      .update({ currency: data.currency, ai_enabled: data.ai_enabled, preferences })
      .eq("user_id", user.id),
  ]);
  if (p.error || s.error) return { error: e.saveFailed };
  revalidatePath("/", "layout");
  return { notice: e.preferencesSaved };
}

export type DeleteState = { error?: string };

/**
 * Suppression définitive du compte de l'utilisateur CONNECTÉ uniquement.
 * - l'identité vient de la session serveur (jamais d'un paramètre client) ;
 * - le mot de passe est redemandé (une session laissée ouverte ne suffit pas) ;
 * - la suppression de auth.users efface en cascade toutes SES données, et
 *   seulement les siennes (toutes les clés étrangères portent sur user_id).
 */
export async function deleteMyAccount(_prev: DeleteState, formData: FormData): Promise<DeleteState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const e = t.errors;

  // Le mot de confirmation est accepté dans les deux langues.
  const confirm = String(formData.get("confirm") ?? "").trim();
  if (!Object.values(DICTS).some((d) => d.settings.deleteWord === confirm)) {
    return { error: fmt(e.typeToConfirm, { word: t.settings.deleteWord }) };
  }
  const password = String(formData.get("password") ?? "");
  if (!user.email || !password) return { error: e.passwordRequired };

  // Vérification du mot de passe sur un client jetable : n'affecte pas les cookies.
  const verifier = createStatelessClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: check, error: checkError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password,
  });
  if (checkError || check.user?.id !== user.id) return { error: e.passwordWrong };
  await verifier.auth.signOut({ scope: "local" });

  const { error } = await createAdminClient().auth.admin.deleteUser(user.id);
  if (error) return { error: e.accountDeleteFailed };

  await supabase.auth.signOut({ scope: "local" });
  redirect("/login?deleted=1");
}
