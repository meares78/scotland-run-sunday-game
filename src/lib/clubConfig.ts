import { unitsFor, type Units } from "@/lib/units";
/**
 * Club settings: what can be set, how it's checked, and how two versions differ.
 * Pure functions, shared by the admin screen and (later) the Claude setup assistant, so both
 * propose changes the same way. The database repeats these checks (private.check_club_settings).
 */
import type { ClubFeature, ClubRules, ClubSettings, FormatSetting, GameDayClose, GameDaySetting } from "@/lib/club";
import type { FormatSpec } from "@/engine/competition";
import { formatSummary } from "@/lib/gameModel";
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
  { key: "leo", label: "Leo bets", help: "1v1 or 2v2: a bet on each nine, an automatic press every time a bet goes 2 down, and birdies (e.g. 4/2/1)." },
  { key: "leo18", label: "Leo 18 bets", help: "1v1 or 2v2: an 18-hole match, a new match each time one is closed out, and birdies (e.g. 10/5/1)." },
  { key: "side_rounds", label: "Bets outside the game", help: "Members playing on a game day without entering the game keep their own card and can bet anyone playing (1v1 or 2v2). They never show in the game." },
  { key: "live_scoring", label: "Live leaderboard", help: "Members see the leaderboard and every group's scores during the round. Off: they see their own group until they've signed their card." },
  { key: "season", label: "Season leaderboard", help: "Year-long standings from official results." },
];

/** Features that are off unless a club turns them on. */
export const OFF_BY_DEFAULT: ClubFeature[] = ["leo", "leo18", "side_rounds", "live_scoring"];
/** Is a feature on in these settings (most are on unless switched off; some are off unless switched on). */
export const featureOn = (s: ClubSettings, k: ClubFeature) => (OFF_BY_DEFAULT.includes(k) ? s.features?.[k] === true : s.features?.[k] !== false);

/** Days of the week, Monday first (as shown on screen). day: 0 = Sunday … 6 = Saturday. */
export const WEEKDAYS: { day: number; name: string; short: string }[] = [
  { day: 1, name: "Monday", short: "Mon" }, { day: 2, name: "Tuesday", short: "Tue" }, { day: 3, name: "Wednesday", short: "Wed" },
  { day: 4, name: "Thursday", short: "Thu" }, { day: 5, name: "Friday", short: "Fri" }, { day: 6, name: "Saturday", short: "Sat" },
  { day: 0, name: "Sunday", short: "Sun" },
];
export const weekdayName = (day: number) => WEEKDAYS.find((w) => w.day === day)?.name ?? `Day ${day}`;
const weekOrder = (day: number) => (day + 6) % 7;

/** Postgres interval text ("06:00:00", "-07:00:00", "1 day -18:00:00") as minutes, or null. */
export function intervalMinutes(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /^(?:(-?\d+) days?)?\s*(?:(-|\+)?(\d+):(\d+)(?::\d+(?:\.\d+)?)?)?$/.exec(v.trim());
  if (!m || (m[1] === undefined && m[3] === undefined)) return null;
  const days = Number(m[1] ?? 0), mins = Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
  return days * 1440 + (m[2] === "-" ? -mins : mins);
}
/** A day's sign-up close from its stored offset (minutes before the game date's midnight). */
export function closeFromOffset(v: string | null | undefined): GameDayClose | null {
  const m = intervalMinutes(v);
  if (m === null) return null;
  const days_before = Math.max(0, Math.min(6, Math.ceil(m / 1440)));
  const t = ((days_before * 1440 - m) % 1440 + 1440) % 1440;
  return { days_before, time: `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` };
}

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
const TOP_KEYS = ["branding", "primary_series_id", "game_days", "main_day", "features", "season", "formats", "trip"];

