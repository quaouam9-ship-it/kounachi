import { getDict } from "@/lib/i18n/server";
import { Brand } from "./brand";
import { IconLock, IconShield, IconSparkles, IconUsers } from "./icons";
import { LangSwitch } from "./lang-switch";

/** Mise en page des écrans de connexion : visuel rassurant d'un côté, formulaire de l'autre. */
export async function AuthShell({ children }: { children: React.ReactNode }) {
  const t = await getDict();
  return (
    <main className="auth-page">
      <aside className="auth-art">
        <div className="auth-top">
          <Brand href="/login" />
          <LangSwitch />
        </div>
        <div>
          <h1>{t.auth.headline}</h1>
          <p>{t.auth.subline}</p>
          <ul className="auth-points">
            <li><span><IconUsers /></span>{t.auth.point1}</li>
            <li><span><IconShield /></span>{t.auth.point2}</li>
            <li><span><IconSparkles /></span>{t.auth.point3}</li>
          </ul>
        </div>
        <footer>{t.auth.footer}</footer>
      </aside>
      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-mobile-row">
            <Brand href="/login" />
            <LangSwitch />
          </div>
          {children}
          <p className="auth-foot">
            <IconLock />
            <span>{t.auth.inviteNote}</span>
          </p>
        </div>
      </section>
    </main>
  );
}
