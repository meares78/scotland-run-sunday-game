/**
 * How a golfer reached a screen: the `entry` property on screen_viewed and feature_used.
 *
 * Personalization needs this to tell organic use from use it caused. Without it, a shortcut the homepage promotes
 * would raise that feature's affinity score, which promotes it further (a self-reinforcing loop).
 *
 *   home_personalized  a homepage card placed by the personalization engine
 *   home_default       a homepage card in its default place (personalization off, or not yet built)
 *   tab_bar            the bottom navigation
 *   push               a push alert
 *   direct             the first screen after the app opened (home-screen icon, a shared link, a cold start from an alert)
 *   in_app             any other link or button inside the app
 *
 * Elements declare their entry with a `data-entry` attribute (the nearest ancestor wins). Pure, so it can be tested.
 */
export const ENTRIES = ["home_personalized", "home_default", "tab_bar", "push", "direct", "in_app"] as const;
export type Entry = (typeof ENTRIES)[number];

/** A tap marks the next screen for this long; a screen opened later than that wasn't caused by the tap. */
export const ENTRY_TTL_MS = 5000;

export interface PendingEntry { entry: Entry; at: number }

export function isEntry(v: unknown): v is Entry {
  return typeof v === "string" && (ENTRIES as readonly string[]).includes(v);
}

/** The entry for a screen opened at `now`. */
export function resolveEntry(pending: PendingEntry | null, now: number, firstScreenOfLoad: boolean): Entry {
  if (pending && now >= pending.at && now - pending.at <= ENTRY_TTL_MS) return pending.entry;
  return firstScreenOfLoad ? "direct" : "in_app";
}
