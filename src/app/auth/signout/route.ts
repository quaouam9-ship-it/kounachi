import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// POST uniquement : une simple image/lien tiers ne peut pas déconnecter l'utilisateur.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  // scope "local" : ne ferme que la session de cet appareil.
  await supabase.auth.signOut({ scope: "local" });
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url, { status: 303 });
}
