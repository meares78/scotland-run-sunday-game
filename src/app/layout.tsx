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
};

export const viewport: Viewport = {
  themeColor: "#10331f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
