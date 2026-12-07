import type { MetadataRoute } from "next";

/** Lets golfers add the app to their home screen (needed for alerts on iPhone). Branding is a club setting candidate. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Scotland Run Sunday Game",
    short_name: "Sunday Game",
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
