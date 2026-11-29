import type { Metadata, Viewport } from "next";
import { I18nProvider } from "@/components/i18n-provider";
import { ServiceWorkerRegister } from "@/components/offline-ui";
import { getLang } from "@/lib/i18n/server";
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"}>
      <body>
        <I18nProvider lang={lang}>{children}</I18nProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
