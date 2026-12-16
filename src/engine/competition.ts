/**
 * Competition engine: low net, skins, twos, payouts and reconciliation.
 * Pure and deterministic: same input -> same output. Runs on the server for official
 * results; phones may run it only to show *projected* numbers.
 *
 * Confirmed rules (Nov 27, 2026) — see project document, section 8:
 *  - $40 entry: $20 low net, $10 skins, $10 twos. Minimum 8 in the field.
 *  - Low net pays ceil(25% of field), Curve A; ties pool and split the positions they occupy.
 *  - Skins: gross, no minimum; tie for low = no skin. Twos: any gross 2.
 *  - No skins -> skins pool to twos; no twos -> twos pool to skins; neither -> both to low net.
 *  - Field = everyone not withdrawn before tee-off. DNF/DQ: fee stays in pools, no low net,
 *    their completed holes still count for skins and twos.
 *  - Whole-dollar payouts, largest-remainder rounding.
 *
 * Picking up (Dec 16, 2026): a golfer can take an X on a hole instead of finishing it (gross null, x true).
 * Any X = out of low net and low gross (shown as DNF); their other holes still count for skins and twos, and
 * the X hole is simply not theirs. Stableford: an X scores 0 points and the golfer stays in. Better ball: the
 * partners' balls count on that hole; a team that can't count enough balls on a hole can't finish.
 *
 * Formats (Dec 8, 2026): the main pot can be low net (default), Stableford (net or gross) or 2-/4-man
 * better ball (net or gross, N balls count per hole). A low gross pot can sit beside low net; a golfer paid
 * in both keeps the bigger payout and the other place goes to the next golfer. Skins and twos are optional
 * (fee 0 = not played); unclaimed pools roll into an enabled pot that has winners, else the main pot.
 * Teams are paid places by share of teams, each team's money split evenly between its golfers.
 */
import { allocate, splitEvenly } from "./money";
import { strokeAllocation } from "./handicap";
import { paidPositions, payoutWeights } from "./payouts";

export interface Hole {
  number: number; // 1..18
  par: number;
  strokeIndex: number; // 1 = hardest
}

export type ParticipantStatus = "active" | "dnf" | "dq";

export interface Participant {
  id: string;
  name: string;
  status: ParticipantStatus;
  /** Signed: plus handicap negative. Frozen snapshot for this game. */
  playingHandicap: number;
  /** Gross score per hole, index 0 = hole 1. null = not yet entered / not played, or picked up (see x). */
  gross: (number | null)[];
  /** Picked up (X) per hole, index 0 = hole 1. Missing = none. */
  x?: boolean[];
  /** Team key for better-ball formats (golfers with the same key are a team). */
  team?: string | null;
  /** Hole handicaps for this golfer's tees, index 0 = hole 1, when their tees have their own row. Else the holes' row. */
  strokeIndexes?: number[] | null;
}

/** How the main pot is decided. */
export type FormatSpec =
  | { kind: "stroke" }
  | { kind: "stableford"; basis: "net" | "gross" }
  | { kind: "better_ball"; teamSize: 2 | 4; ballsCount: number; basis: "net" | "gross" };

/** Stableford points for a score relative to par: 5 double eagle (or better) … 0 double bogey or worse. */
export function stablefordPoints(toPar: number): number {
  return toPar <= -3 ? 5 : toPar === -2 ? 4 : toPar === -1 ? 3 : toPar === 0 ? 2 : toPar === 1 ? 1 : 0;
}

export interface RuleSet {
  /** The main pot's fee (low net, Stableford or team, depending on the format). */
  feeLowNetCents: number;
  feeSkinsCents: number;
  feeTwosCents: number;
  minPlayers: number;
  paidFraction: number;
  payoutLastToFirst: number;
  skinsBasis: "gross" | "net";
  /** null = no minimum. -1 = birdie or better required (score relative to par must be <= this). */
  skinsMaxToPar: number | null;
  twosParThreesOnly: boolean;
  unitCents: number;
  /** Low-net payout percentages by number of paid spots, e.g. {"3": [50, 30, 20]}. Spots not listed use the curve. */
  payoutTables?: Record<string, number[]>;
  /** Fewest golfers from the game in a group (others in the group may be playing their own game). */
  minGolfersPerGroup?: number;
  /** Handicap allowance, percent of course handicap (100 = full). Applied when handicaps are locked in. */
  allowancePct?: number;
  /** Main-pot format. Missing = low net (stroke play). */
  format?: FormatSpec;
  /** Low gross pot beside low net (stroke format only). 0 / missing = none. */
  feeLowGrossCents?: number;
}

