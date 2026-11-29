import type { MetadataRoute } from "next";

// Manifeste PWA. Icônes du pack v1.1 (public/icons/) : Concept A en « any »,
// version plein cadre à 82 % en « maskable » (zone de sécurité Android).
// favicon.ico, icon.svg et apple-icon.png sont servis par src/app/ (conventions Next.js).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kounachi · كناشي",
    short_name: "Kounachi",
    description: "Votre carnet financier personnel et privé · كناشك المالي الشخصي والخاص",
    lang: "fr",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#FAF6EE",
    theme_color: "#2F6250",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
