"use client";

import { createContext, useContext } from "react";
import { DICTS, type Dict, type Lang } from "@/lib/i18n/dict";

const I18nContext = createContext<{ lang: Lang; t: Dict }>({ lang: "fr", t: DICTS.fr });

export function I18nProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <I18nContext.Provider value={{ lang, t: DICTS[lang] }}>{children}</I18nContext.Provider>;
}

/** Textes de l'interface dans la langue choisie (composants client). */
export function useI18n() {
  return useContext(I18nContext);
}
