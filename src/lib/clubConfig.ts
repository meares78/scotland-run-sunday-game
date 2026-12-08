/**
 * Club settings: what can be set, how it's checked, and how two versions differ.
 * Pure functions, shared by the admin screen and (later) the Claude setup assistant, so both
 * propose changes the same way. The database repeats these checks (private.check_club_settings).
 */
import type { ClubFeature, ClubSettings, GameDaySetting } from "@/lib/club";

export interface ClubConfig {
  timeZone: string;
  settings: ClubSettings;
}

export interface SeriesOption { id: string; label: string }

export const FEATURES: { key: ClubFeature; label: string; help: string }[] = [
  { key: "bets", label: "Side bets", help: "Golfers can bet each other (1v1 Nassau). Turning this off hides all bets." },
  { key: "team_bets", label: "2v2 better-ball bets", help: "Partner up for team Nassau bets." },
  { key: "vegas", label: "Vegas bets", help: "2v2 Vegas: both scores make a number, points per hole." },
  { key: "season", label: "Season leaderboard", help: "Year-long standings from official results." },
];

/** Days of the week, Monday first (as shown on screen). day: 0 = Sunday … 6 = Saturday. */
export const WEEKDAYS: { day: number; name: string; short: string }[] = [
  { day: 1, name: "Monday", short: "Mon" }, { day: 2, name: "Tuesday", short: "Tue" }, { day: 3, name: "Wednesday", short: "Wed" },
  { day: 4, name: "Thursday", short: "Thu" }, { day: 5, name: "Friday", short: "Fri" }, { day: 6, name: "Saturday", short: "Sat" },
  { day: 0, name: "Sunday", short: "Sun" },
];
export const weekdayName = (day: number) => WEEKDAYS.find((w) => w.day === day)?.name ?? `Day ${day}`;
const weekOrder = (day: number) => (day + 6) % 7;

/** A club's game days from its live day records, for settings saved before game days were a setting. */
export function gameDaysFromSeries(series: { day_of_week: number; name: string; id: string }[], primarySeriesId?: string) {
  const game_days: GameDaySetting[] = [...series].sort((a, b) => weekOrder(a.day_of_week) - weekOrder(b.day_of_week)).map((s) => ({ day: s.day_of_week, name: s.name }));
  const main = series.find((s) => s.id === primarySeriesId) ?? series[series.length - 1];
  return { game_days, main_day: main?.day_of_week };
}

export const RANK_BY: { key: "winnings" | "net"; label: string }[] = [
  { key: "winnings", label: "Total winnings" },
  { key: "net", label: "Net after entry fees" },
];

/** Time zones offered in the admin screen (the database accepts any valid zone). */
export const TIME_ZONES: { id: string; label: string }[] = [
  { id: "America/New_York", label: "Eastern" },
  { id: "America/Chicago", label: "Central" },
  { id: "America/Denver", label: "Mountain" },
  { id: "America/Phoenix", label: "Arizona" },
  { id: "America/Los_Angeles", label: "Pacific" },
  { id: "America/Anchorage", label: "Alaska" },
  { id: "Pacific/Honolulu", label: "Hawaii" },
];

const LIMITS = { club_name: 60, app_name: 30, full_name: 80, description: 200 } as const;
const BRANDING_KEYS = Object.keys(LIMITS) as (keyof typeof LIMITS)[];
const TOP_KEYS = ["branding", "primary_series_id", "game_days", "main_day", "features", "season"];

export function isTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return Boolean(tz); } catch { return false; }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Check a proposed config and return a clean copy (trimmed text, empty values dropped).
 * Errors are plain sentences an admin (or the assistant) can act on.
 */
