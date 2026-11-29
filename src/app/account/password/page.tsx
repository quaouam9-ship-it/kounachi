import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AuthShell } from "@/components/auth-shell";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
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

export default async function PasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user } = await requireUser();
  const { error } = await searchParams;
  const t = await getDict();
  const errors: Record<string, string> = {
    longueur: t.password.tooShort,
    diff: t.password.mismatch,
    refus: t.password.refused,
  };

  return (
    <AuthShell>
      <h2>{t.password.title}</h2>
      <p className="muted">{fmt(t.password.account, { email: user.email ?? "" })}</p>
      <form action={setPassword} className="stack">
        <label>
          {t.password.newPassword}
          <input name="password" type="password" autoComplete="new-password" minLength={12} required />
        </label>
        <label>
          {t.password.confirm}
          <input name="confirm" type="password" autoComplete="new-password" minLength={12} required />
        </label>
        {error && errors[error] && <p className="error" role="alert">{errors[error]}</p>}
        <button type="submit" className="btn-block">{t.common.save}</button>
      </form>
      <p style={{ textAlign: "center", marginTop: 14 }}><Link href="/dashboard">{t.common.cancel}</Link></p>
    </AuthShell>
  );
}