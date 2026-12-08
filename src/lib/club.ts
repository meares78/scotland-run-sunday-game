import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import type { RankBy } from "@/engine/season";

/**
 * The club this request is for, and its settings (clubs.settings). Club choices live here, not in code:
 * branding, which features are on, the club's main game day, season ranking. See ARCHITECTURE.md.
 */
export interface ClubSettings {
  branding?: { club_name?: string; app_name?: string; full_name?: string; description?: string };
  /** The club's main weekly game (the test game copies it; tee list comes from its course). */
  primary_series_id?: string;
  /** Feature switches. Missing = on. */
  features?: Partial<Record<ClubFeature, boolean>>;
  season?: { rank_by?: RankBy };
}
export type ClubFeature = "bets" | "team_bets" | "vegas" | "season";

export interface Club {
  id: string;
  slug: string;
  name: string;
  timeZone: string;
  settings: ClubSettings;
}

type Row = { id: string; slug: string; name: string; time_zone: string; domains: string[] | null; settings: ClubSettings | null };

/**
 * Which club: the one whose web address this is (clubs.domains), else CLUB_SLUG, else the first club.
 * Club names and settings are public, so this works before sign-in too.
 */
export const getClub = cache(async (): Promise<Club> => {
  const supabase = await createClient();
  const host = ((await headers()).get("x-forwarded-host") ?? (await headers()).get("host") ?? "").split(":")[0].toLowerCase();
  const { data, error } = await supabase.from("clubs").select("id, slug, name, time_zone, domains, settings").order("created_at");
  if (error) throw new Error(`Couldn't load the club: ${error.message}`);
  const rows = (data ?? []) as Row[];
  const row = rows.find((c) => (c.domains ?? []).some((d) => d.toLowerCase() === host))
    ?? rows.find((c) => c.slug === process.env.CLUB_SLUG)
    ?? rows[0];
  if (!row) throw new Error("No club is set up yet");
  return { id: row.id, slug: row.slug, name: row.name, timeZone: row.time_zone, settings: row.settings ?? {} };
});

export function hasFeature(club: Club, feature: ClubFeature): boolean {
  return club.settings.features?.[feature] !== false;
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

export function seasonRankBy(club: Club): RankBy {
  return club.settings.season?.rank_by === "net" ? "net" : "winnings";
}

/** Branding for places that must never fail (metadata, manifest). */
export async function safeBranding() {
  try { return branding(await getClub()); }
  catch { return { clubName: "", appName: "Golf", fullName: "Golf", description: "Sign-ups, groups, live scoring and payouts." }; }
}
