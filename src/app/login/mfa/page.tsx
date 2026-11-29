import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { AuthShell } from "@/components/auth-shell";
import { requirePasswordSession } from "@/lib/auth";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { verifyMfaCode } from "./actions";

export default async function MfaPage() {
  const { user, mfaDone } = await requirePasswordSession();
  if (mfaDone) redirect("/dashboard");
  const t = await getDict();

  return (
    <AuthShell>
      <h2>{t.mfa.title}</h2>
      <p className="muted">{fmt(t.mfa.intro, { email: user.email ?? "" })}</p>
      <ActionForm action={verifyMfaCode}>
        <label>
          {t.mfa.code}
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
        <button type="submit" className="btn-block">{t.mfa.validate}</button>
      </ActionForm>
      <form action="/auth/signout" method="post" style={{ marginTop: 12, display: "grid" }}>
        <button type="submit" className="link-btn">{t.mfa.notMe}</button>
      </form>
    </AuthShell>
  );
}
