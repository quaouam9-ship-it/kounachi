import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Client service_role : CONTOURNE LA RLS. Réservé aux opérations d'administration
 * qui portent sur l'utilisateur déjà authentifié et vérifié côté serveur
 * (ex. suppression de son propre compte). Ne jamais l'utiliser pour lire ou
 * écrire des données financières.
 */
export function createAdminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquante");
  return createClient(env.supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
