import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Vrai si la session a le niveau requis : si l'utilisateur a activé la double
 * authentification, il faut une session aal2 (mot de passe + code).
 * La base impose la même règle (politique RLS restrictive `mfa_required`).
 */
async function assuranceSatisfied(supabase: SupabaseClient) {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return false;
  return !(data.nextLevel === "aal2" && data.currentLevel !== "aal2");
}

/**
 * Point d'entrée unique de toute page ou action protégée.
 *
 * `getUser()` revalide le JWT auprès de Supabase Auth (contrairement à
 * `getSession()` qui se contente de lire le cookie). Le `user.id` renvoyé est
 * la seule source de vérité de l'identité : on n'accepte JAMAIS un user_id
 * venant du navigateur.
 */
export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) redirect("/login");
  if (!(await assuranceSatisfied(supabase))) redirect("/login/mfa");
  return { supabase, user };
}

/**
 * Pour la page de saisie du code : utilisateur connecté par mot de passe,
 * sans exiger le second facteur.
 */
export async function requirePasswordSession() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user, mfaDone: await assuranceSatisfied(supabase) };
}

/** Variante pour les route handlers : renvoie null au lieu de rediriger. */
export async function getUserOrNull() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await assuranceSatisfied(supabase))) return null;
  return { supabase, user };
}

/** N'autorise que les redirections internes (pas d'open redirect). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard") {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return fallback;
  }
  return next;
}