// ------------------------------------------------------------------ game rules
/** Every editable rule with its value filled in (the engine's defaults where a club hasn't said). */
export type FullRules = Required<Omit<ClubRules, "skinsMaxToPar">> & { skinsMaxToPar: number | null };
export function fullRules(r: ClubRules | undefined): FullRules {
  const d = SUNDAY_GAME_RULES;
  return {
    feeLowNetCents: d.feeLowNetCents, feeLowGrossCents: 0, feeSkinsCents: d.feeSkinsCents, feeTwosCents: d.feeTwosCents, minPlayers: d.minPlayers,
    paidFraction: d.paidFraction, payoutLastToFirst: d.payoutLastToFirst, skinsBasis: d.skinsBasis, skinsMaxToPar: d.skinsMaxToPar,
    twosParThreesOnly: d.twosParThreesOnly, allowancePct: 100, minGolfersPerGroup: 2, format: { kind: "stroke" }, ...(r ?? {}),
  };
}

/** The game types an admin can pick, in plain words. */
export const GAME_TYPES: { key: string; label: string; spec: FormatSpec }[] = [
  { key: "stroke", label: "Low net (stroke play)", spec: { kind: "stroke" } },
  { key: "stableford-net", label: "Stableford, net", spec: { kind: "stableford", basis: "net" } },
  { key: "stableford-gross", label: "Stableford, gross", spec: { kind: "stableford", basis: "gross" } },
  { key: "bb2-net", label: "2-man better ball, net", spec: { kind: "better_ball", teamSize: 2, ballsCount: 1, basis: "net" } },
  { key: "bb2-gross", label: "2-man better ball, gross", spec: { kind: "better_ball", teamSize: 2, ballsCount: 1, basis: "gross" } },
  { key: "bb4-net", label: "4-man better ball, net", spec: { kind: "better_ball", teamSize: 4, ballsCount: 1, basis: "net" } },
  { key: "bb4-gross", label: "4-man better ball, gross", spec: { kind: "better_ball", teamSize: 4, ballsCount: 1, basis: "gross" } },
];
export function gameTypeKey(f: FormatSpec | undefined): string {
  const x = f ?? { kind: "stroke" };
  if (x.kind === "stroke") return "stroke";
  if (x.kind === "stableford") return `stableford-${x.basis}`;
  return `bb${x.teamSize}-${x.basis}`;
}

function checkFormatSpec(v: unknown, errors: string[]): FormatSpec | undefined {
  if (!isObj(v)) { errors.push("Unknown game type."); return undefined; }
  if (v.kind === "stroke" && Object.keys(v).length === 1) return { kind: "stroke" };
  if (v.kind === "stableford" && (v.basis === "net" || v.basis === "gross") && Object.keys(v).length === 2) return { kind: "stableford", basis: v.basis };
  if (v.kind === "better_ball") {
    if (v.basis !== "net" && v.basis !== "gross") { errors.push("Better ball is net or gross."); return undefined; }
    if (v.teamSize !== 2 && v.teamSize !== 4) { errors.push("Better ball teams are 2 or 4 golfers."); return undefined; }
    if (!intIn(v.ballsCount, 1, v.teamSize)) { errors.push("Balls that count must be 1 to the team size."); return undefined; }
    for (const k of Object.keys(v)) if (!["kind", "basis", "teamSize", "ballsCount"].includes(k)) errors.push(`Unknown game setting: ${k}.`);
    return { kind: "better_ball", teamSize: v.teamSize, ballsCount: v.ballsCount as number, basis: v.basis };
  }
  errors.push("Unknown game type.");
  return undefined;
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
      case "format": { const f = checkFormatSpec(v, errors); if (f) out.format = f; break; }
      case "feeLowNetCents": case "feeLowGrossCents": case "feeSkinsCents": case "feeTwosCents":
        if (!intIn(v, 0, 100000) || (v as number) % 100 !== 0) errors.push("Entry fees are whole amounts from 0 to 1,000.");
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
  if (f.feeLowNetCents + f.feeLowGrossCents + f.feeSkinsCents + f.feeTwosCents <= 0) errors.push("At least one entry fee must be more than 0.");
  if (f.format.kind !== "stroke" && f.feeLowGrossCents > 0) errors.push("A low gross pot goes with low net only.");
  return out;
}

