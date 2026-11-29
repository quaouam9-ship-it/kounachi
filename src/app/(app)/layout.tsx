import Link from "next/link";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user } = await requireUser();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .maybeSingle();

  return (
    <>
      <header className="topbar">
        <nav>
          <Link href="/dashboard">Tableau de bord</Link>
          <Link href="/assistant">Assistant</Link>
          <Link href="/settings">Paramètres</Link>
        </nav>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span className="who">{profile?.display_name || user.email}</span>
          <form action="/auth/signout" method="post">
            <button type="submit" className="secondary">Déconnexion</button>
          </form>
        </div>
      </header>
      <main className="container">{children}</main>
    </>
  );
}
