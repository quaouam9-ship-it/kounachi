"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "./i18n-provider";
import { IconHome, IconNotebook, IconPlus, IconSettings, IconSparkles, IconTarget } from "./icons";

/** Navigation : pilules en haut sur ordinateur, barre d'onglets en bas sur téléphone. */
export function AppNav({ variant }: { variant: "top" | "bottom" }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const links = [
    { href: "/dashboard", label: t.nav.dashboard, short: t.nav.dashboardShort, Icon: IconHome },
    { href: "/goals", label: t.nav.goals, short: t.nav.goals, Icon: IconTarget },
    { href: "/carnet", label: t.nav.carnet, short: t.nav.carnet, Icon: IconNotebook },
    { href: "/assistant", label: t.nav.assistant, short: t.nav.assistant, Icon: IconSparkles },
    { href: "/settings", label: t.nav.settings, short: t.nav.settingsShort, Icon: IconSettings },
  ];
  return (
    <nav className={variant === "top" ? "nav-links" : "tabbar"} aria-label={t.nav.main}>
      {links.map(({ href, label, short, Icon }) => (
        <Link
          key={href}
          href={href}
          title={label}
          aria-current={pathname.startsWith(href) ? "page" : undefined}
        >
          <Icon />
          <span className="nav-label">{variant === "top" ? label : short}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Bouton flottant « + » : saisir une dépense en quelques secondes, depuis n'importe quelle page. */
export function AddButton() {
  const pathname = usePathname();
  const { t } = useI18n();
  if (pathname.startsWith("/add")) return null;
  return (
    <Link href="/add" className="fab" aria-label={t.nav.add} title={t.nav.add}>
      <IconPlus />
    </Link>
  );
}
