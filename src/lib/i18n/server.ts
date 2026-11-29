import "server-only";
import { cookies } from "next/headers";
import { DICTS, type Lang } from "./dict";

export const LANG_COOKIE = "lang";

/** Langue de l'interface, mémorisée par appareil dans un cookie (français par défaut). */
export async function getLang(): Promise<Lang> {
  const value = (await cookies()).get(LANG_COOKIE)?.value;
  return value === "ar" ? "ar" : "fr";
}

export async function getDict() {
  return DICTS[await getLang()];
}

export async function setLangCookie(lang: Lang) {
  (await cookies()).set(LANG_COOKIE, lang, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}

/** Valeur stockée dans user_settings.locale. */
export function localeForLang(lang: Lang) {
  return lang === "ar" ? "ar-MA" : "fr-FR";
}
