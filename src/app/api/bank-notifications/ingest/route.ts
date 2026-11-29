import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { handleIngest } from "@/lib/bank-sms";

export const dynamic = "force-dynamic";

/**
 * Réception d'un SMS bancaire depuis le téléphone (Raccourcis iOS, MacroDroid,
 * Tasker). Authentification : « Authorization: Bearer <jeton personnel> ».
 * Le client est « anon » : seule la fonction ingest_bank_notification est
 * accessible, et elle retrouve la personne par l'empreinte du jeton.
 * Le texte reçu est lu en mémoire puis oublié ; les messages OTP sont refusés
 * avant tout envoi à la base. Limitation de débit (dans la base) : 30 / min et
 * 200 / h par personne, 10 mauvais jetons / 15 min par IP → 429 + Retry-After.
 */
export async function POST(request: NextRequest) {
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { status, body, headers } = await handleIngest(request, anon);
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
