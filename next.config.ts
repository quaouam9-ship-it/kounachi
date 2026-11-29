import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  // Build de vérification à côté du serveur de développement (NEXT_DIST_DIR=.next-build).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // OCR des tickets : les fichiers de langue et le moteur WebAssembly de Tesseract
  // sont lus par chemin à l'exécution (non importés) ; sans ceci, Vercel ne les
  // embarque pas et la lecture échoue en production (ENOENT …/tesseract-core-*.wasm).
  outputFileTracingIncludes: {
    // Clé = route de la page qui lit les tickets (groupes de routes retirés).
    "/add": [
      "./node_modules/@tesseract.js-data/{ara,eng,fra}/4.0.0_best_int/*.traineddata.gz",
      // Variante choisie selon le processeur (simd, relaxedsimd, lstm…) : toutes.
      "./node_modules/tesseract.js-core/*.wasm",
    ],
  },
  // Photos de tickets : réduites dans le navigateur (≈ 300 Ko), plafond large par sécurité.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Lecture des tickets (OCR) : chargés depuis node_modules, pas empaquetés.
  serverExternalPackages: ["tesseract.js", "sharp"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
