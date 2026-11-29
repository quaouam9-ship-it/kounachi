"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { fmt } from "@/lib/i18n/dict";
import { clearOfflineData, readPending } from "@/lib/offline-queue";
import { useI18n } from "./i18n-provider";
import { IconLogout, IconWifiOff } from "./icons";

/** Enregistre le service worker (mode hors connexion). */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return null;
}

/** Bandeau : saisies faites hors connexion à valider. */
export function PendingBanner() {
  const { t } = useI18n();
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  useEffect(() => {
    const update = () => setCount(readPending().length);
    update();
    window.addEventListener("finance-ai:pending", update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener("finance-ai:pending", update);
      window.removeEventListener("storage", update);
    };
  }, []);
  if (!count || pathname.startsWith("/add")) return null;
  return (
    <Link href="/add?offline=1" className="pending-banner">
      <IconWifiOff /> {fmt(t.quickAdd.pendingBanner, { count })}
    </Link>
  );
}

/** Déconnexion : efface d'abord les données hors ligne de l'appareil. */
export function LogoutButton() {
  const { t } = useI18n();
  return (
    <form
      action="/auth/signout"
      method="post"
      onSubmit={async (e) => {
        const form = e.currentTarget;
        e.preventDefault();
        await clearOfflineData();
        form.submit();
      }}
    >
      <button type="submit" className="icon-btn" aria-label={t.nav.logout} title={t.nav.logout}>
        <IconLogout className="flip-rtl" />
      </button>
    </form>
  );
}
