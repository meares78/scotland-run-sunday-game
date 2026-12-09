/**
 * Tidy what golfers type so it's stored and shown consistently. Names are only re-cased when typed all
 * upper- or all lower-case: anything mixed (McNulty, DiLullo, DeAngelis) is kept exactly as typed.
 */
const SUFFIX: Record<string, string> = { jr: "Jr.", "jr.": "Jr.", sr: "Sr.", "sr.": "Sr.", ii: "II", iii: "III", iv: "IV", v: "V" };

function capWord(w: string): string {
  if (!w) return w;
  const lower = w.toLowerCase();
  if (SUFFIX[lower]) return SUFFIX[lower];
  // hyphens and apostrophes: each part capitalized (Smith-Jones, O'Brien, D'Angelo)
  if (/[-']/.test(lower)) return lower.split(/([-'])/).map((p) => (p === "-" || p === "'" ? p : capWord(p))).join("");
  // Mc + capital (McNulty); "Mac" is left alone (Mack, Macy…)
  if (/^mc[a-z]{2,}$/.test(lower)) return "Mc" + lower[2].toUpperCase() + lower.slice(3);
  return lower[0].toUpperCase() + lower.slice(1);
}

export function normalizeName(raw: string): string {
  const s = raw.trim().replace(/\s+/g, " ").replace(/[’‘`]/g, "'");
  if (!s) return s;
  const letters = s.replace(/[^A-Za-z]/g, "");
  const allUpper = letters.length > 1 && letters === letters.toUpperCase();
  const allLower = letters === letters.toLowerCase();
  if (!allUpper && !allLower) return s;            // mixed case: they meant it
  return s.split(" ").map(capWord).join(" ");
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** US numbers as (555) 555-1234 (a leading 1 is dropped); anything else is kept tidy but as typed. */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let d = s.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : s.replace(/\s+/g, " ");
}

export function normalizeVenmo(raw: string): string {
  return raw.trim().replace(/^@+/, "").replace(/\s+/g, "");
}

export function normalizeGhin(raw: string): string {
  return raw.replace(/\D/g, "");
}
