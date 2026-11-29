"use client";

import { useI18n } from "@/components/i18n-provider";

// Filet de sécurité pour les erreurs inattendues : message clair, sans détail technique.
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  const { t } = useI18n();
  return (
    <section className="card">
      <h2>{t.errorPage.title}</h2>
      <p className="muted">{t.errorPage.text}</p>
      <button type="button" onClick={reset}>{t.common.retry}</button>
    </section>
  );
}