function checkFormats(v: unknown, errors: string[]): FormatSetting[] | undefined {
  if (!Array.isArray(v) || v.length === 0) { errors.push("Add at least one format."); return undefined; }
  if (v.length > 12) errors.push("At most 12 formats.");
  const out: FormatSetting[] = [];
  for (const f of v) {
    if (!isObj(f)) { errors.push("Each format must be an object."); continue; }
    for (const k of Object.keys(f)) if (!["key", "name", "rules"].includes(k)) errors.push(`Unknown format setting: ${k}.`);
    const key = typeof f.key === "string" ? f.key : "";
    const name = typeof f.name === "string" ? f.name.trim().replace(/\s+/g, " ") : "";
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(key)) errors.push("Each format needs a short key (letters, numbers, dashes).");
    else if (out.some((x) => x.key === key)) errors.push(`Two formats share the key ${key}.`);
    if (!name) errors.push("Each format needs a name.");
    else if (name.length > 40) errors.push(`${name}: the name is too long (40 characters at most).`);
    else if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) errors.push(`Two formats are called ${name}.`);
    const rules = checkRules(f.rules ?? {}, errors) ?? {};
    out.push({ key, name, rules });
  }
  return out;
}

/** A format key from a name: "Saturday Stableford" -> "saturday-stableford" (unique among `taken`). */
export function formatKeyFor(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 26) || "format";
  let k = base, n = 2;
  while (taken.includes(k)) k = `${base}-${n++}`;
  return k;
}

/** What a field of `golfers` pays out under these rules: pots and the main pot's places (teams for better ball). */
export function examplePayout(r: ClubRules | undefined, golfers: number) {
  // the form passes what's typed so far: a cleared box (NaN) or a half-typed amount shows as $0 / the default
  // rather than breaking the screen
  const typed = fullRules(r), d = fullRules(undefined);
  const f = { ...typed } as typeof typed;
  for (const k of Object.keys(f) as (keyof typeof f)[]) {
    const v = f[k];
    if (typeof v === "number" && !Number.isFinite(v)) (f as Record<string, unknown>)[k] = String(k).startsWith("fee") ? 0 : d[k];
  }
  for (const k of ["feeLowNetCents", "feeLowGrossCents", "feeSkinsCents", "feeTwosCents"] as const) f[k] = Math.max(0, Math.round(f[k]));
  const lowNet = golfers * f.feeLowNetCents, lowGross = golfers * f.feeLowGrossCents;
  const teams = f.format.kind === "better_ball" ? Math.floor(golfers / f.format.teamSize) : golfers;
  const places = paidPositions(teams, f.paidFraction);
  const grossPlaces = paidPositions(golfers, f.paidFraction);
  return {
    official: golfers >= f.minPlayers,
    teams: f.format.kind === "better_ball" ? teams : null,
    lowNet, lowGross, skins: golfers * f.feeSkinsCents, twos: golfers * f.feeTwosCents,
    places: allocate(lowNet, payoutWeights(places, f.payoutLastToFirst), SUNDAY_GAME_RULES.unitCents),
    grossPlaces: lowGross ? allocate(lowGross, payoutWeights(grossPlaces, f.payoutLastToFirst), SUNDAY_GAME_RULES.unitCents) : [],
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
  if (s.trip !== undefined) {
    const t = s.trip as Record<string, unknown>;
    if (!isObj(t) || typeof t.name !== "string" || !t.name.trim() || t.name.length > 60 || Object.keys(t).some((k) => k !== "name")) errors.push("A trip needs a name (60 characters at most).");
  }

  const out: ClubSettings = {};
  if (isObj(s.trip) && typeof s.trip.name === "string" && s.trip.name.trim()) out.trip = { name: s.trip.name.trim() };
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
        for (const k of Object.keys(d)) if (!["day", "name", "format", "closes"].includes(k)) errors.push(`Unknown game day setting: ${k}.`);
        const day = d.day as number;
        if (days.some((x) => x.day === day)) { errors.push(`${weekdayName(day)} is listed twice.`); continue; }
        const name = typeof d.name === "string" ? d.name.trim().replace(/\s+/g, " ") : "";
        if (!name) errors.push(`${weekdayName(day)} needs a name.`);
        else if (name.length > 40) errors.push(`${weekdayName(day)}'s name is too long (40 characters at most).`);
        const format = typeof d.format === "string" ? d.format : null;
        if (format && Array.isArray(s.formats) && !s.formats.some((x) => isObj(x) && x.key === format)) errors.push(`${weekdayName(day)} uses a format that isn't set up.`);
        const entry: GameDaySetting = s.formats !== undefined || d.format !== undefined ? { day, name, format } : { day, name };
        if (d.closes !== undefined) {
          const c = d.closes as Record<string, unknown>;
          if (!isObj(c) || !Number.isInteger(c.days_before) || (c.days_before as number) < 0 || (c.days_before as number) > 6
              || typeof c.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time) || Object.keys(c).some((k) => k !== "days_before" && k !== "time"))
            errors.push(`${weekdayName(day)} needs a sign-up close of 0 to 6 days before, at a time.`);
          else entry.closes = { days_before: c.days_before as number, time: c.time };
        }
        days.push(entry);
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
  if (s.formats !== undefined) { const f = checkFormats(s.formats, errors); if (f) out.formats = f; }
  return errors.length ? { ok: false, errors } : { ok: true, config: { timeZone: tz, settings: out } };
}

