import "server-only";
import { OFF_BY_DEFAULT } from "@/lib/clubConfig";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { addressName, hostOf, isApex, ROOT_DOMAIN, subdomainOf } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";
import type { RankBy } from "@/engine/season";
import type { MoneyMode } from "@/lib/units";
import type { RuleSet } from "@/engine/competition";

/**
 * The club this request is for, and its settings (clubs.settings). Club choices live here, not in code:
 * branding, which features are on, the club's main game day, season ranking. See ARCHITECTURE.md.
 */
export interface ClubSettings {
  /** A golf trip: rounds on set dates (Admin → Schedule) and a trip home page instead of weekly game days. */
  trip?: { name: string };
  branding?: { club_name?: string; app_name?: string; full_name?: string; description?: string };
  /** The club's game days: day 0 = Sunday … 6 = Saturday. Publishing creates/switches off game_series to match. */
  game_days?: GameDaySetting[];
  /** The main game day (one of game_days). Home opens on it; the test game copies it. */
  main_day?: number;
  /** Set by publishing from main_day (older versions only have this). */
  primary_series_id?: string;
  /** Feature switches. Missing = on. */
  features?: Partial<Record<ClubFeature, boolean>>;
  season?: { rank_by?: RankBy };
  /** The games the club plays, each with its own rules. Publishing a change makes a new rule-set version. */
  formats?: FormatSetting[];
}
export interface FormatSetting { key: string; name: string; rules: ClubRules }
export type ClubRules = Partial<Pick<RuleSet, "feeLowNetCents" | "feeLowGrossCents" | "feeSkinsCents" | "feeTwosCents" | "minPlayers" | "paidFraction"
  | "payoutLastToFirst" | "skinsBasis" | "skinsMaxToPar" | "twosParThreesOnly" | "allowancePct" | "minGolfersPerGroup" | "format">>;
export type ClubFeature = "bets" | "team_bets" | "vegas" | "season" | "leo" | "leo18" | "side_rounds" | "live_scoring";
/** format: one of the club's format keys, or null = the day's own game (not scored in the app). */
/** closes: when sign-ups close, as days before the game (0 = game day) and a time of day ("18:00") in the club's time zone. */
export interface GameDayClose { days_before: number; time: string }
export interface GameDaySetting { day: number; name: string; format?: string | null; closes?: GameDayClose }

export interface Club {
  id: string;
  slug: string;
  name: string;
  timeZone: string;
  settings: ClubSettings;
  /** Dollars (paid between golfers, outside the app) or play credits. Set by the platform owner. */
  moneyMode: MoneyMode;
  /** The public demo club (Pine Hollow): made-up, shared by every visitor, put back every few hours. */
  isDemo: boolean;
  /** True when an admin is previewing their unpublished draft (only they see it). */
  preview?: { version: number };
}

export const PREVIEW_COOKIE = "club_preview";
/** Which club a golfer in more than one club is looking at (until each club has its own web address). */
export const CLUB_COOKIE = "club";

type Row = { id: string; slug: string; name: string; time_zone: string; domains: string[] | null; settings: ClubSettings | null; money_mode: MoneyMode | null; is_demo?: boolean | null };

/**
 * Which club: the one whose web address this is (clubs.domains), unless the signed-in golfer switched to
 * another of their clubs at this address. Otherwise, for a signed-in golfer, one of
 * their clubs (the one they switched to, else CLUB_SLUG's, else their first). Otherwise CLUB_SLUG, else the
 * first club. Club names and settings are public, so this works before sign-in too.
 */
