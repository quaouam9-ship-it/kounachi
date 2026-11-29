import { Brand } from "./brand";
import { IconLock, IconShield, IconSparkles, IconUsers } from "./icons";

/** Mise en page des écrans de connexion : visuel rassurant à gauche, formulaire à droite. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-page">
      <aside className="auth-art">
        <Brand href="/login" />
        <div>
          <h1>Votre argent, clair et serein.</h1>
          <p>Un espace financier personnel, avec un assistant qui vous aide à y voir plus clair.</p>
          <ul className="auth-points">
            <li><span><IconUsers /></span>Un espace séparé pour chaque membre de la famille</li>
            <li><span><IconShield /></span>Vos données ne sont visibles que par vous</li>
            <li><span><IconSparkles /></span>Un assistant IA privé, rien que pour vous</li>
          </ul>
        </div>
        <footer>Données protégées au niveau de la base de données.</footer>
      </aside>
      <section className="auth-panel">
        <div className="auth-card">
          <Brand href="/login" className="auth-mobile-brand" />
          {children}
          <p className="auth-foot">
            <IconLock />
            <span>
              Les comptes sont créés sur invitation. Chacun a ses propres identifiants : ne
              partagez jamais votre mot de passe.
            </span>
          </p>
        </div>
      </section>
    </main>
  );
}
