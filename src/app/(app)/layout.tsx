import { AppNav } from "@/components/app-nav";
import { Brand } from "@/components/brand";
import { IconLogout } from "@/components/icons";
import { LangSwitch } from "@/components/lang-switch";
import { requireUser } from "@/lib/auth";
import { getDict } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user } = await requireUser();
  const [{ data: profile }, t] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle(),
    getDict(),
  ]);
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
            <form action="/auth/signout" method="post">
              <button type="submit" className="icon-btn" aria-label={t.nav.logout} title={t.nav.logout}>
                <IconLogout className="flip-rtl" />
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="container">{children}</main>
      <AppNav variant="bottom" />
    </>
  );
}
