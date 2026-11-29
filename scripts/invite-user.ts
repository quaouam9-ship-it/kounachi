/**
 * Invite un nouveau membre (moi, maman, puis d'autres plus tard).
 * Chaque invité reçoit un e-mail, choisit SON mot de passe, et obtient un
 * espace financier vide et privé. Aucun changement de code n'est nécessaire.
 *
 *   npm run invite -- maman@example.com "Maman"
 */
import { createClient } from "@supabase/supabase-js";

const [email, displayName = ""] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage : npm run invite -- <email> ["Nom affiché"]');
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
if (!url || !serviceKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY doivent être définies (.env.local).");
  process.exit(1);
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data, error } = await admin.auth.admin.inviteUserByEmail(email.toLowerCase(), {
  data: { display_name: displayName },
  redirectTo: `${siteUrl}/auth/confirm?next=/account/password`,
});

if (error) {
  console.error("Invitation échouée :", error.message);
  process.exit(1);
}
console.log(`Invitation envoyée à ${data.user.email} (id ${data.user.id}).`);
