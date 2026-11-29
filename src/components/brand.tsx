"use client";

import Link from "next/link";
import { useI18n } from "./i18n-provider";
import { IconLogo } from "./icons";

/**
 * Identité Kounachi / كناشي. Le nom de la langue de l'interface vient d'abord :
 * « Kounachi · كناشي » en français, « كناشي · Kounachi » en arabe.
 */
export function Brand({ href = "/dashboard", className = "" }: { href?: string; className?: string }) {
  const { lang } = useI18n();
  const [main, other] = lang === "ar" ? ["كناشي", "Kounachi"] : ["Kounachi", "كناشي"];
  return (
    <Link href={href} className={`brand ${className}`} aria-label={`${main} – ${other}`}>
      <span className="brand-mark"><IconLogo /></span>
      <span className="brand-name">
        <span lang={lang}>{main}</span>
        <small lang={lang === "ar" ? "fr" : "ar"}>{other}</small>
      </span>
    </Link>
  );
}
