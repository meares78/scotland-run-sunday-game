import type { Club } from "@/lib/club";
import { formatSummary } from "@/lib/gameModel";
import { fullRules } from "@/lib/clubConfig";

export interface FormatOption { key: string; name: string; summary: string }

/** The club's formats, for pickers. */
export function formatOptions(club: Club): FormatOption[] {
  return (club.settings.formats ?? []).map((f) => ({ key: f.key, name: f.name, summary: formatSummary(fullRules(f.rules)) }));
}

/** A day's usual format key (null = the day's own game, not scored in the app). */
export function usualFormat(club: Club, dayOfWeek: number): string | null {
  return club.settings.game_days?.find((d) => d.day === dayOfWeek)?.format ?? null;
}
