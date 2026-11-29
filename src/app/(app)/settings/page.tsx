import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { IconDownload, IconLock, IconShield, IconSliders, IconTrash } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { CURRENCIES, DEFAULT_CURRENCY } from "@/lib/format";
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
      <div className="page-head">
        <h1>Paramètres</h1>
        <p>Votre profil, votre sécurité et vos données.</p>
      </div>

      <div className="settings-grid">
        <section className="card">
          <h2><span className="chip-icon"><IconSliders /></span>Préférences</h2>
          {params.ai === "off" && (
            <p className="error" style={{ marginBottom: 12 }}>L'assistant IA est désactivé pour votre compte.</p>
          )}
          <ActionForm action={updatePreferences}>
            <label>
              Nom affiché
              <input name="display_name" defaultValue={profile?.display_name ?? ""} maxLength={80} />
            </label>
            <label>
              Devise par défaut des nouveaux comptes
              <select name="currency" defaultValue={settings?.currency ?? DEFAULT_CURRENCY}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label className="check-row">
              <input type="checkbox" name="ai_enabled" defaultChecked={settings?.ai_enabled ?? true} />
              Activer l'assistant IA
            </label>
            <button type="submit">Enregistrer</button>
          </ActionForm>
        </section>

        <section className="card">
          <h2><span className="chip-icon income"><IconShield /></span>Sécurité</h2>
          <p className="muted" style={{ marginTop: 0 }}>Connecté en tant que <strong>{user.email}</strong></p>
          <p>
            <Link href="/account/password" className="btn secondary"><IconLock /> Changer mon mot de passe</Link>
          </p>
          <MfaSection enabled={verifiedFactorCount > 0} />
        </section>

        <section className="card">
          <h2><span className="chip-icon gold"><IconDownload /></span>Exporter mes données</h2>
          <p className="muted" style={{ marginTop: 0 }}>L'export ne contient que vos données.</p>
          <div className="link-row">
            <a href="/api/export?format=json" className="btn secondary"><IconDownload /> Sauvegarde (JSON)</a>
            <a href="/api/export?format=csv" className="btn secondary"><IconDownload /> Transactions (CSV)</a>
          </div>
        </section>

        <section className="card danger-zone">
          <h2><span className="chip-icon danger"><IconTrash /></span>Supprimer mon compte</h2>
          <DeleteAccountForm />
        </section>
      </div>
    </>
  );
}
