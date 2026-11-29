import type { Metadata, Viewport } from "next";
import "./globals.css";

// Rendu dynamique partout : chaque page reçoit le nonce CSP de sa requête.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Finance AI",
  description: "Votre espace financier personnel et privé",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#4f46e5",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
