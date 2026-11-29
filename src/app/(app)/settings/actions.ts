"use server";

import { createClient as createStatelessClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES } from "@/lib/format";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

const prefsSchema = z.object({
  display_name: z.string().trim().max(80, "Nom trop long (80 max)."),
  currency: z.enum(CURRENCIES, "Devise non prise en charge."),
  ai_enabled: z.boolean(),
});

export async function updatePreferences(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const parsed = prefsSchema.safeParse({
    display_name: formData.get("display_name") ?? "",
    currency: formData.get("currency"),
    ai_enabled: formData.get("ai_enabled") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = parsed.data;
  const [p, s] = await Promise.all([
    supabase.from("profiles").update({ display_name: data.display_name }).eq("user_id", user.id),
    supabase
      .from("user_settings")
      .update({ currency: data.currency, ai_enabled: data.ai_enabled })
      .eq("user_id", user.id),
  ]);
  if (p.error || s.error) return { error: "Enregistrement impossible. Réessayez." };
  revalidatePath("/", "layout");
  return { notice: "Préférences enregistrées." };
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

  if (formData.get("confirm") !== "SUPPRIMER") {
    return { error: "Tapez SUPPRIMER pour confirmer." };
  }
  const password = String(formData.get("password") ?? "");
  if (!user.email || !password) return { error: "Mot de passe requis." };

  // Vérification du mot de passe sur un client jetable : n'affecte pas les cookies.
  const verifier = createStatelessClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: check, error: checkError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password,
  });
  if (checkError || check.user?.id !== user.id) return { error: "Mot de passe incorrect." };
  await verifier.auth.signOut({ scope: "local" });

  const { error } = await createAdminClient().auth.admin.deleteUser(user.id);
  if (error) return { error: "La suppression a échoué. Réessayez." };

  await supabase.auth.signOut({ scope: "local" });
  redirect("/login?deleted=1");
}
