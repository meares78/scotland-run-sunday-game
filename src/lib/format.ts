/** Fallback only: callers that know the club pass club.timeZone. */
const TZ = "America/New_York";

/** "2026-11-29" -> "Sun, Nov 29" (a date-only value; no timezone shifting). */
export function formatGameDate(isoDate: string, style: "short" | "long" = "short"): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  return date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: style === "long" ? "long" : "short",
    month: style === "long" ? "long" : "short",
    day: "numeric",
  });
}

/** Timestamp in Eastern time: "Sat 6:00 PM". */
export function formatEastern(ts: string, withDate = false, timeZone = TZ): string {
  return new Date(ts).toLocaleString("en-US", {
    timeZone,
    weekday: "short",
    ...(withDate ? { month: "short", day: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Today's date in the club's time zone (Eastern if none is given), as YYYY-MM-DD. `now` is for tests. */
export function todayEastern(timeZone = TZ, now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone });
}

export function initials(first?: string | null, last?: string | null, email?: string | null): string {
  const s = `${(first ?? "").trim()[0] ?? ""}${(last ?? "").trim()[0] ?? ""}`;
  return (s || (email ?? "?")[0]).toUpperCase();
}

export function fullName(p: { first_name?: string | null; last_name?: string | null; email?: string | null }): string {
  const n = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
  return n || (p.email ?? "Golfer");
}

/** What to call a game: "Palmer · 7:40 AM" for a scheduled round, "Sunday game" for a weekly one. */
export function gameTitle(g: { label?: string | null; teeTime?: string | null; seriesShort: string }): string {
  if (!g.label) return `${g.seriesShort} game`;
  if (!g.teeTime) return `${g.label} · tee time TBD`;
  const [h, m] = g.teeTime.split(":").map(Number);
  return `${g.label} · ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
