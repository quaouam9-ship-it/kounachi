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
  // Photos de tickets : réduites dans le navigateur (≈ 300 Ko), plafond large par sécurité.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Lecture des tickets (OCR) : chargés depuis node_modules, pas empaquetés.
  serverExternalPackages: ["tesseract.js", "sharp"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
