"use client";

// Filet de sécurité pour les erreurs inattendues : message clair, sans détail technique.
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="card">
      <h2>Une erreur est survenue</h2>
      <p className="muted">Vos données n'ont pas été modifiées. Réessayez dans un instant.</p>
      <button type="button" onClick={reset}>Réessayer</button>
    </section>
  );
}