export const SUNDAY_GAME_RULES: RuleSet = {
  feeLowNetCents: 2000,
  feeSkinsCents: 1000,
  feeTwosCents: 1000,
  minPlayers: 8,
  paidFraction: 0.25,
  payoutLastToFirst: 0.25,
  skinsBasis: "gross",
  skinsMaxToPar: null,
  twosParThreesOnly: false,
  unitCents: 100,
};

export interface PlayerLine {
  id: string;
  name: string;
  status: ParticipantStatus;
  playingHandicap: number;
  strokes: number[];
  net: (number | null)[];
  holesPlayed: number;
  complete: boolean;
  /** Holes picked up (X). Any X = DNF for low net and low gross. Missing on results stored before Dec 16, 2026. */
  pickedUp?: number[];
  grossTotal: number; // over holes played
  netTotal: number;
  grossToPar: number; // over holes played
  netToPar: number;
  position: number | null; // main-pot position (low net / Stableford / their team's), active players only
  tied: boolean;
  /** Main-pot winnings (low net, Stableford or their share of the team's). Name kept for stored results. */
  lowNetCents: number;
  // Added with formats (Dec 8, 2026): optional so results stored before then still read.
  /** Stableford points over holes played (Stableford format only). */
  points?: number | null;
  team?: string | null;
  lowGrossPosition?: number | null;
  lowGrossTied?: boolean;
  lowGrossCents?: number;
  skinHoles: number[];
  skinsCents: number;
  twoHoles: number[];
  twosCents: number;
  totalWinningsCents: number;
  entryFeeCents: number;
  netResultCents: number;
}

export interface SkinHole {
  hole: number;
  status: "won" | "tied" | "no_qualifier" | "no_scores";
  confirmed: boolean;
  winnerId: string | null;
  winningGross: number | null;
  winningNet: number | null;
  lowScore: number | null;
  scoresIn: number;
  scoresExpected: number;
  valueCents: number;
  /** Everyone with the low score on the hole (the winner, or the golfers who tied and cut the skin). Missing on results stored before Dec 14, 2026. */
  lowIds?: string[];
}

export interface TwoRecord {
  playerId: string;
  hole: number;
  valueCents: number;
}

export interface TeamLine {
  id: string;
  name: string;
  memberIds: string[];
  /** Team score per hole (sum of the counting balls); null = not enough scores yet. */
  holeScores: (number | null)[];
  holesPlayed: number;
  complete: boolean;
  total: number;
  toPar: number;
  position: number | null;
  tied: boolean;
  cents: number;
}

export interface Reconciliation {
  fieldSize: number;
  entryFeesCents: number;
  /** Main pot (low net / Stableford / team). */
  lowNetPoolCents: number;
  lowGrossPoolCents?: number;
  skinsPoolCents: number;
  twosPoolCents: number;
  rollovers: string[];
  paidOutCents: number;
  pendingCents: number;
  pendingReasons: string[];
  balanced: boolean;
}

export interface CompetitionResult {
  status: "below_minimum" | "live" | "final";
  official: boolean;
  paidPositions: number;
  positionPayoutsCents: number[];
  players: PlayerLine[];
  skins: SkinHole[];
  twos: TwoRecord[];
  reconciliation: Reconciliation;
  // Added with formats; missing on results stored before Dec 8, 2026 (= low net, skins and twos).
  format?: FormatSpec;
  teams?: TeamLine[];
  lowGross?: { paidPositions: number; positionPayoutsCents: number[] } | null;
  /** Which pots this game has. */
  pots?: { skins: boolean; twos: boolean; lowGross: boolean };
}

