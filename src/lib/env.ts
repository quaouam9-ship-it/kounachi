function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Variable d'environnement manquante : ${name}`);
  return value;
}

// Accès explicites (Next.js n'inline NEXT_PUBLIC_* que sous cette forme).
export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: () =>
    required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  /**
   * URL publique (liens d'invitation / de réinitialisation envoyés par e-mail).
   * En production, jamais de repli silencieux sur localhost : NEXT_PUBLIC_SITE_URL,
   * sinon le domaine de production fourni par Vercel, sinon erreur explicite.
   */
  siteUrl: () => {
    const explicit = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
    if (explicit) return explicit;
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
    if (process.env.NODE_ENV === "production") {
      throw new Error("Variable d'environnement manquante : NEXT_PUBLIC_SITE_URL (URL https de production)");
    }
    return "http://localhost:3000";
  },
};
