import type { MetadataRoute } from "next";

// Permet « Ajouter à l'écran d'accueil » sur téléphone (charte v1.1).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kounachi · كناشي",
    short_name: "Kounachi",
    description: "Votre carnet financier personnel et privé · كناشك المالي الشخصي والخاص",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#FAF6EE",
    theme_color: "#2F6250",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
