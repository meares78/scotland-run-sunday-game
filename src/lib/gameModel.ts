/**
 * Game-day model: the shapes loaded from the database, and the pure glue that turns them
 * into competition-engine input. No server-only imports, so it is unit-testable.
 */
import type { HoleOption } from "@/lib/courseEdit";
import { computeCompetition, SUNDAY_GAME_RULES, type CompetitionResult, type Hole, type Participant, type RuleSet } from "@/engine/competition";
import { calculateHandicaps, strokeAllocation } from "@/engine/handicap";
import { splitPickUps } from "@/engine/pickup";
import type { GameState } from "@/lib/data";
import { fullName } from "@/lib/format";

export interface Golfer {
  id: string;
  /** A guest: plays the main game only (no app, no bets). */
  is_guest?: boolean;
  first_name: string;
  last_name: string;
  email: string;
  venmo_handle: string | null;
  handicap_index: number | null;
  preferred_tee_name: string | null;
}

export interface Tee {
  id: string;
  name: string;
  gender: "M" | "F";
  courseRating: number;
  slope: number;
  par: number;
  /** Same label the profile form uses: "White", "Red (W)". */
  label: string;
  /** This tee's own hole handicaps (index 0 = hole 1), when the scorecard prints one per tee. Else the course's row. */
  strokeIndexes?: number[] | null;
}

/** The hole handicaps a golfer on these tees plays to: the tee's own row, else the holes' (course) row. */
export function strokeIndexesFor(tee: Tee | null | undefined, holes: Hole[]): number[] {
  return tee?.strokeIndexes?.length === holes.length ? tee.strokeIndexes : holes.map((x) => x.strokeIndex);
}

export interface Snapshot {
  tee_set_id: string;
  handicap_index: number;
  course_handicap: number;
  playing_handicap: number;
  strokes: number[];
}

export interface FieldEntry {
  golfer: Golfer;
  status: "active" | "withdrawn" | "dnf" | "dq";
  /** Said at sign-up they already have a group (organizer links them up). */
  ownGroup: boolean;
  groupNote: string | null;
}

/** Fewest golfers from the game allowed in a group (someone has to check each card). */
/** Default when the rule set doesn't say (RuleSet.minGolfersPerGroup). */
export const MIN_GAME_GOLFERS_PER_GROUP = 2;

export interface GroupInfo {
  id: string;
  name: string;
  position: number;
  tee_time: string | null;
  start_hole: number;
  published: boolean;
  members: string[];
  scorekeeperId: string | null;
  /** 2-man better ball: which pair each member is in (1, 2…); missing = not paired yet. */
  teams: Record<string, number | null>;
}

/** gross 0 = picked up (X). */
export interface HoleScore { gross: number; version: number }

export interface Card {
  id: string;
  group_id: string;
  status: "in_progress" | "submitted";
  scores: (HoleScore | null)[]; // index 0 = hole 1
  signedAt: string | null;
  signedBy: string | null;
  disputeNote: string | null;
}

export interface GameDay {
  game: { id: string; game_date: string; state: GameState; is_demo: boolean; registration_closes_at: string; finalized_at: string | null;
    format: "sunday_game" | "day_format"; seriesShort: string;
    /** Scheduled rounds: the round's name (usually the course) and tee time "07:40". */
    label?: string | null; teeTime?: string | null;
    /** The club format it's played as, and whether the organizer picked it for this week. */
    formatKey: string | null; formatName: string | null; formatChosen: boolean; dayOfWeek: number;
    holeOptions: HoleOption[]; holeChoices: Record<string, string> };
  userId: string;
  isAdmin: boolean;
  canManage: boolean;
  organizer: Golfer | null;
  rules: RuleSet;
  holes: Hole[];
  tees: Tee[];
  registered: (Golfer & { ownGroup: boolean; groupNote: string | null })[];
  field: FieldEntry[];
  snapshots: Record<string, Snapshot>;
  groups: GroupInfo[];
  cards: Record<string, Card>;
  official: CompetitionResult | null;
  /** Organizer's bookkeeping marks: entry fee paid, winnings paid out (record only; no money moves in the app). */
  payments: Record<string, { entryPaid: boolean; paidOut: boolean }>;
  /** Organizer, final game, or the viewer has signed their own card: may see every score. */
  canSeeAll: boolean;
  /** Playing this day outside the game (never in the field, groups or results). Their own card; bets only. */
  outside: OutsideGolfer[];
}

