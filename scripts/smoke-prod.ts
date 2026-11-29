/**
 * Contrôle rapide après déploiement de Kounachi · كناشي (aucune écriture).
 *
 *   npm run smoke -- https://kounachi.vercel.app
 *   npm run smoke -- https://kounachi.vercel.app --rate-limit
 *   KOUNACHI_BANK_TOKEN=kn_… npm run smoke -- https://kounachi.vercel.app
 *
 * - Pages publiques, en-têtes de sécurité, manifeste et icônes.
 * - Pages privées sans session : redirection vers /login (jamais 500).
 * - Réception des SMS : sans jeton → 401 ; avec --rate-limit, 11 mauvais jetons
 *   → 429 + Retry-After (bloque CETTE IP pour les mauvais jetons pendant
 *   15 min ; les bons jetons ne sont pas touchés).
 * - Avec KOUNACHI_BANK_TOKEN (variable d'environnement, jamais en argument :
 *   l'historique du terminal le garderait) : un message illisible → 422 et un
 *   OTP → 202, donc acceptés par la garde SANS rien écrire dans bank_notifications.
 * La connexion elle-même se teste à la main (aucun mot de passe dans ce script).
 */
const base = process.argv[2]?.replace(/\/+$/, "");
const withRateLimit = process.argv.includes("--rate-limit");
const token = process.env.KOUNACHI_BANK_TOKEN;
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Usage : npm run smoke -- https://votre-domaine [--rate-limit]");
  process.exit(2);
}

let failures = 0;
const ok = (label: string, pass: boolean, detail = "") => {
  if (!pass) failures++;
  console.log(`${pass ? "OK    " : "ÉCHEC "} ${label}${detail ? ` — ${detail}` : ""}`);
};
const get = (path: string) => fetch(`${base}${path}`, { redirect: "manual" });
const ingest = (body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/bank-notifications/ingest`, { method: "POST", body, headers, redirect: "manual" });
const isRedirectTo = (res: Response, path: string) =>
  [302, 303, 307, 308].includes(res.status) && (res.headers.get("location") ?? "").includes(path);

async function main() {
  console.log(`Contrôle de ${base}\n`);
  if (base.startsWith("https://")) ok("HTTPS", true);
  else ok("HTTPS", base.includes("localhost"), "attendu en production");

  // Pages publiques et en-têtes de sécurité.
  const login = await get("/login");
  ok("/login répond 200", login.status === 200, String(login.status));
  const csp = login.headers.get("content-security-policy") ?? "";
  ok("CSP avec nonce", /script-src[^;]*'nonce-/.test(csp));
  ok("CSP frame-ancestors 'none'", csp.includes("frame-ancestors 'none'"));
  ok("X-Frame-Options DENY", login.headers.get("x-frame-options") === "DENY");
  ok("X-Content-Type-Options nosniff", login.headers.get("x-content-type-options") === "nosniff");
  if (base.startsWith("https://")) {
    ok("HSTS", (login.headers.get("strict-transport-security") ?? "").includes("max-age="));
  }
  ok("Pas d'en-tête X-Powered-By", !login.headers.has("x-powered-by"));

  const manifest = await get("/manifest.webmanifest");
  const m = manifest.status === 200 ? ((await manifest.json()) as { name?: string; icons?: unknown[] }) : null;
  ok("Manifeste « Kounachi · كناشي »", m?.name === "Kounachi · كناشي", m?.name ?? String(manifest.status));
  for (const icon of ["/favicon.ico", "/icon.svg", "/apple-icon.png", "/icons/icon-192.png", "/icons/icon-maskable-512.png", "/sw.js"]) {
    const res = await get(icon);
    ok(`${icon} servi sans connexion`, res.status === 200, String(res.status));
  }

  // Pages et API privées sans session.
  for (const path of ["/dashboard", "/carnet", "/goals", "/settings"]) {
    const res = await get(path);
    ok(`${path} sans session → /login`, isRedirectTo(res, "/login"), `${res.status} ${res.headers.get("location") ?? ""}`);
  }
  const exportRes = await get("/api/export");
  ok("/api/export sans session → 401", exportRes.status === 401, String(exportRes.status));

  // Réception des SMS bancaires.
  const noToken = await ingest("CIH: paiement de 10 DH");
  ok("Réception sans jeton → 401", noToken.status === 401, String(noToken.status));

  if (withRateLimit) {
    let last: Response | null = null;
    for (let i = 0; i < 11; i++) {
      last = await ingest("CIH: paiement de 10 DH", { authorization: `Bearer kn_smoke_${"x".repeat(40)}${i}` });
      if (last.status === 429) break;
    }
    const retry = Number(last?.headers.get("retry-after"));
    ok("Mauvais jetons répétés → 429", last?.status === 429, String(last?.status));
    ok("429 avec Retry-After", retry >= 1 && retry <= 900, String(last?.headers.get("retry-after")));
    const body = last ? ((await last.json()) as { status?: string; error?: string }) : null;
    ok("Message d'erreur clair", body?.status === "rate_limited" && !!body.error, body?.error ?? "");
  } else {
    console.log("INFO   Limitation de débit non testée (ajoutez --rate-limit).");
  }

  if (token) {
    const unreadable = await ingest("Bonjour, ceci n'est pas une opération.", { authorization: `Bearer ${token}` });
    ok("Bon jeton, message illisible → 422 (rien d'écrit)", unreadable.status === 422,
      unreadable.status === 403 ? "403 : messages bancaires désactivés dans Paramètres" : String(unreadable.status));
    const otp = await ingest("Votre code OTP est 123456", { authorization: `Bearer ${token}` });
    ok("Bon jeton, OTP → 202 (rien d'écrit)", otp.status === 202, String(otp.status));
  } else {
    console.log("INFO   Bon jeton non testé (KOUNACHI_BANK_TOKEN absent).");
  }

  console.log(`\n${failures === 0 ? "Tout est en ordre." : `${failures} contrôle(s) en échec.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Erreur :", err instanceof Error ? err.message : err);
  process.exit(1);
});
