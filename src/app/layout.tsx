import type { Metadata, Viewport } from "next";
import { Inter, Fraunces } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], weight: ["600", "700"] });

export const metadata: Metadata = {
  title: { default: "Sunday Game", template: "%s · Sunday Game" },
  description: "Scotland Run Sunday Game: sign-ups, groups, live scoring and payouts.",
  applicationName: "Sunday Game",
  appleWebApp: { capable: true, title: "Sunday Game", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#10331f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Vercel preview builds (the dev branch) use the dev database. Never shown on the live site. */
const isTestSite = process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "development";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="flex h-dvh flex-col">
        {isTestSite && (
          <div role="note" className="z-50 shrink-0 bg-gold-500 px-3 py-1 text-center text-xs font-bold text-forest-950">
            🧪 TEST SITE · practice data only, not the real Sunday Game
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