/** A member playing a game day without entering the game. scores: gross per hole, 0 = picked up (X). */
export interface OutsideGolfer extends Golfer {
  roundId: string;
  teeId: string;
  playingHandicap: number;
  strokes: number[];
  scores: (number | null)[];
}

/** Everyone a golfer can bet on a game day: the game's members, then those playing outside it. */
export function bettableGolfers(day: GameDay): (Golfer & { outside: boolean })[] {
  const inGame = day.registered.filter((r) => !r.is_guest).map((r) => ({ ...r, outside: false }));
  const out = day.outside.filter((o) => !inGame.some((r) => r.id === o.id)).map((o) => ({ ...o, outside: true }));
  return [...inGame, ...out];
}
export const isPlayingDay = (day: GameDay, userId: string) => day.registered.some((r) => r.id === userId) || day.outside.some((o) => o.id === userId);

export const teeLabel = (t: { name: string; gender: "M" | "F" }) => (t.gender === "F" ? `${t.name} (W)` : t.name);

export const nameOf = (g: Golfer) => fullName(g);

/** Field for the competition: everyone not withdrawn. */
export const competingField = (day: GameDay) => day.field.filter((f) => f.status !== "withdrawn");

/** Handicap snapshot for one golfer on one tee (strokes use the men's stroke index; women's is unknown). */
export function buildSnapshot(index: number, tee: Tee, holes: Hole[], allowancePct = 100): Snapshot {
  const h = calculateHandicaps(index, tee, allowancePct);
  return {
    tee_set_id: tee.id,
    handicap_index: index,
    course_handicap: h.courseHandicap,
    playing_handicap: h.playingHandicap,
    strokes: strokeAllocation(h.playingHandicap, strokeIndexesFor(tee, holes)),
  };
}

/** The tee a golfer would normally play: their profile preference, else the field default. */
export function defaultTeeFor(golfer: Golfer, tees: Tee[], fallbackId: string): string {
  return tees.find((t) => t.label === golfer.preferred_tee_name)?.id ?? fallbackId;
}

/** Engine input from the game day. Golfers without a handicap snapshot are left out. */
export function competitionInput(day: GameDay): Participant[] {
  return competingField(day)
    .filter((f) => day.snapshots[f.golfer.id])
    .map((f) => ({
      id: f.golfer.id,
      name: nameOf(f.golfer),
      status: f.status as Participant["status"],
      playingHandicap: day.snapshots[f.golfer.id].playing_handicap,
      ...splitPickUps(day.holes.map((h) => day.cards[f.golfer.id]?.scores[h.number - 1]?.gross ?? null)),
      team: teamKeyFor(day, f.golfer.id),
      strokeIndexes: strokeIndexesFor(day.tees.find((t) => t.id === day.snapshots[f.golfer.id].tee_set_id), day.holes),
    }));
}

/** Better ball: the golfer's team. 4-man = their group; 2-man = their pair in the group. Null = no team yet. */
export function teamKeyFor(day: GameDay, golferId: string): string | null {
  const f = day.rules.format;
  if (f?.kind !== "better_ball") return null;
  const g = day.groups.find((x) => x.members.includes(golferId));
  if (!g) return null;
  if (f.teamSize === 4) return g.id;
  const t = g.teams[golferId];
  return t ? `${g.id}:${t}` : null;
}

/** Plain-words description of a format's game and pots, e.g. "Net Stableford · skins". */
export function formatSummary(r: Partial<RuleSet>): string {
  const f = r.format ?? { kind: "stroke" as const };
  const main = f.kind === "stableford" ? `${f.basis === "net" ? "Net" : "Gross"} Stableford`
    : f.kind === "better_ball" ? `${f.teamSize}-man better ball (${f.basis}${f.teamSize === 4 ? `, ${f.ballsCount} ball${f.ballsCount === 1 ? "" : "s"} count` : ""})`
    : "Low net";
  return [main, (r.feeLowGrossCents ?? 0) > 0 ? "low gross" : "", (r.feeSkinsCents ?? 0) > 0 ? "skins" : "", (r.feeTwosCents ?? 0) > 0 ? "twos" : ""]
    .filter(Boolean).join(" · ");
}

