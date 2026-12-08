/**
 * Club settings: what can be set, how it's checked, and how two versions differ.
 * Pure functions, shared by the admin screen and (later) the Claude setup assistant, so both
 * propose changes the same way. The database repeats these checks (private.check_club_settings).
 */
import type { ClubFeature, ClubRules, ClubSettings, GameDaySetting } from "@/lib/club";
import { SUNDAY_GAME_RULES } from "@/engine/competition";
import { paidPositions, payoutWeights } from "@/engine/payouts";
import { allocate } from "@/engine/money";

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
const TOP_KEYS = ["branding", "primary_series_id", "game_days", "main_day", "features", "season", "rules"];

// ------------------------------------------------------------------ game rules
/** Every editable rule with its value filled in (the engine's defaults where a club hasn't said). */
export type FullRules = Required<Omit<ClubRules, "skinsMaxToPar">> & { skinsMaxToPar: number | null };
export function fullRules(r: ClubRules | undefined): FullRules {
  const d = SUNDAY_GAME_RULES;
  return {
    feeLowNetCents: d.feeLowNetCents, feeSkinsCents: d.feeSkinsCents, feeTwosCents: d.feeTwosCents, minPlayers: d.minPlayers,
    paidFraction: d.paidFraction, payoutLastToFirst: d.payoutLastToFirst, skinsBasis: d.skinsBasis, skinsMaxToPar: d.skinsMaxToPar,
    twosParThreesOnly: d.twosParThreesOnly, allowancePct: 100, minGolfersPerGroup: 2, ...(r ?? {}),
  };
}
const RULE_KEYS = Object.keys(fullRules(undefined)) as (keyof FullRules)[];
const intIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const numIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

function checkRules(r: unknown, errors: string[]): ClubRules | undefined {
  if (!isObj(r)) { errors.push("rules must be an object."); return undefined; }
  const out: ClubRules = {};
  for (const [k, v] of Object.entries(r)) {
    if (!RULE_KEYS.includes(k as keyof FullRules)) { errors.push(`Unknown rule: ${k}.`); continue; }
    switch (k) {
      case "feeLowNetCents": case "feeSkinsCents": case "feeTwosCents":
        if (!intIn(v, 0, 100000) || (v as number) % 100 !== 0) errors.push("Entry fees are whole dollars from $0 to $1,000.");
        else out[k] = v as number;
        break;
      case "minPlayers": if (!intIn(v, 2, 60)) errors.push("The minimum field must be 2 to 60 golfers."); else out.minPlayers = v as number; break;
      case "paidFraction": if (!numIn(v, 0.05, 0.5)) errors.push("Places paid must be 5% to 50% of the field."); else out.paidFraction = v as number; break;
      case "payoutLastToFirst": if (!numIn(v, 0.05, 1)) errors.push("Last paid place must get 5% to 100% of first place."); else out.payoutLastToFirst = v as number; break;
      case "skinsBasis": if (v !== "gross" && v !== "net") errors.push("Skins are gross or net."); else out.skinsBasis = v; break;
      case "skinsMaxToPar": if (v !== null && v !== -1) errors.push("Skins either need a birdie or better, or any score can win."); else out.skinsMaxToPar = v; break;
      case "twosParThreesOnly": if (typeof v !== "boolean") errors.push("Twos on par 3s only must be on or off."); else out.twosParThreesOnly = v; break;
      case "allowancePct": if (!intIn(v, 50, 100)) errors.push("Handicap allowance must be 50% to 100%."); else out.allowancePct = v as number; break;
      case "minGolfersPerGroup": if (!intIn(v, 1, 4)) errors.push("Golfers from the game per group must be 1 to 4."); else out.minGolfersPerGroup = v as number; break;
    }
  }
  const f = fullRules(out);
  if (f.feeLowNetCents + f.feeSkinsCents + f.feeTwosCents <= 0) errors.push("At least one entry fee must be more than $0.");
  return out;
}

/** What a field of `golfers` pays out under these rules: pots and the low-net places. */
export function examplePayout(r: ClubRules | undefined, golfers: number) {
  const f = fullRules(r);
  const lowNet = golfers * f.feeLowNetCents;
  const places = paidPositions(golfers, f.paidFraction);
  return {
    official: golfers >= f.minPlayers,
    lowNet, skins: golfers * f.feeSkinsCents, twos: golfers * f.feeTwosCents,
    places: allocate(lowNet, payoutWeights(places, f.payoutLastToFirst), SUNDAY_GAME_RULES.unitCents),
  };
}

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
  if (s.rules !== undefined) { const r = checkRules(s.rules, errors); if (r) out.rules = r; }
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
  if (b.settings.rules) {
    const ra = fullRules(a.settings.rules), rb = fullRules(b.settings.rules);
    const $ = (c: number) => `$${(c / 100).toLocaleString("en-US")}`;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    push("Low net entry", $(ra.feeLowNetCents), $(rb.feeLowNetCents));
    push("Skins entry", $(ra.feeSkinsCents), $(rb.feeSkinsCents));
    push("Twos entry", $(ra.feeTwosCents), $(rb.feeTwosCents));
    push("Golfers for an official game", String(ra.minPlayers), String(rb.minPlayers));
    push("Places paid", `${pct(ra.paidFraction)} of the field`, `${pct(rb.paidFraction)} of the field`);
    push("Last paid place gets", `${pct(ra.payoutLastToFirst)} of first`, `${pct(rb.payoutLastToFirst)} of first`);
    push("Skins", ra.skinsBasis === "gross" ? "Gross" : "Net", rb.skinsBasis === "gross" ? "Gross" : "Net");
    push("Skins need a birdie", ra.skinsMaxToPar === -1 ? "Yes" : "No", rb.skinsMaxToPar === -1 ? "Yes" : "No");
    push("Twos", ra.twosParThreesOnly ? "Par 3s only" : "Any hole", rb.twosParThreesOnly ? "Par 3s only" : "Any hole");
    push("Handicap allowance", `${ra.allowancePct}%`, `${rb.allowancePct}%`);
    push("Golfers from the game per group", String(ra.minGolfersPerGroup), String(rb.minGolfersPerGroup));
  }
  return out;
}
