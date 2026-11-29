import { setLanguage } from "@/app/lang-actions";
import { getDict, getLang } from "@/lib/i18n/server";

/** Bouton « العربية / Français » : bascule vers l'autre langue. */
export async function LangSwitch({ className = "lang-switch" }: { className?: string }) {
  const [lang, t] = await Promise.all([getLang(), getDict()]);
  return (
    <form action={setLanguage}>
      <input type="hidden" name="lang" value={lang === "ar" ? "fr" : "ar"} />
      <button type="submit" className={className} lang={lang === "ar" ? "fr" : "ar"}>
        {t.common.otherLanguage}
      </button>
    </form>
  );
}