const byNameThenId = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function computeCompetition(
  holes: Hole[],
  participants: Participant[],
  rules: RuleSet = SUNDAY_GAME_RULES,
): CompetitionResult {
  validate(holes, participants);
  const H = holes.length;
  const N = participants.length;
  const strokeIndexes = holes.map((h) => h.strokeIndex);

  // ---- per-player scoring ----
  const lines: PlayerLine[] = participants.map((p) => {
    const strokes = strokeAllocation(p.playingHandicap, p.strokeIndexes?.length === H ? p.strokeIndexes : strokeIndexes);
    const net = p.gross.map((g, i) => (g == null ? null : g - strokes[i]));
    let holesPlayed = 0, grossTotal = 0, netTotal = 0, parPlayed = 0;
    p.gross.forEach((g, i) => {
      if (g == null) return;
      holesPlayed++;
      grossTotal += g;
      netTotal += net[i]!;
      parPlayed += holes[i].par;
    });
    const pickedUp = holes.filter((_, i) => p.x?.[i] && p.gross[i] == null).map((h) => h.number);
    return {
      id: p.id, name: p.name, status: p.status, playingHandicap: p.playingHandicap,
      strokes, net, holesPlayed, complete: holesPlayed + pickedUp.length === H, pickedUp,
      grossTotal, netTotal, grossToPar: grossTotal - parPlayed, netToPar: netTotal - parPlayed,
      position: null, tied: false, lowNetCents: 0, skinHoles: [], skinsCents: 0,
      twoHoles: [], twosCents: 0, totalWinningsCents: 0,
      entryFeeCents: 0, netResultCents: 0,
      points: null, team: p.team ?? null, lowGrossPosition: null, lowGrossTied: false, lowGrossCents: 0,
    };
  });
  const format: FormatSpec = rules.format ?? { kind: "stroke" };
  const feeLowGross = format.kind === "stroke" ? rules.feeLowGrossCents ?? 0 : 0;
  const skinsOn = rules.feeSkinsCents > 0, twosOn = rules.feeTwosCents > 0, lowGrossOn = feeLowGross > 0;
  const mainLabel = format.kind === "stroke" ? "low net" : format.kind === "stableford" ? "Stableford" : "team";
  if (format.kind === "stableford") {
    lines.forEach((l, k) => {
      const g = participants[k].gross;
      l.points = g.reduce<number>((sum, x, i) => (x == null ? sum : sum + stablefordPoints((format.basis === "gross" ? x : l.net[i]!) - holes[i].par)), 0);
    });
  }

  const active = lines.filter((l) => l.status === "active");
  const isFinal = active.every((l) => l.complete);
  const official = N >= rules.minPlayers;

  // ---- skins ----
  const skins: SkinHole[] = !skinsOn ? [] : holes.map((hole, i) => {
    const expected = lines.filter((l) => {
      const p = participants.find((q) => q.id === l.id)!;
      return p.gross[i] != null || (l.status === "active" && !p.x?.[i]);
    });
    const scored = lines
      .map((l) => ({ l, g: participants.find((p) => p.id === l.id)!.gross[i] }))
      .filter((x) => x.g != null)
      .map((x) => ({ l: x.l, gross: x.g as number, net: x.l.net[i] as number }));
    const confirmed = scored.length === expected.length;
    const base: SkinHole = {
      hole: hole.number, status: "no_scores", confirmed, winnerId: null, winningGross: null,
      winningNet: null, lowScore: null, scoresIn: scored.length, scoresExpected: expected.length, valueCents: 0,
    };
    if (scored.length === 0) return base;
    const score = (s: { gross: number; net: number }) => (rules.skinsBasis === "gross" ? s.gross : s.net);
    const low = Math.min(...scored.map(score));
    const atLow = scored.filter((s) => score(s) === low);
    base.lowScore = low;
    base.lowIds = atLow.map((s) => s.l.id);
    if (rules.skinsMaxToPar != null && low - hole.par > rules.skinsMaxToPar) return { ...base, status: "no_qualifier" };
    if (atLow.length > 1) return { ...base, status: "tied" };
    return { ...base, status: "won", winnerId: atLow[0].l.id, winningGross: atLow[0].gross, winningNet: atLow[0].net };
  });
  const wonSkins = skins.filter((s) => s.status === "won");

  // ---- twos ----
  const twos: TwoRecord[] = [];
  if (twosOn) holes.forEach((hole, i) => {
    if (rules.twosParThreesOnly && hole.par !== 3) return;
    [...lines].sort(byNameThenId).forEach((l) => {
      if (participants.find((p) => p.id === l.id)!.gross[i] === 2) twos.push({ playerId: l.id, hole: hole.number, valueCents: 0 });
    });
  });

  // ---- pools & rollovers ----
  const entryFeePer = rules.feeLowNetCents + feeLowGross + rules.feeSkinsCents + rules.feeTwosCents;
  let lowPool = N * rules.feeLowNetCents;
  const lowGrossPool = N * feeLowGross;
  let skinsPool = N * rules.feeSkinsCents;
  let twosPool = N * rules.feeTwosCents;
  const rollovers: string[] = [];
  const noSkins = skinsOn && wonSkins.length === 0, noTwos = twosOn && twos.length === 0;
  if (skinsOn && twosOn) {
    // the confirmed Sunday rule
    if (noSkins && !noTwos) {
      twosPool += skinsPool; skinsPool = 0; rollovers.push("No skins won: skins pool added to twos.");
    } else if (noTwos && !noSkins) {
      skinsPool += twosPool; twosPool = 0; rollovers.push("No twos made: twos pool added to skins.");
    } else if (noSkins && noTwos) {
      lowPool += skinsPool + twosPool; skinsPool = 0; twosPool = 0;
      rollovers.push(`No skins or twos: both pools added to ${mainLabel}.`);
    }
  } else if (noSkins) {
    lowPool += skinsPool; skinsPool = 0; rollovers.push(`No skins won: skins pool added to ${mainLabel}.`);
  } else if (noTwos) {
    lowPool += twosPool; twosPool = 0; rollovers.push(`No twos made: twos pool added to ${mainLabel}.`);
  }

  const pendingReasons: string[] = [];
  let pendingCents = 0;
  let P = paidPositions(format.kind === "better_ball" ? teamCount(participants) : N, rules.paidFraction);
  let positionPayouts: number[] = [];
  let result_teams: TeamLine[] = format.kind === "better_ball" ? buildTeams(holes, participants, lines, format) : [];
  let result_lowGross: CompetitionResult["lowGross"] = null;

  if (!official) {
    pendingCents = N * entryFeePer;
    pendingReasons.push(`Field of ${N} is below the minimum of ${rules.minPlayers}: no official payouts.`);
  } else {
    // ---- main pot ----
    let teams: TeamLine[] = [];
    let mainEntrants: Entrant[];
    if (format.kind === "better_ball") {
      teams = buildTeams(holes, participants, lines, format);
      result_teams = teams;
      mainEntrants = teams.filter((t) => t.holesPlayed > 0 && (!isFinal || t.complete))
        .map((t) => ({ id: t.id, name: t.name, key: isFinal ? t.total : t.toPar }));
    } else {
      const key = (l: PlayerLine) => (format.kind === "stableford" ? -(l.points ?? 0) : isFinal ? l.netTotal : l.netToPar);
      // an X knocks a golfer out of low net (not Stableford: an X there is 0 points)
      mainEntrants = active.filter((l) => l.holesPlayed > 0 && (format.kind === "stableford" || !l.pickedUp?.length)).map((l) => ({ id: l.id, name: l.name, key: key(l) }));
    }
    const field = format.kind === "better_ball" ? teams.length : N;
    P = paidPositions(field, rules.paidFraction);
    positionPayouts = allocate(lowPool, payoutWeights(P, rules.payoutLastToFirst, rules.payoutTables), rules.unitCents);

    // low gross beside low net: nobody is paid in both (they keep the bigger one)
    let grossPayouts: number[] = [];
    const grossEntrants = lowGrossOn ? active.filter((l) => l.holesPlayed > 0 && !l.pickedUp?.length).map((l) => ({ id: l.id, name: l.name, key: isFinal ? l.grossTotal : l.grossToPar })) : [];
    if (lowGrossOn) grossPayouts = allocate(lowGrossPool, payoutWeights(P, rules.payoutLastToFirst, rules.payoutTables), rules.unitCents);
    const outNet = new Set<string>(), outGross = new Set<string>();
    let net = payPlaces(mainEntrants, positionPayouts, rules.unitCents);
    let gross = payPlaces(grossEntrants.filter((e) => !outGross.has(e.id)), grossPayouts, rules.unitCents);
    for (;;) {
      if (!lowGrossOn) break;
      const both = [...net.places.entries()].filter(([id, x]) => x.cents > 0 && (gross.places.get(id)?.cents ?? 0) > 0)
        .map(([id, x]) => ({ id, net: x.cents, gross: gross.places.get(id)!.cents, name: lines.find((l) => l.id === id)!.name }))
        .sort((a, b) => Math.max(b.net, b.gross) - Math.max(a.net, a.gross) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      if (!both.length) break;
      const d = both[0];
      if (d.gross >= d.net) outNet.add(d.id); else outGross.add(d.id);
      net = payPlaces(mainEntrants.filter((e) => !outNet.has(e.id)), positionPayouts, rules.unitCents);
      gross = payPlaces(grossEntrants.filter((e) => !outGross.has(e.id)), grossPayouts, rules.unitCents);
    }

    // places come from the full standings; money from the settled payouts (so a golfer paid in gross
    // still shows where they finished in low net, and the next golfer gets that money)
    const netRank = lowGrossOn ? payPlaces(mainEntrants, positionPayouts, rules.unitCents) : net;
    const grossRank = lowGrossOn ? payPlaces(grossEntrants, grossPayouts, rules.unitCents) : gross;
    if (format.kind === "better_ball") {
      for (const t of teams) {
        const x = net.places.get(t.id);
        if (!x) continue;
        t.position = x.position; t.tied = x.tied; t.cents = x.cents;
        const members = lines.filter((l) => t.memberIds.includes(l.id)).sort(byNameThenId);
        members.forEach((l) => { l.position = x.position; l.tied = x.tied; });
        if (x.cents > 0) splitEvenly(x.cents, members.length, rules.unitCents).forEach((c, k) => (members[k].lowNetCents = c));
      }
    } else {
      for (const l of lines) {
        const r = netRank.places.get(l.id);
        if (r) { l.position = r.position; l.tied = r.tied; l.lowNetCents = net.places.get(l.id)?.cents ?? 0; }
      }
    }
    if (lowGrossOn) {
      for (const l of lines) {
        const r = grossRank.places.get(l.id);
        if (r) { l.lowGrossPosition = r.position; l.lowGrossTied = r.tied; l.lowGrossCents = gross.places.get(l.id)?.cents ?? 0; }
      }
      result_lowGross = { paidPositions: P, positionPayoutsCents: grossPayouts };
    }
    for (const [pool, paid, what] of [[net.unclaimed, net.entrants, mainLabel], [gross.unclaimed, gross.entrants, "low gross"]] as const) {
      if (pool > 0) {
        pendingCents += pool;
        pendingReasons.push(`Only ${paid} ${format.kind === "better_ball" && what === mainLabel ? "team(s)" : "golfer(s)"} eligible for ${P} ${what} places: ${pool} cents held for the organizer.`);
      }
    }

    // ---- skins values (ordered by hole) ----
    if (wonSkins.length > 0) {
      const vals = splitEvenly(skinsPool, wonSkins.length, rules.unitCents);
      wonSkins.forEach((s, k) => {
        s.valueCents = vals[k];
        const l = lines.find((x) => x.id === s.winnerId)!;
        l.skinHoles.push(s.hole);
        l.skinsCents += vals[k];
      });
    }
    // ---- twos values (ordered by hole, then name) ----
    if (twos.length > 0) {
      const vals = splitEvenly(twosPool, twos.length, rules.unitCents);
      twos.forEach((t, k) => {
        t.valueCents = vals[k];
        const l = lines.find((x) => x.id === t.playerId)!;
        l.twoHoles.push(t.hole);
        l.twosCents += vals[k];
      });
    }
  }

  // ---- per-player money ----
  let paidOut = 0;
  for (const l of lines) {
    l.entryFeeCents = entryFeePer;
    l.totalWinningsCents = l.lowNetCents + (l.lowGrossCents ?? 0) + l.skinsCents + l.twosCents;
    l.netResultCents = l.totalWinningsCents - l.entryFeeCents;
    paidOut += l.totalWinningsCents;
  }
  const entryFees = N * entryFeePer;

  return {
    status: !official ? "below_minimum" : isFinal ? "final" : "live",
    official,
    paidPositions: official ? P : 0,
    positionPayoutsCents: positionPayouts,
    players: lines,
    skins,
    twos,
    reconciliation: {
      fieldSize: N,
      entryFeesCents: entryFees,
      lowNetPoolCents: official ? lowPool : 0,
      lowGrossPoolCents: official ? lowGrossPool : 0,
      skinsPoolCents: official ? skinsPool : 0,
      twosPoolCents: official ? twosPool : 0,
      rollovers: official ? rollovers : [],
      paidOutCents: paidOut,
      pendingCents,
      pendingReasons,
      balanced: paidOut + pendingCents === entryFees,
    },
    format,
    teams: result_teams,
    lowGross: result_lowGross,
    pots: { skins: skinsOn, twos: twosOn, lowGross: lowGrossOn },
  };
}

type Entrant = { id: string; name: string; key: number };

/** Rank (lower key is better), pool ties into the places they occupy, split evenly by name. */
function payPlaces(entrants: Entrant[], payouts: number[], unitCents: number) {
  const ranked = [...entrants].sort((a, b) => a.key - b.key || byNameThenId(a, b));
  const places = new Map<string, { position: number; tied: boolean; cents: number }>();
  let idx = 0;
  while (idx < ranked.length) {
    const group = ranked.filter((e) => e.key === ranked[idx].key);
    const startPos = idx + 1;
    const pot = payouts.slice(idx, idx + group.length).reduce((a, b) => a + b, 0);
    const shares = pot > 0 ? splitEvenly(pot, group.length, unitCents) : group.map(() => 0);
    [...group].sort(byNameThenId).forEach((e, k) => places.set(e.id, { position: startPos, tied: group.length > 1, cents: shares[k] }));
    idx += group.length;
  }
  return { places, entrants: ranked.length, unclaimed: payouts.slice(ranked.length).reduce((a, b) => a + b, 0) };
}

function teamCount(participants: Participant[]) {
  return new Set(participants.filter((p) => p.team).map((p) => p.team)).size;
}

/** Better-ball teams: per hole, the best `ballsCount` scores of the team's golfers (DQ'd golfers don't count). */
function buildTeams(holes: Hole[], participants: Participant[], lines: PlayerLine[], f: Extract<FormatSpec, { kind: "better_ball" }>): TeamLine[] {
  const keys = [...new Set(participants.filter((p) => p.team).map((p) => p.team as string))];
  return keys.map((key) => {
    const members = lines.filter((l) => l.team === key).sort(byNameThenId);
    const counting = members.filter((l) => l.status !== "dq");
    let total = 0, parPlayed = 0, holesPlayed = 0;
    const holeScores = holes.map((h, i) => {
      const scores = counting.map((l) => {
        const g = participants.find((p) => p.id === l.id)!.gross[i];
        return g == null ? null : f.basis === "gross" ? g : l.net[i]!;
      }).filter((x): x is number => x != null).sort((a, b) => a - b);
      if (scores.length < f.ballsCount) return null;
      const v = scores.slice(0, f.ballsCount).reduce((a, b) => a + b, 0);
      total += v; parPlayed += h.par * f.ballsCount; holesPlayed++;
      return v;
    });
    // done when every hole has its counting balls and nobody still playing could change it
    const stillPlaying = counting.some((l) => l.status === "active" && !l.complete);
    return {
      id: key, name: members.map((m) => m.name.split(" ")[0]).join(" & "), memberIds: members.map((m) => m.id),
      holeScores, holesPlayed, complete: holesPlayed === holes.length && !stillPlaying,
      total, toPar: total - parPlayed, position: null, tied: false, cents: 0,
    };
  });
}

function validate(holes: Hole[], participants: Participant[]) {
  const sis = new Set(holes.map((h) => h.strokeIndex));
  if (sis.size !== holes.length) throw new Error("Stroke indexes must be unique");
  const ids = new Set<string>();
  for (const p of participants) {
    if (ids.has(p.id)) throw new Error(`Duplicate participant ${p.id}`);
    ids.add(p.id);
    if (p.gross.length !== holes.length) throw new Error(`${p.name}: expected ${holes.length} hole scores`);
    for (const g of p.gross) {
      if (g != null && (!Number.isInteger(g) || g < 1 || g > 20)) throw new Error(`${p.name}: invalid gross score ${g}`);
    }
    if (!Number.isInteger(p.playingHandicap)) throw new Error(`${p.name}: Playing Handicap must be a whole number`);
  }
}
