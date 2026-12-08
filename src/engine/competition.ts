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
  /** Gross score per hole, index 0 = hole 1. null = not yet entered / not played. */
  gross: (number | null)[];
}

export interface RuleSet {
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
  grossTotal: number; // over holes played
  netTotal: number;
  grossToPar: number; // over holes played
  netToPar: number;
  position: number | null; // low net position (active players only)
  tied: boolean;
  lowNetCents: number;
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
}

export interface TwoRecord {
  playerId: string;
  hole: number;
  valueCents: number;
}

export interface Reconciliation {
  fieldSize: number;
  entryFeesCents: number;
  lowNetPoolCents: number;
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
    const strokes = strokeAllocation(p.playingHandicap, strokeIndexes);
    const net = p.gross.map((g, i) => (g == null ? null : g - strokes[i]));
    let holesPlayed = 0, grossTotal = 0, netTotal = 0, parPlayed = 0;
    p.gross.forEach((g, i) => {
      if (g == null) return;
      holesPlayed++;
      grossTotal += g;
      netTotal += net[i]!;
      parPlayed += holes[i].par;
    });
    return {
      id: p.id, name: p.name, status: p.status, playingHandicap: p.playingHandicap,
      strokes, net, holesPlayed, complete: holesPlayed === H,
      grossTotal, netTotal, grossToPar: grossTotal - parPlayed, netToPar: netTotal - parPlayed,
      position: null, tied: false, lowNetCents: 0, skinHoles: [], skinsCents: 0,
      twoHoles: [], twosCents: 0, totalWinningsCents: 0,
      entryFeeCents: 0, netResultCents: 0,
    };
  });

  const active = lines.filter((l) => l.status === "active");
  const isFinal = active.every((l) => l.complete);
  const official = N >= rules.minPlayers;

  // ---- skins ----
  const skins: SkinHole[] = holes.map((hole, i) => {
    const expected = lines.filter((l) => l.status === "active" || participants.find((p) => p.id === l.id)!.gross[i] != null);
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
    if (rules.skinsMaxToPar != null && low - hole.par > rules.skinsMaxToPar) return { ...base, status: "no_qualifier" };
    if (atLow.length > 1) return { ...base, status: "tied" };
    return { ...base, status: "won", winnerId: atLow[0].l.id, winningGross: atLow[0].gross, winningNet: atLow[0].net };
  });
  const wonSkins = skins.filter((s) => s.status === "won");

  // ---- twos ----
  const twos: TwoRecord[] = [];
  holes.forEach((hole, i) => {
    if (rules.twosParThreesOnly && hole.par !== 3) return;
    [...lines].sort(byNameThenId).forEach((l) => {
      if (participants.find((p) => p.id === l.id)!.gross[i] === 2) twos.push({ playerId: l.id, hole: hole.number, valueCents: 0 });
    });
  });

  // ---- pools & rollovers ----
  const entryFeePer = rules.feeLowNetCents + rules.feeSkinsCents + rules.feeTwosCents;
  let lowPool = N * rules.feeLowNetCents;
  let skinsPool = N * rules.feeSkinsCents;
  let twosPool = N * rules.feeTwosCents;
  const rollovers: string[] = [];
  if (wonSkins.length === 0 && twos.length > 0) {
    twosPool += skinsPool; skinsPool = 0; rollovers.push("No skins won: skins pool added to twos.");
  } else if (twos.length === 0 && wonSkins.length > 0) {
    skinsPool += twosPool; twosPool = 0; rollovers.push("No twos made: twos pool added to skins.");
  } else if (twos.length === 0 && wonSkins.length === 0) {
    lowPool += skinsPool + twosPool; skinsPool = 0; twosPool = 0;
    rollovers.push("No skins or twos: both pools added to low net.");
  }

  const pendingReasons: string[] = [];
  let pendingCents = 0;
  const P = paidPositions(N, rules.paidFraction);
  let positionPayouts: number[] = [];

  if (!official) {
    pendingCents = N * entryFeePer;
    pendingReasons.push(`Field of ${N} is below the minimum of ${rules.minPlayers}: no official payouts.`);
  } else {
    // ---- low net ----
    positionPayouts = allocate(lowPool, payoutWeights(P, rules.payoutLastToFirst, rules.payoutTables), rules.unitCents);
    const ranked = active.filter((l) => l.holesPlayed > 0);
    const key = (l: PlayerLine) => (isFinal ? l.netTotal : l.netToPar);
    ranked.sort((a, b) => key(a) - key(b) || byNameThenId(a, b));
    let idx = 0;
    while (idx < ranked.length) {
      const group = ranked.filter((l) => key(l) === key(ranked[idx]));
      const startPos = idx + 1;
      group.forEach((l) => { l.position = startPos; l.tied = group.length > 1; });
      const pot = positionPayouts.slice(idx, idx + group.length).reduce((a, b) => a + b, 0);
      if (pot > 0) {
        const shares = splitEvenly(pot, group.length, rules.unitCents);
        [...group].sort(byNameThenId).forEach((l, k) => (l.lowNetCents = shares[k]));
      }
      idx += group.length;
    }
    const unclaimed = positionPayouts.slice(ranked.length).reduce((a, b) => a + b, 0);
    if (unclaimed > 0) {
      pendingCents += unclaimed;
      pendingReasons.push(`Only ${ranked.length} golfer(s) eligible for ${P} low net places: ${unclaimed} cents held for the organizer.`);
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
    l.totalWinningsCents = l.lowNetCents + l.skinsCents + l.twosCents;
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
      skinsPoolCents: official ? skinsPool : 0,
      twosPoolCents: official ? twosPool : 0,
      rollovers: official ? rollovers : [],
      paidOutCents: paidOut,
      pendingCents,
      pendingReasons,
      balanced: paidOut + pendingCents === entryFees,
    },
  };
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
