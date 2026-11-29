"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconHome, IconSettings, IconSparkles } from "./icons";

const LINKS = [
  { href: "/dashboard", label: "Tableau de bord", short: "Accueil", Icon: IconHome },
  { href: "/assistant", label: "Assistant", short: "Assistant", Icon: IconSparkles },
  { href: "/settings", label: "Paramètres", short: "Réglages", Icon: IconSettings },
];

/** Navigation : pilules en haut sur ordinateur, barre d'onglets en bas sur téléphone. */
export function AppNav({ variant }: { variant: "top" | "bottom" }) {
  const pathname = usePathname();
  return (
    <nav className={variant === "top" ? "nav-links" : "tabbar"} aria-label="Navigation principale">
      {LINKS.map(({ href, label, short, Icon }) => (
        <Link key={href} href={href} aria-current={pathname.startsWith(href) ? "page" : undefined}>
          <Icon />
          {variant === "top" ? label : short}
        </Link>
      ))}
    </nav>
  );
}
