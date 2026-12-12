import type { Metadata, Viewport } from "next";
import { Inter, Fraunces } from "next/font/google";
import "./globals.css";
import { AnalyticsProvider } from "@/components/analytics/AnalyticsProvider";
import { isPlatformHost, safeBranding } from "@/lib/club";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], weight: ["600", "700"] });

/** Names come from the club's settings (clubs.settings.branding). */
export async function generateMetadata(): Promise<Metadata> {
  const b = await safeBranding();
  return {
    title: { default: b.appName, template: `%s · ${b.appName}` },
    description: b.description,
    applicationName: b.appName,
    appleWebApp: { capable: true, title: b.appName, statusBarStyle: "default" },
    icons: { apple: "/icons/apple-touch-icon.png" },
    // club pages stay out of search engines; only the product site (membersgame.com) is listed
    robots: (await isPlatformHost()) ? undefined : { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#10331f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Vercel preview builds (the dev branch) use the dev database. Never shown on the live site. */
const isTestSite = process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "development";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const b = isTestSite ? await safeBranding() : null;
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="flex h-dvh flex-col">
        {isTestSite && (
          <div role="note" className="z-50 shrink-0 bg-gold-500 px-3 py-1 text-center text-xs font-bold text-forest-950">
            🧪 TEST SITE · practice data only, not the real {b?.appName}
          </div>
        )}
        {children}
        <AnalyticsProvider />
      </body>
    </html>
  );
}
