import type { MetadataRoute } from "next";

// Permet « Ajouter à l'écran d'accueil » sur téléphone.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Finance AI",
    short_name: "Finance",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#f4f5fb",
    theme_color: "#4f46e5",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
