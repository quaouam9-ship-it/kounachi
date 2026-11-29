"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "./i18n-provider";
import { IconHome, IconSettings, IconSparkles } from "./icons";

/** Navigation : pilules en haut sur ordinateur, barre d'onglets en bas sur téléphone. */
export function AppNav({ variant }: { variant: "top" | "bottom" }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const links = [
    { href: "/dashboard", label: t.nav.dashboard, short: t.nav.dashboardShort, Icon: IconHome },
    { href: "/assistant", label: t.nav.assistant, short: t.nav.assistant, Icon: IconSparkles },
    { href: "/settings", label: t.nav.settings, short: t.nav.settingsShort, Icon: IconSettings },
  ];
  return (
    <nav className={variant === "top" ? "nav-links" : "tabbar"} aria-label={t.nav.main}>
      {links.map(({ href, label, short, Icon }) => (
        <Link key={href} href={href} aria-current={pathname.startsWith(href) ? "page" : undefined}>
          <Icon />
          {variant === "top" ? label : short}
        </Link>
      ))}
    </nav>
  );
}