export function validateClubConfig(input: unknown, seriesIds: string[]): { ok: true; config: ClubConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ["Settings must be an object."] };
  const tz = typeof input.timeZone === "string" ? input.timeZone : "";
  if (!isTimeZone(tz)) errors.push(`Unknown time zone: ${tz || "(none)"}.`);
  const s = isObj(input.settings) ? input.settings : null;
  if (!s) return { ok: false, errors: [...errors, "Settings are missing."] };
  for (const k of Object.keys(s)) if (!TOP_KEYS.includes(k)) errors.push(`Unknown setting: ${k}.`);

  const out: ClubSettings = {};
  // branding
  const b = s.branding === undefined ? {} : s.branding;
  if (!isObj(b)) errors.push("branding must be an object.");
  else {
    const branding: NonNullable<ClubSettings["branding"]> = {};
    for (const k of Object.keys(b)) {
      if (!BRANDING_KEYS.includes(k as keyof typeof LIMITS)) { errors.push(`Unknown branding setting: ${k}.`); continue; }
      const v = b[k];
      if (typeof v !== "string") { errors.push(`${k} must be text.`); continue; }
      const t = v.trim().replace(/\s+/g, " ");
      if (t.length > LIMITS[k as keyof typeof LIMITS]) errors.push(`${label(k)} is too long (${LIMITS[k as keyof typeof LIMITS]} characters at most).`);
      if (t) branding[k as keyof typeof LIMITS] = t;
    }
    if (!branding.club_name) errors.push("The club needs a name.");
    out.branding = branding;
  }
  // game days and the main day
  if (s.game_days !== undefined) {
    if (!Array.isArray(s.game_days) || s.game_days.length === 0) errors.push("Pick at least one game day.");
    else {
      const days: GameDaySetting[] = [];
      for (const d of s.game_days) {
        if (!isObj(d) || !Number.isInteger(d.day) || (d.day as number) < 0 || (d.day as number) > 6) { errors.push("A game day must be 0 (Sunday) to 6 (Saturday)."); continue; }
        for (const k of Object.keys(d)) if (k !== "day" && k !== "name") errors.push(`Unknown game day setting: ${k}.`);
        const day = d.day as number;
        if (days.some((x) => x.day === day)) { errors.push(`${weekdayName(day)} is listed twice.`); continue; }
        const name = typeof d.name === "string" ? d.name.trim().replace(/\s+/g, " ") : "";
        if (!name) errors.push(`${weekdayName(day)} needs a name.`);
        else if (name.length > 40) errors.push(`${weekdayName(day)}'s name is too long (40 characters at most).`);
        days.push({ day, name });
      }
      out.game_days = days.sort((a, b) => weekOrder(a.day) - weekOrder(b.day));
      if (typeof s.main_day !== "number" || !days.some((x) => x.day === s.main_day)) errors.push("The main game day must be one of the game days.");
      else out.main_day = s.main_day;
    }
  } else if (s.main_day !== undefined) errors.push("The main game day must be one of the game days.");
  // older versions name the main day by its record (publishing sets this from main_day)
  if (s.game_days === undefined && s.primary_series_id !== undefined && s.primary_series_id !== null && s.primary_series_id !== "") {
    if (typeof s.primary_series_id !== "string" || !seriesIds.includes(s.primary_series_id)) errors.push("The main game day must be one of this club's days.");
    else out.primary_series_id = s.primary_series_id;
  }
  // features
  const f = s.features === undefined ? {} : s.features;
  if (!isObj(f)) errors.push("features must be an object.");
  else {
    const features: NonNullable<ClubSettings["features"]> = {};
    for (const [k, v] of Object.entries(f)) {
      if (!FEATURES.some((x) => x.key === k)) { errors.push(`Unknown feature: ${k}.`); continue; }
      if (typeof v !== "boolean") { errors.push(`${k} must be on or off.`); continue; }
      features[k as ClubFeature] = v;
    }
    out.features = features;
  }
  // season
  const se = s.season === undefined ? {} : s.season;
  if (!isObj(se)) errors.push("season must be an object.");
  else {
    for (const k of Object.keys(se)) if (k !== "rank_by") errors.push(`Unknown season setting: ${k}.`);
    if (se.rank_by !== undefined && se.rank_by !== "winnings" && se.rank_by !== "net") errors.push("Season ranking must be winnings or net.");
    out.season = se.rank_by ? { rank_by: se.rank_by as "winnings" | "net" } : {};
  }
  return errors.length ? { ok: false, errors } : { ok: true, config: { timeZone: tz, settings: out } };
}

function label(k: string) {
  return ({ club_name: "Club name", app_name: "App name", full_name: "Full name", description: "Description" } as Record<string, string>)[k] ?? k;
}

export interface Change { what: string; from: string; to: string }

/** What changes going from `a` (live) to `b` (draft), in words. */
export function diffClubConfig(a: ClubConfig, b: ClubConfig, series: SeriesOption[]): Change[] {
  const out: Change[] = [];
  const push = (what: string, from: string, to: string) => { if (from !== to) out.push({ what, from, to }); };
  const tz = (id: string) => TIME_ZONES.find((z) => z.id === id)?.label ?? id;
  const mainOf = (c: ClubConfig) => (c.settings.main_day !== undefined ? weekdayName(c.settings.main_day)
    : c.settings.primary_series_id ? series.find((s) => s.id === c.settings.primary_series_id)?.label ?? "Unknown day" : "First day");
  const days = (c: ClubConfig) => (c.settings.game_days ? c.settings.game_days.map((d) => WEEKDAYS.find((w) => w.day === d.day)!.short).join(", ") : "Unchanged");
  const on = (s: ClubSettings, k: ClubFeature) => (s.features?.[k] !== false ? "On" : "Off");
  const rank = (s: ClubSettings) => RANK_BY.find((r) => r.key === (s.season?.rank_by ?? "winnings"))!.label;
  for (const k of BRANDING_KEYS) push(label(k), a.settings.branding?.[k] ?? "—", b.settings.branding?.[k] ?? "—");
  push("Time zone", tz(a.timeZone), tz(b.timeZone));
  if (b.settings.game_days) {
    push("Game days", days(a), days(b));
    for (const d of b.settings.game_days) {
      const before = a.settings.game_days?.find((x) => x.day === d.day);
      if (before) push(`${weekdayName(d.day)} name`, before.name, d.name);
      else out.push({ what: `${weekdayName(d.day)} (new)`, from: "—", to: d.name });
    }
  }
  push("Main game day", mainOf(a), mainOf(b));
  for (const f of FEATURES) push(f.label, on(a.settings, f.key), on(b.settings, f.key));
  push("Season ranking", rank(a.settings), rank(b.settings));
  return out;
}
