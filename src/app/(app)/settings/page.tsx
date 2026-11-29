import { headers } from "next/headers";
import Link from "next/link";
import { setLanguage } from "@/app/lang-actions";
import { ActionForm, FieldError } from "@/components/action-form";
import { IconBell, IconDownload, IconList, IconLock, IconShield, IconSliders, IconTrash, IconWallet } from "@/components/icons";
import { updateBankSettings } from "../bank-actions";
import { BankToken } from "./bank-token";
import { requireUser } from "@/lib/auth";
import { CURRENCIES, DEFAULT_CURRENCY } from "@/lib/format";
import { getDict, getLang } from "@/lib/i18n/server";
import { updatePreferences } from "./actions";
import { DeleteAccountForm } from "./delete-account-form";
import { MfaSection } from "./mfa-section";

const LANGUAGE_CHOICES = [
  { value: "fr", label: "Français" },
  { value: "ar", label: "العربية" },
] as const;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ai?: string }>;
}) {
  const { supabase, user } = await requireUser();
  const params = await searchParams;
  const [{ data: profile }, { data: settings }, { data: factors }, lang, t] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", user.id).single(),
    supabase.from("user_settings").select("currency, ai_enabled, preferences").eq("user_id", user.id).single(),
    supabase.auth.mfa.listFactors(),
    getLang(),
    getDict(),
  ]);
  // Messages bancaires (lot G) : préférences et comptes proposés.
  const [{ data: bank }, { data: accounts }, h] = await Promise.all([
    supabase
      .from("bank_sync_settings")
      .select("enabled, auto_apply, default_bank_account_id, cash_account_id, token_created_at")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("accounts").select("id, name, type, currency").eq("user_id", user.id).eq("archived", false).order("created_at"),
    headers(),
  ]);
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
  const tokenSince = bank?.token_created_at
    ? new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : "fr-MA", { dateStyle: "long", timeZone: "Africa/Casablanca" }).format(new Date(bank.token_created_at))
    : null;
  const b = t.bank;
  const verifiedFactorCount = factors?.totp.length ?? 0;

  return (
    <>
      <div className="page-head">
        <h1>{t.settings.title}</h1>
        <p>{t.settings.subtitle}</p>
        <p style={{ marginTop: 12 }}>
          <Link href="/accounts" className="btn secondary"><IconWallet /> {t.accounts.manageLink}</Link>{" "}
          <Link href="/categories" className="btn secondary"><IconList /> {t.categoriesPage.manage}</Link>
        </p>
      </div>

      <div className="settings-grid">
        <section className="card">
          <h2><span className="chip-icon"><IconSliders /></span>{t.settings.preferences}</h2>
          {params.ai === "off" && <p className="error" style={{ marginBottom: 12 }}>{t.settings.aiOff}</p>}

          <p className="field-label">{t.settings.language}</p>
          <div className="segmented lang-choice">
            {LANGUAGE_CHOICES.map((choice) => (
              <form action={setLanguage} key={choice.value}>
                <input type="hidden" name="lang" value={choice.value} />
                <button
                  type="submit"
                  lang={choice.value}
                  aria-pressed={lang === choice.value}
                  className={lang === choice.value ? "active" : ""}
                >
                  {choice.label}
                </button>
              </form>
            ))}
          </div>

          <ActionForm action={updatePreferences} style={{ marginTop: 14 }}>
            <label>
              {t.settings.displayName}
              <input name="display_name" defaultValue={profile?.display_name ?? ""} maxLength={80} dir="auto" />
            </label>
            <label>
              {t.settings.defaultCurrency}
              <select name="currency" defaultValue={settings?.currency ?? DEFAULT_CURRENCY}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label className="check-row">
              <input type="checkbox" name="ai_enabled" defaultChecked={settings?.ai_enabled ?? true} />
              {t.settings.enableAi}
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                name="reminders"
                defaultChecked={(settings?.preferences as { reminders?: boolean } | null)?.reminders !== false}
              />
              {t.settings.reminders}
            </label>
            <button type="submit">{t.common.save}</button>
          </ActionForm>
        </section>

        <section className="card">
          <h2>
            <span className="chip-icon income"><IconShield /></span>{t.settings.security}
            <span className={verifiedFactorCount > 0 ? "badge ok" : "badge gold"} style={{ marginInlineStart: "auto" }}>
              {verifiedFactorCount > 0 ? t.settings.mfaOn : t.settings.mfaOff}
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            {t.settings.loggedInAs} <strong dir="ltr">{user.email}</strong>
          </p>
          <p>
            <Link href="/account/password" className="btn secondary"><IconLock /> {t.settings.changePassword}</Link>
          </p>
          <MfaSection enabled={verifiedFactorCount > 0} />
        </section>

        <section className="card bank-card">
          <h2>
            <span className="chip-icon ai"><IconBell /></span>{b.title}
            <span className={bank?.enabled ? "badge ok" : "badge"} style={{ marginInlineStart: "auto" }}>
              {bank?.enabled ? (bank.auto_apply ? b.modeAuto : b.modeManual) : b.statusOff}
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>{b.intro}</p>
          <ActionForm action={updateBankSettings}>
            <label className="check-row">
              <input type="checkbox" name="enabled" defaultChecked={bank?.enabled ?? false} />
              {b.enable}
            </label>
            <div className="row-2">
              <label>
                {b.bankAccount}
                <select name="default_bank_account_id" defaultValue={bank?.default_bank_account_id ?? ""}>
                  <option value="">{b.chooseAccount}</option>
                  {accounts?.filter((a) => a.type !== "cash").map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                  ))}
                </select>
                <FieldError name="default_bank_account_id" />
              </label>
              <label>
                {b.cashAccount}
                <select name="cash_account_id" defaultValue={bank?.cash_account_id ?? ""}>
                  <option value="">{b.chooseAccount}</option>
                  {accounts?.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                  ))}
                </select>
                <FieldError name="cash_account_id" />
              </label>
            </div>
            <fieldset className="stack bank-mode">
              <legend className="field-label">{b.mode}</legend>
              <label className="check-row">
                <input type="radio" name="mode" value="manual" defaultChecked={!bank?.auto_apply} />
                <span><strong>{b.modeManual}</strong><br /><span className="muted small">{b.modeManualHint}</span></span>
              </label>
              <label className="check-row">
                <input type="radio" name="mode" value="auto" defaultChecked={bank?.auto_apply ?? false} />
                <span><strong>{b.modeAuto}</strong><br /><span className="muted small">{b.modeAutoHint}</span></span>
              </label>
            </fieldset>
            <button type="submit" className="secondary">{t.common.save}</button>
          </ActionForm>
          <BankToken since={tokenSince} endpoint={`${origin}/api/bank-notifications/ingest`} />
        </section>

        <section className="card">
          <h2><span className="chip-icon gold"><IconDownload /></span>{t.settings.exportTitle}</h2>
          <p className="muted" style={{ marginTop: 0 }}>{t.settings.exportNote}</p>
          <div className="link-row">
            <a href="/api/export?format=json" className="btn secondary"><IconDownload /> {t.settings.exportJson}</a>
            <a href="/api/export?format=csv" className="btn secondary"><IconDownload /> {t.settings.exportCsv}</a>
          </div>
        </section>

        <section className="card danger-zone">
          <h2><span className="chip-icon danger"><IconTrash /></span>{t.settings.deleteTitle}</h2>
          <DeleteAccountForm />
        </section>
      </div>
    </>
  );
}
