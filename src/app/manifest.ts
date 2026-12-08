import type { MetadataRoute } from "next";
import { safeBranding } from "@/lib/club";

/** Lets golfers add the app to their home screen (needed for alerts on iPhone). Names come from the club's settings. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const b = await safeBranding();
  return {
    name: b.fullName,
    short_name: b.appName,
    description: "Sign-ups, groups, live scoring, results and bets.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#10331f",
    theme_color: "#10331f",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
