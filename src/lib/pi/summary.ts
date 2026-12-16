/**
 * The plain-numbers version of the weekly summary: used when the written (AI) summary isn't in yet or AI is off.
 * Same report data, no interpretation beyond simple, stated thresholds.
 */
export interface Scorecard { current: Record<string, number | null>; previous: Record<string, number | null>; avg_4w?: Record<string, number | null> | null }
export interface ReportData {
  period: { from: string; to: string; label: string; holidays: string[] };
  quality: { verdict: "ok" | "limited" | "unreliable"; reasons: string[] };
  scorecard: Scorecard & { registrations: number; registrations_prev: number; weekly_trend: { week: string; k: Record<string, number | null> }[] };
  games: { scheduled: number; completed: number; cancelled: number; with_signups: number; median_hours_to_final: number | null; hours_to_final_unavailable?: number };
  health: { week: Record<string, number | null>; previous: Record<string, number | null> };
  off_season: boolean;
  min_sample: number;
}
export interface Line { text: string; tone: "good" | "bad" | "info" }

export const SCORECARD: { key: string; label: string; unit?: string; lowerIsBetter?: boolean; sample: string }[] = [
  { key: "golfers_completing", label: "Golfers completing a game", sample: "golfers" },
  { key: "active_organizers", label: "Active organizers", sample: "organizers" },
  { key: "active_users", label: "Active users (week)", sample: "people" },
  { key: "games_completed", label: "Games completed", sample: "games" },
  { key: "avg_participants", label: "Players per game", sample: "games" },
  { key: "completion_rate", label: "Game completion rate", unit: "%", sample: "games" },
  { key: "retention_4w", label: "Four-week retention", unit: "%", sample: "people" },
];

/**
 * "Hours to final": from the start of play (first hole score saved, else the earliest published tee time in the club's
 * time zone) to results made official. Reports built before PI-2026-002 measured from midnight after the game date and
 * can hold negative numbers: those, and a missing start, read "not available" rather than a negative time.
 */
export function finalTimingText(g: ReportData["games"]): string {
  if (!g.completed) return "";
  const h = g.median_hours_to_final;
  if (h == null || !Number.isFinite(h) || h < 0) return "time to final results: not available";
  const shown = h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10}h`;
  const missing = g.hours_to_final_unavailable ? ` (${g.hours_to_final_unavailable} game(s) with no start time left out)` : "";
  return `results final ${shown} after play began (median)${missing}`;
}

export function changeOf(cur: number | null | undefined, prev: number | null | undefined, pct: boolean) {
  if (cur == null || prev == null) return { abs: null, rel: null };
  const abs = Math.round((cur - prev) * 10) / 10;
  return { abs, rel: pct ? null : prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null };
}

export function plainSummary(d: ReportData): { goodWeek: string; lines: Line[] } {
  const c = d.scorecard.current, p = d.scorecard.previous, a4 = d.scorecard.avg_4w ?? {};
  const lines: Line[] = [];
  if (d.quality.verdict === "unreliable") {
    return { goodWeek: "Can't say: the tracking had problems this week.", lines: d.quality.reasons.map((r) => ({ text: `Data problem: ${r}.`, tone: "bad" as const })) };
  }
  if (d.off_season) lines.push({ text: "No games were scheduled this week, so lower activity is expected.", tone: "info" });
  if (d.period.holidays.length) lines.push({ text: `Holiday week (${d.period.holidays.join(", ")}): compare with care.`, tone: "info" });
  const g = c.golfers_completing ?? 0, gp = p.golfers_completing ?? 0, g4 = a4.golfers_completing ?? null;
  const small = (c.active_users ?? 0) < d.min_sample;
  for (const m of SCORECARD) {
    const cur = c[m.key], prev = p[m.key];
    if (cur == null || prev == null || small) continue;
    const ch = changeOf(cur, prev, m.unit === "%");
    const big = m.unit === "%" ? Math.abs(ch.abs ?? 0) >= 10 : prev >= d.min_sample / 2 && Math.abs(ch.rel ?? 0) >= 20;
    if (big) lines.push({ text: `${m.label} ${(ch.abs ?? 0) > 0 ? "rose" : "fell"} from ${prev}${m.unit ?? ""} to ${cur}${m.unit ?? ""}.`, tone: ((ch.abs ?? 0) > 0) !== Boolean(m.lowerIsBetter) ? "good" : "bad" });
  }
  const h = d.health.week;
  if ((h.score_saves ?? 0) >= 50 && (h.score_failures ?? 0) / (h.score_saves ?? 1) >= 0.02) lines.push({ text: `${h.score_failures} of ${h.score_saves} hole saves were refused.`, tone: "bad" });
  if ((h.sessions ?? 0) >= 30 && (h.sessions_with_error ?? 0) / (h.sessions ?? 1) >= 0.05) lines.push({ text: `${h.sessions_with_error} of ${h.sessions} sessions hit an app error.`, tone: "bad" });
  if (d.games.cancelled > 0) lines.push({ text: `${d.games.cancelled} game(s) cancelled.`, tone: "info" });
  if (small) lines.push({ text: `Only ${c.active_users ?? 0} active people this week, too few for week-on-week conclusions; the 4-week view is used for recommendations.`, tone: "info" });
  let goodWeek: string;
  if (d.off_season) goodWeek = "A quiet week: no games scheduled.";
  else if (small) goodWeek = `Too little activity to judge this week on its own (${g} golfers completed a game).`;
  else if (g >= gp && (g4 == null || g >= g4)) goodWeek = `Yes: ${g} golfers completed a game, ${g === gp ? "level with" : "up from"} ${gp} the week before${g4 != null ? ` (4-week average ${g4})` : ""}.`;
  else goodWeek = `Softer: ${g} golfers completed a game, down from ${gp}${g4 != null ? ` (4-week average ${g4})` : ""}.`;
  if (d.quality.verdict === "limited") lines.unshift({ text: `Limited data: ${d.quality.reasons.join("; ")}.`, tone: "info" });
  return { goodWeek, lines };
}
