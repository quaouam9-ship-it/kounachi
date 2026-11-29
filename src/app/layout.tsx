import type { Metadata, Viewport } from "next";
import { I18nProvider } from "@/components/i18n-provider";
import { DigitNormalizer } from "@/components/digit-normalizer";
import { ServiceWorkerRegister } from "@/components/offline-ui";
import { getLang } from "@/lib/i18n/server";
// Readex Pro (licence OFL), servie par l'application : sous-ensembles arabe et latin.
import "@fontsource/readex-pro/400.css";
import "@fontsource/readex-pro/500.css";
import "@fontsource/readex-pro/600.css";
import "@fontsource/readex-pro/700.css";
import "./globals.css";

// Rendu dynamique partout : chaque page reçoit le nonce CSP de sa requête.
export const dynamic = "force-dynamic";

/** Titre et description dans la langue de l'interface (Kounachi / كناشي). */
export async function generateMetadata(): Promise<Metadata> {
  const lang = await getLang();
  return lang === "ar"
    ? {
        title: "كناشي · Kounachi",
        description: "كناشك المالي الشخصي والخاص",
        applicationName: "كناشي",
        robots: { index: false, follow: false },
      }
    : {
        title: "Kounachi · كناشي",
        description: "Votre carnet financier personnel et privé",
        applicationName: "Kounachi",
        robots: { index: false, follow: false },
      };
}

// Barre du navigateur sur téléphone : Ivoire (clair) / Ardoise (sombre), charte v1.1.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF6EE" },
    { media: "(prefers-color-scheme: dark)", color: "#1F2A2E" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"}>
      <body>
        <I18nProvider lang={lang}>{children}</I18nProvider>
        <ServiceWorkerRegister />
        <DigitNormalizer />
      </body>
    </html>
  );
}
