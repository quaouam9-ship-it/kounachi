"use client";

import Link from "next/link";
import { useI18n } from "./i18n-provider";

/**
 * Identité Kounachi / كناشي. Le nom de la langue de l'interface vient d'abord :
 * « Kounachi · كناشي » en français, « كناشي · Kounachi » en arabe.
 */
export function Brand({ href = "/dashboard", className = "" }: { href?: string; className?: string }) {
  const { lang } = useI18n();
  const [main, other] = lang === "ar" ? ["كناشي", "Kounachi"] : ["Kounachi", "كناشي"];
  return (
    <Link href={href} className={`brand ${className}`} aria-label={`${main} – ${other}`}>
      {/* Icône officielle du pack v1.1 (Concept A) : version claire ou sombre selon le thème. */}
      <picture className="brand-mark">
        <source srcSet="/icons/kounachi-app-dark.svg" media="(prefers-color-scheme: dark)" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/kounachi-app-light.svg" alt="" width={34} height={34} decoding="async" />
      </picture>
      <span className="brand-name">
        <span lang={lang}>{main}</span>
        <small lang={lang === "ar" ? "fr" : "ar"}>{other}</small>
      </span>
    </Link>
  );
}
