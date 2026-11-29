import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { CURRENCIES } from "@/lib/format";
import { updatePreferences } from "./actions";
import { DeleteAccountForm } from "./delete-account-form";
import { MfaSection } from "./mfa-section";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ai?: string }>;
}) {
  const { supabase, user } = await requireUser();
  const params = await searchParams;
  const [{ data: profile }, { data: settings }, { data: factors }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", user.id).single(),
    supabase.from("user_settings").select("currency, ai_enabled").eq("user_id", user.id).single(),
    supabase.auth.mfa.listFactors(),
  ]);
  const verifiedFactorCount = factors?.totp.length ?? 0;

  return (
    <>
      <section className="card">
        <h2>Préférences</h2>
        {params.ai === "off" && <p className="error">L'assistant IA est désactivé pour votre compte.</p>}
        <ActionForm action={updatePreferences}>
          <label>
            Nom affiché
            <input name="display_name" defaultValue={profile?.display_name ?? ""} maxLength={80} />
          </label>
          <label>
            Devise par défaut des nouveaux comptes
            <select name="currency" defaultValue={settings?.currency ?? "EUR"}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="checkbox"
              name="ai_enabled"
              defaultChecked={settings?.ai_enabled ?? true}
              style={{ width: "auto" }}
            />
            Activer l'assistant IA
          </label>
          <button type="submit">Enregistrer</button>
        </ActionForm>
      </section>

      <section className="card">
        <h2>Sécurité</h2>
        <p className="muted">Connecté en tant que {user.email}</p>
        <p><Link href="/account/password">Changer mon mot de passe</Link></p>
        <MfaSection enabled={verifiedFactorCount > 0} />
      </section>

      <section className="card">
        <h2>Exporter mes données</h2>
        <p className="muted">L'export ne contient que vos données.</p>
        <p style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <a href="/api/export?format=json">Sauvegarde complète (JSON)</a>
          <a href="/api/export?format=csv">Transactions (CSV)</a>
        </p>
      </section>

      <section className="card">
        <h2>Supprimer mon compte</h2>
        <DeleteAccountForm />
      </section>
    </>
  );
}
