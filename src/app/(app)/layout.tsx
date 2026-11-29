import { AddButton, AppNav } from "@/components/app-nav";
import { Brand } from "@/components/brand";
import { LangSwitch } from "@/components/lang-switch";
import { LogoutButton, PendingBanner } from "@/components/offline-ui";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user } = await requireUser();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .maybeSingle();
  const name = profile?.display_name || user.email || "";

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          <AppNav variant="top" />
          <div className="user-chip">
            <LangSwitch />
            <span className="avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
            <span className="who">{name}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="container">
        <PendingBanner />
        {children}
      </main>
      <AddButton />
      <AppNav variant="bottom" />
    </>
  );
}
