import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requirePasswordSession } from "@/lib/auth";
import { verifyMfaCode } from "./actions";

export default async function MfaPage() {
  const { user, mfaDone } = await requirePasswordSession();
  if (mfaDone) redirect("/dashboard");

  return (
    <main className="auth-page">
      <div className="card">
        <h1 style={{ marginTop: 0, fontSize: 22 }}>Vérification en deux étapes</h1>
        <p className="muted">
          Compte : {user.email}. Saisissez le code à 6 chiffres affiché par votre application
          d'authentification.
        </p>
        <ActionForm action={verifyMfaCode}>
          <label>
            Code
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
            />
          </label>
          <button type="submit">Valider</button>
        </ActionForm>
        <form action="/auth/signout" method="post" style={{ marginTop: 12 }}>
          <button type="submit" className="secondary">Ce n'est pas moi / se déconnecter</button>
        </form>
      </div>
    </main>
  );
}
