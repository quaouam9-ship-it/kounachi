import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { AuthShell } from "@/components/auth-shell";
import { requirePasswordSession } from "@/lib/auth";
import { verifyMfaCode } from "./actions";

export default async function MfaPage() {
  const { user, mfaDone } = await requirePasswordSession();
  if (mfaDone) redirect("/dashboard");

  return (
    <AuthShell>
      <h2>Vérification en deux étapes</h2>
      <p className="muted">
        {user.email} — saisissez le code à 6 chiffres affiché par votre application
        d'authentification.
      </p>
      <ActionForm action={verifyMfaCode}>
        <label>
          Code
          <input
            name="code"
            className="code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            required
            autoFocus
          />
        </label>
        <button type="submit" className="btn-block">Valider</button>
      </ActionForm>
      <form action="/auth/signout" method="post" style={{ marginTop: 12, display: "grid" }}>
        <button type="submit" className="link-btn">Ce n'est pas moi / se déconnecter</button>
      </form>
    </AuthShell>
  );
}
