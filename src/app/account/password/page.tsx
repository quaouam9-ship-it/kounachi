import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AuthShell } from "@/components/auth-shell";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function setPassword(formData: FormData) {
  "use server";
  const { supabase } = await requireUser();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!z.string().min(12).max(200).safeParse(password).success) {
    redirect("/account/password?error=longueur");
  }
  if (password !== confirm) redirect("/account/password?error=diff");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect("/account/password?error=refus");
  // Les autres appareils connectés à ce compte sont déconnectés.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/dashboard");
}

const ERRORS: Record<string, string> = {
  longueur: "Le mot de passe doit contenir au moins 12 caractères.",
  diff: "Les deux mots de passe ne correspondent pas.",
  refus: "Mot de passe refusé (trop faible ou identique à l'ancien).",
};

export default async function PasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user } = await requireUser();
  const { error } = await searchParams;

  return (
    <AuthShell>
        <h2>Choisir un mot de passe</h2>
        <p className="muted">Compte : {user.email}</p>
        <form action={setPassword} className="stack">
          <label>
            Nouveau mot de passe (12 caractères minimum)
            <input name="password" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          <label>
            Confirmer
            <input name="confirm" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          {error && ERRORS[error] && <p className="error" role="alert">{ERRORS[error]}</p>}
          <button type="submit" className="btn-block">Enregistrer</button>
        </form>
        <p style={{ textAlign: "center", marginTop: 14 }}><Link href="/dashboard">Annuler</Link></p>
    </AuthShell>
  );
}