export const getClub = cache(async (): Promise<Club> => {
  const supabase = await createClient();
  const host = hostOf((await headers()).get("x-forwarded-host") ?? (await headers()).get("host"));
  const { data, error } = await supabase.from("clubs").select("id, slug, name, time_zone, domains, settings, money_mode, is_demo").order("created_at");
  if (error) throw new Error(`Couldn't load the club: ${error.message}`);
  const rows = (data ?? []) as Row[];
  let row = rows.find((c) => (c.domains ?? []).some((d) => d.toLowerCase() === host));
  // <name>.membersgame.com is that club; an address no club has goes to the product site
  const sub = subdomainOf(host);
  if (!row && sub) {
    row = rows.find((c) => addressName(c.slug) === sub);
    if (!row) redirect(`https://${ROOT_DOMAIN}`);
  }
  // A golfer in more than one club can switch clubs without leaving this address (and the app on their home
  // screen): the club they switched to here, if they're in it. The cookie is this address's alone.
  if (row) {
    const want = (await cookies()).get(CLUB_COOKIE)?.value;
    if (want && want !== row.id && rows.some((c) => c.id === want) && ((await myClubIds()) ?? []).includes(want)) {
      row = rows.find((c) => c.id === want)!;
    }
  }
  if (!row) {
    const mine = new Set((await myClubIds()) ?? []);
    if (mine.size) {
      const want = (await cookies()).get(CLUB_COOKIE)?.value;
      row = rows.find((c) => c.id === want && mine.has(c.id))
        ?? rows.find((c) => c.slug === process.env.CLUB_SLUG && mine.has(c.id))
        ?? rows.find((c) => mine.has(c.id));
    }
  }
  row ??= rows.find((c) => c.slug === process.env.CLUB_SLUG) ?? rows[0];
  if (!row) throw new Error("No club is set up yet");
  const club: Club = { id: row.id, slug: row.slug, name: row.name, timeZone: row.time_zone, settings: row.settings ?? {}, moneyMode: row.money_mode ?? "money", isDemo: Boolean(row.is_demo) };
  // Admin preview: show the draft instead. Drafts are readable by club admins only, so for anyone else this finds nothing.
  if ((await cookies()).get(PREVIEW_COOKIE)?.value === club.id) {
    const { data: d } = await supabase.from("club_config_versions").select("version, time_zone, settings")
      .eq("club_id", club.id).eq("status", "draft").maybeSingle();
    if (d) {
      const settings = d.settings as ClubSettings;
      return { ...club, name: settings.branding?.club_name || club.name, timeZone: d.time_zone, settings, preview: { version: d.version } };
    }
  }
  return club;
});

/** The signed-in golfer's clubs (ids), or null when signed out. */
const myClubIds = cache(async (): Promise<string[] | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const uid = data?.claims?.sub as string | undefined;
  if (!uid) return null;
  const { data: rows } = await supabase.from("club_members").select("club_id").eq("user_id", uid);
  return (rows ?? []).map((r) => r.club_id as string);
});

/** The signed-in golfer's clubs with names, for the club switcher. */
export const getMyClubs = cache(async (): Promise<{ id: string; name: string }[]> => {
  const ids = await myClubIds();
  if (!ids?.length) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("clubs").select("id, name").in("id", ids).order("name");
  return (data ?? []) as { id: string; name: string }[];
});

export function hasFeature(club: Club, feature: ClubFeature): boolean {
  const v = club.settings.features?.[feature];
  return OFF_BY_DEFAULT.includes(feature) ? v === true : v !== false;
}

export function branding(club: Club) {
  const b = club.settings.branding ?? {};
  const appName = b.app_name || club.name;
  return {
    clubName: b.club_name || club.name,
    appName,
    fullName: b.full_name || (appName === club.name ? club.name : `${club.name} ${appName}`),
    description: b.description || `${club.name}: sign-ups, groups, live scoring and payouts.`,
  };
}

/** The club's main day among its active days: by main_day (also right while previewing a draft), else primary_series_id. */
export function mainSeries<T extends { id: string; day_of_week: number }>(club: Club, series: T[]): T | undefined {
  const s = club.settings;
  return (s.main_day !== undefined ? series.find((x) => x.day_of_week === s.main_day) : undefined)
    ?? series.find((x) => x.id === s.primary_series_id);
}

export function seasonRankBy(club: Club): RankBy {
  return club.settings.season?.rank_by === "net" ? "net" : "winnings";
}

/** Branding for places that must never fail (metadata, manifest). */
export const PLATFORM_BRANDING = {
  clubName: "", appName: "Members Game", fullName: "Members Game",
  description: "Your club's game, members only: sign-ups, groups, live scoring and payouts.",
};
/** membersgame.com itself (the product site), not a club's address. */
export async function isPlatformHost(): Promise<boolean> {
  return isApex(hostOf((await headers()).get("x-forwarded-host") ?? (await headers()).get("host")));
}

/** Names for the page title, home-screen icon and sign-in pages: Members Game on the app's own address, else the club's. */
export async function safeBranding() {
  if (await isPlatformHost()) return PLATFORM_BRANDING;
  try { return branding(await getClub()); }
  catch (e) {
    unstable_rethrow(e);   // let "no club at this address → membersgame.com" through
    return { clubName: "", appName: "Golf", fullName: "Golf", description: "Sign-ups, groups, live scoring and payouts." };
  }
}

/** How this club shows amounts ("$20" or "20 credits"), for server components. */
export async function getUnits() {
  const { unitsFor } = await import("@/lib/units");
  return unitsFor((await getClub()).moneyMode);
}