export function liveCompetition(day: GameDay): CompetitionResult | null {
  const input = competitionInput(day);
  if (input.length === 0) return null;
  return computeCompetition(day.holes, input, day.rules);
}

/** Split n golfers into foursomes, using threesomes where needed (9 -> 3,3,3; 10 -> 4,3,3). */
export function groupSizes(n: number): number[] {
  if (n <= 0) return [];
  if (n <= 4) return [n];
  const groups = Math.ceil(n / 4);
  const base = Math.floor(n / groups);
  const extra = n % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Holes in playing order for a group that starts on `startHole` (shotgun-friendly). */
export function playingOrder(startHole: number, holes = 18): number[] {
  return Array.from({ length: holes }, (_, i) => ((startHole - 1 + i) % holes) + 1);
}

export function holesCompleted(card: Card | undefined): number {
  return card ? card.scores.filter(Boolean).length : 0;
}

/** Rules from the stored rule-set config, falling back to the confirmed Sunday Game rules. */
export function rulesFromConfig(config: Partial<RuleSet> | null | undefined): RuleSet {
  return { ...SUNDAY_GAME_RULES, ...(config ?? {}) };
}

/** Stable fingerprint of the engine input, stored with the official result. */
export function inputFingerprint(day: GameDay): string {
  const s = JSON.stringify({ holes: day.holes, rules: day.rules, field: competitionInput(day) });
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `djb2:${h.toString(16)}:${s.length}`;
}

export const ENGINE_VERSION = "pickup-1";   // Dec 16 2026: X (picked up) holes. Dec 8: Stableford, better ball, low gross, optional pots

/** What phase the game is in, from the stored state plus the scores. */
/** Submitted and signed by the golfer (or the organizer for them). */
export const isSigned = (c: Card | undefined) => Boolean(c && c.status === "submitted" && c.signedAt);

export function phase(day: GameDay): "signups" | "setup" | "playing" | "signing" | "review" | "final" | "cancelled" {
  const s = day.game.state;
  if (s === "cancelled") return "cancelled";
  if (s === "finalized") return "final";
  if (s === "registration_open") return "signups";
  if (s === "registration_closed") return "setup";
  const active = day.field.filter((f) => f.status === "active");
  if (active.length === 0) return "playing";
  if (active.every((f) => isSigned(day.cards[f.golfer.id]))) return "review";
  if (active.every((f) => day.cards[f.golfer.id]?.status === "submitted")) return "signing";
  return "playing";
}

/** Tee each golfer is playing, by golfer id ("White", "Red (W)"). */
/** Venmo handles for everyone in the game (registered or in the field), for paying out. */
export function venmoByGolfer(day: GameDay): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of [...day.registered, ...day.field.map((f) => f.golfer)]) if (g.venmo_handle) out[g.id] = g.venmo_handle;
  return out;
}

export function teesByGolfer(day: GameDay): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [u, s] of Object.entries(day.snapshots)) {
    const t = day.tees.find((x) => x.id === s.tee_set_id);
    if (t) out[u] = t.label;
  }
  return out;
}

/** Playing handicap for the bet: the locked-in one if handicaps are set, otherwise an estimate from the profile. */
export function playingHandicapFor(day: GameDay, golferId: string): { ph: number | null; estimate: boolean } {
  const snap = day.snapshots[golferId];
  if (snap) return { ph: snap.playing_handicap, estimate: false };
  const out = day.outside.find((o) => o.id === golferId);
  if (out) return { ph: out.playingHandicap, estimate: false };
  const g = day.registered.find((r) => r.id === golferId) ?? day.field.find((f) => f.golfer.id === golferId)?.golfer;
  if (!g || g.handicap_index == null) return { ph: null, estimate: true };
  const fallback = day.tees.find((t) => t.label === "White")?.id ?? day.tees[0]?.id;
  const tee = day.tees.find((t) => t.id === defaultTeeFor(g, day.tees, fallback));
  return tee ? { ph: buildSnapshot(g.handicap_index, tee, day.holes, day.rules.allowancePct ?? 100).playing_handicap, estimate: true } : { ph: null, estimate: true };
}