function label(k: string) {
  return ({ club_name: "Club name", app_name: "App name", full_name: "Full name", description: "Description" } as Record<string, string>)[k] ?? k;
}

export interface Change { what: string; from: string; to: string }

/** What changes going from `a` (live) to `b` (draft), in words. */
/** "18:00" -> "6:00 PM" */
export function clockLabel(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** When a day's sign-ups close, in words: "Saturday at 6:00 PM (the day before)". */
export function closeLabel(gameDay: number, c: GameDayClose) {
  const day = weekdayName((gameDay - c.days_before + 7) % 7);
  const rel = c.days_before === 0 ? "game day" : c.days_before === 1 ? "the day before" : `${c.days_before} days before`;
  return `${day} at ${clockLabel(c.time)} (${rel})`;
}

export function diffClubConfig(a: ClubConfig, b: ClubConfig, series: SeriesOption[], u: Units = unitsFor("money")): Change[] {
  const out: Change[] = [];
  const push = (what: string, from: string, to: string) => { if (from !== to) out.push({ what, from, to }); };
  const tz = (id: string) => TIME_ZONES.find((z) => z.id === id)?.label ?? id;
  const mainOf = (c: ClubConfig) => (c.settings.main_day !== undefined ? weekdayName(c.settings.main_day)
    : c.settings.primary_series_id ? series.find((s) => s.id === c.settings.primary_series_id)?.label ?? "Unknown day" : "First day");
  const days = (c: ClubConfig) => (c.settings.game_days ? c.settings.game_days.map((d) => WEEKDAYS.find((w) => w.day === d.day)!.short).join(", ") : "Unchanged");
  const on = (s: ClubSettings, k: ClubFeature) => (featureOn(s, k) ? "On" : "Off");
  const rank = (s: ClubSettings) => RANK_BY.find((r) => r.key === (s.season?.rank_by ?? "winnings"))!.label;
  for (const k of BRANDING_KEYS) push(label(k), a.settings.branding?.[k] ?? "—", b.settings.branding?.[k] ?? "—");
  push("Time zone", tz(a.timeZone), tz(b.timeZone));
  if (b.settings.game_days) {
    push("Game days", days(a), days(b));
    for (const d of b.settings.game_days) {
      const before = a.settings.game_days?.find((x) => x.day === d.day);
      if (before) push(`${weekdayName(d.day)} name`, before.name, d.name);
      else out.push({ what: `${weekdayName(d.day)} (new)`, from: "—", to: d.name });
      if (before?.closes && d.closes) push(`${weekdayName(d.day)} sign-ups close`, closeLabel(d.day, before.closes), closeLabel(d.day, d.closes));
    }
  }
  push("Main game day", mainOf(a), mainOf(b));
  for (const f of FEATURES) push(f.label, on(a.settings, f.key), on(b.settings, f.key));
  push("Season ranking", rank(a.settings), rank(b.settings));
  if (b.settings.formats) {
    const fmtName = (c: ClubConfig, k: string | null | undefined) => (k ? c.settings.formats?.find((f) => f.key === k)?.name ?? k : "Its own game (not in the app)");
    for (const d of b.settings.game_days ?? []) {
      const before = a.settings.game_days?.find((x) => x.day === d.day);
      if (before) push(`${weekdayName(d.day)} format`, fmtName(a, before.format), fmtName(b, d.format));
    }
    const $ = u.amount;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    for (const fb of b.settings.formats) {
      const fa = a.settings.formats?.find((x) => x.key === fb.key);
      if (!fa) { out.push({ what: `New format: ${fb.name}`, from: "—", to: formatSummary(fullRules(fb.rules)) }); continue; }
      const ra = fullRules(fa.rules), rb = fullRules(fb.rules);
      const n = fb.name;
      push(`${fa.name} name`, fa.name, fb.name);
      push(`${n}: game`, formatSummary({ ...ra, feeSkinsCents: 0, feeTwosCents: 0, feeLowGrossCents: 0 }), formatSummary({ ...rb, feeSkinsCents: 0, feeTwosCents: 0, feeLowGrossCents: 0 }));
      push(`${n}: main entry`, $(ra.feeLowNetCents), $(rb.feeLowNetCents));
      push(`${n}: low gross entry`, $(ra.feeLowGrossCents), $(rb.feeLowGrossCents));
      push(`${n}: skins entry`, $(ra.feeSkinsCents), $(rb.feeSkinsCents));
      push(`${n}: twos entry`, $(ra.feeTwosCents), $(rb.feeTwosCents));
      push(`${n}: golfers for an official game`, String(ra.minPlayers), String(rb.minPlayers));
      push(`${n}: places paid`, `${pct(ra.paidFraction)} of the field`, `${pct(rb.paidFraction)} of the field`);
      push(`${n}: last paid place gets`, `${pct(ra.payoutLastToFirst)} of first`, `${pct(rb.payoutLastToFirst)} of first`);
      push(`${n}: skins`, ra.skinsBasis === "gross" ? "Gross" : "Net", rb.skinsBasis === "gross" ? "Gross" : "Net");
      push(`${n}: skins need a birdie`, ra.skinsMaxToPar === -1 ? "Yes" : "No", rb.skinsMaxToPar === -1 ? "Yes" : "No");
      push(`${n}: twos`, ra.twosParThreesOnly ? "Par 3s only" : "Any hole", rb.twosParThreesOnly ? "Par 3s only" : "Any hole");
      push(`${n}: handicap allowance`, `${ra.allowancePct}%`, `${rb.allowancePct}%`);
      push(`${n}: golfers from the game per group`, String(ra.minGolfersPerGroup), String(rb.minGolfersPerGroup));
    }
    for (const fa of a.settings.formats ?? []) if (!b.settings.formats.some((x) => x.key === fa.key)) out.push({ what: `Removed format: ${fa.name}`, from: formatSummary(fullRules(fa.rules)), to: "—" });
  }
  return out;
}
