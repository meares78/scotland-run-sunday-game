"use server";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getClub, getUnits } from "@/lib/club";
import { getGameDay } from "@/lib/gameDay";
import { buildSnapshot, ENGINE_VERSION, groupSizes, inputFingerprint, liveCompetition, MIN_GAME_GOLFERS_PER_GROUP, phase, teamKeyFor } from "@/lib/gameModel";
import { parseHandicapIndex } from "@/engine/handicap";
import { formatGameDate } from "@/lib/format";
import { notify } from "@/lib/push";
import { recordExchangeResults } from "@/lib/exchange";
import { dbFail } from "@/lib/dbError";

export type Result = { ok: true; message?: string } | { ok: false; error: string };

async function viewer() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) throw new Error("Please sign in again.");
  return { supabase, userId, club: await getClub() };
}

const fail = (e: { message: string } | string): Result => ({
  ok: false,
  error: typeof e === "string" ? e
    : /jwt expired/i.test(e.message) ? "Your sign-in expired. Reload the page and sign in again."
    : /row-level security|permission/i.test(e.message) ? "Only the organizer can do that." : e.message,
});

const ok = (message?: string): Result => {
  refresh();
  return { ok: true, message };
};

/** Load the game and make sure the viewer runs it. */
async function managed(gameId: string) {
  const day = await getGameDay(gameId);
  if (!day) throw new Error("Game not found.");
  if (!day.canManage) throw new Error("Only the organizer can do that.");
  return day;
}

async function guard<T>(fn: () => Promise<T>): Promise<T | Result> {
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e); // let redirects (e.g. an expired sign-in) through
    return fail(e as Error);
  }
}

// ---------------------------------------------------------------- field

export async function closeSignups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (day.game.state !== "registration_open") return fail("Sign-ups are already closed.");
    if (day.game.format !== "sunday_game") return fail(`Switch this ${day.game.seriesShort} game to Sunday Game rules first.`);
    const { supabase } = await viewer();
    if (day.registered.length > 0) {
      const { error } = await supabase.from("participants").upsert(
        day.registered.map((g) => ({ game_id: gameId, user_id: g.id })),
        { onConflict: "game_id,user_id", ignoreDuplicates: true });
      if (error) return fail(error);
    }
    const { error } = await supabase.from("games").update({ state: "registration_closed" }).eq("id", gameId);
    if (error) return fail(error);
    return ok("Sign-ups closed. The field is locked.");
  }) as Promise<Result>;
}

export async function reopenSignups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (day.game.state !== "registration_closed") return fail("Groups are already out. Take them back first.");
    const { supabase } = await viewer();
    for (const table of ["groups", "handicap_snapshots", "participants"] as const) {
      const { error } = await supabase.from(table).delete().eq("game_id", gameId);
      if (error) return fail(error);
    }
    const { error } = await supabase.from("games").update({ state: "registration_open" }).eq("id", gameId);
    if (error) return fail(error);
    return ok("Sign-ups are open again.");
  }) as Promise<Result>;
}

export async function addGolfer(gameId: string, userId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("You can add golfers after closing sign-ups and before groups go out.");
    const { supabase, userId: me } = await viewer();
    const { error: e1 } = await supabase.from("registrations").upsert(
      { game_id: gameId, user_id: userId, status: "registered", withdrawn_at: null, added_by: me },
      { onConflict: "game_id,user_id" });
    if (e1) return fail(e1);
    const { error } = await supabase.from("participants").upsert(
      { game_id: gameId, user_id: userId, status: "active" }, { onConflict: "game_id,user_id" });
    if (error) return fail(error);
    return ok();
  }) as Promise<Result>;
}

export async function setGolferStatus(gameId: string, userId: string, status: "active" | "withdrawn" | "dnf" | "dq"): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    const p = phase(day);
    if (status === "withdrawn" && p !== "setup") return fail("Golfers can only withdraw before groups go out. Use DNF instead.");
    if ((status === "dnf" || status === "dq") && p === "setup") return fail("DNF and DQ are for golfers who started the round.");
    if (p === "final" || p === "signups") return fail("The field can't be changed right now.");
    const { supabase } = await viewer();
    const { error } = await supabase.from("participants").update({ status }).eq("game_id", gameId).eq("user_id", userId);
    if (error) return fail(error);
    if (status === "withdrawn") {
      await supabase.from("group_members").delete().eq("game_id", gameId).eq("user_id", userId);
      await supabase.from("handicap_snapshots").delete().eq("game_id", gameId).eq("user_id", userId);
    }
    return ok();
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- handicaps

export async function saveHandicaps(gameId: string, entries: { userId: string; index: string; teeId: string }[]): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Handicaps are locked once groups go out.");
    const { supabase, userId: me } = await viewer();
    const rows = [];
    for (const e of entries) {
      const golfer = day.field.find((f) => f.golfer.id === e.userId)?.golfer;
      if (!golfer) continue;
      const tee = day.tees.find((t) => t.id === e.teeId);
      if (!tee) return fail(`Pick a tee for ${golfer.first_name}.`);
      if (!e.index.trim()) return fail(`Enter a Handicap Index for ${golfer.first_name} ${golfer.last_name}.`);
      let index: number;
      try {
        index = parseHandicapIndex(e.index);
      } catch (err) {
        return fail(`${golfer.first_name} ${golfer.last_name}: ${(err as Error).message}`);
      }
      const allowance = day.rules.allowancePct ?? 100;   // the game's rules
      const snap = buildSnapshot(index, tee, day.holes, allowance);
      rows.push({ game_id: gameId, user_id: e.userId, ...snap, allowance_pct: allowance, confirmed_by: me, confirmed_at: new Date().toISOString() });
    }
    if (rows.length === 0) return fail("No golfers to save.");
    const { error } = await supabase.from("handicap_snapshots").upsert(rows, { onConflict: "game_id,user_id" });
    if (error) return fail(error);
    return ok(`Handicaps saved for ${rows.length} golfers.`);
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- groups

/**
 * Random groups for the golfers who asked to be put in one. Groups the organizer has built for
 * own-group golfers are kept as they are; everyone else is re-dealt.
 */
export async function makeGroups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Groups are already out.");
    const own = new Set(day.field.filter((f) => f.ownGroup).map((f) => f.golfer.id));
    const kept = day.groups.filter((g) => g.members.some((u) => own.has(u)));
    const inKept = new Set(kept.flatMap((g) => g.members));
    const players = day.field.filter((f) => f.status === "active" && !f.ownGroup && !inKept.has(f.golfer.id)).map((f) => f.golfer.id);
    for (let i = players.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [players[i], players[j]] = [players[j], players[i]];
    }
    const { supabase, userId: me } = await viewer();
    const drop = day.groups.filter((g) => !kept.includes(g)).map((g) => g.id);
    if (drop.length) {
      const { error } = await supabase.from("groups").delete().in("id", drop);
      if (error) return fail(error);
    }
    // renumber the kept groups first, then deal the rest after them
    for (let i = 0; i < kept.length; i++) {
      await supabase.from("groups").update({ name: `Group ${i + 1}`, position: i + 1 }).eq("id", kept[i].id);
    }
    if (players.length === 0) return ok(kept.length ? "Own groups kept. No one else needs a group." : "No one needs a group.");
    let k = 0;
    const sizes = groupSizes(players.length);
    for (let gi = 0; gi < sizes.length; gi++) {
      const n = kept.length + gi + 1;
      const { data: g, error } = await supabase.from("groups")
        .insert({ game_id: gameId, name: `Group ${n}`, position: n, start_hole: 1 })
        .select("id").single();
      if (error) return fail(error);
      const members = players.slice(k, k + sizes[gi]);
      k += sizes[gi];
      // 2-man better ball: pair them in order (organizer can change the pairs)
      const pairs = day.rules.format?.kind === "better_ball" && day.rules.format.teamSize === 2;
      const { error: mErr } = await supabase.from("group_members")
        .insert(members.map((u, pos) => ({ group_id: g.id, game_id: gameId, user_id: u, position: pos, ...(pairs ? { team: Math.floor(pos / 2) + 1 } : {}) })));
      if (mErr) return fail(mErr);
      // the scorekeeper needs the app: never a guest
      const guest = (u: string) => day.field.find((f) => f.golfer.id === u)?.golfer.is_guest ?? false;
      const keeper = members.includes(me) ? me : members.find((u) => !guest(u));
      if (keeper) {
        const { error: kErr } = await supabase.from("scorekeeper_assignments").insert({ group_id: g.id, user_id: keeper });
        if (kErr) return fail(kErr);
      }
    }
    const single = sizes.includes(1) ? " One golfer is on their own: add them to another group." : "";
    return ok(`${sizes.length} group${sizes.length === 1 ? "" : "s"} made for golfers who needed one.${single}`);
  }) as Promise<Result>;
}

export async function addGroup(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Groups are already out.");
    const n = day.groups.length + 1;
    const { supabase } = await viewer();
    const { error } = await supabase.from("groups").insert({ game_id: gameId, name: `Group ${n}`, position: n, start_hole: 1 });
    if (error) return fail(error);
    return ok();
  }) as Promise<Result>;
}

export async function moveGolfer(gameId: string, userId: string, toGroupId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Take the groups back before moving golfers.");
    if (toGroupId === "new") {
      const n = day.groups.length + 1;
      const { supabase } = await viewer();
      const { data, error } = await supabase.from("groups").insert({ game_id: gameId, name: `Group ${n}`, position: n, start_hole: 1 }).select("id").single();
      if (error) return fail(error);
      day.groups.push({ id: data.id, name: `Group ${n}`, position: n, tee_time: null, start_hole: 1, published: false, members: [], scorekeeperId: null, teams: {} });
      toGroupId = data.id;
    }
    const target = day.groups.find((g) => g.id === toGroupId);
    if (!target) return fail("Group not found.");
    const from = day.groups.find((g) => g.members.includes(userId));
    const { supabase } = await viewer();
    if (from) {
      const { error } = await supabase.from("group_members").delete().eq("group_id", from.id).eq("user_id", userId);
      if (error) return fail(error);
    }
    const { error } = await supabase.from("group_members")
      .insert({ group_id: toGroupId, game_id: gameId, user_id: userId, position: target.members.length });
    if (error) return fail(error);
    // Keep both groups with a scorekeeper who is actually in the group.
    const guest = (u: string) => day.field.find((f) => f.golfer.id === u)?.golfer.is_guest ?? false;
    if (from && from.scorekeeperId === userId) {
      await setKeeper(from.id, from.members.find((m) => m !== userId && !guest(m)) ?? null);
    }
    if (!target.scorekeeperId && !guest(userId)) await setKeeper(toGroupId, userId);
    return ok();
  }) as Promise<Result>;
}

async function setKeeper(groupId: string, userId: string | null) {
  const { supabase } = await viewer();
  const { error } = await supabase.from("scorekeeper_assignments")
    .update({ active: false, ended_at: new Date().toISOString() }).eq("group_id", groupId).eq("active", true);
  if (error) dbFail(error);
  if (userId) {
    const { error: e2 } = await supabase.from("scorekeeper_assignments").insert({ group_id: groupId, user_id: userId });
    if (e2) throw e2;
  }
}

export async function updateGroup(gameId: string, groupId: string, patch: { teeTime?: string; startHole?: number; scorekeeperId?: string }): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    const group = day.groups.find((g) => g.id === groupId);
    if (!group) return fail("Group not found.");
    if (phase(day) === "final") return fail("This game is final.");
    const { supabase } = await viewer();
    const fields: Record<string, unknown> = {};
    if (patch.teeTime !== undefined) fields.tee_time = patch.teeTime || null;
    if (patch.startHole !== undefined) fields.start_hole = Math.min(18, Math.max(1, Math.round(patch.startHole)));
    if (Object.keys(fields).length) {
      const { error } = await supabase.from("groups").update(fields).eq("id", groupId);
      if (error) return fail(error);
    }
    if (patch.scorekeeperId && patch.scorekeeperId !== group.scorekeeperId) {
      if (!group.members.includes(patch.scorekeeperId)) return fail("The scorekeeper must be in the group.");
      await setKeeper(groupId, patch.scorekeeperId);
    }
    return ok();
  }) as Promise<Result>;
}

/** 2-man better ball: put a golfer in pair 1, 2… within their group (before groups go out). */
export async function setTeam(gameId: string, userId: string, team: number): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Take the groups back before changing teams.");
    const g = day.groups.find((x) => x.members.includes(userId));
    if (!g) return fail("Put the golfer in a group first.");
    const { supabase } = await viewer();
    const { error } = await supabase.from("group_members").update({ team: Math.min(4, Math.max(1, Math.round(team))) }).eq("group_id", g.id).eq("user_id", userId);
    if (error) return fail(error);
    return ok();
  }) as Promise<Result>;
}

export async function publishGroups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Groups are already out.");
    const active = day.field.filter((f) => f.status === "active");
    const grouped = new Set(day.groups.flatMap((g) => g.members));
    const missingHcp = active.filter((f) => !day.snapshots[f.golfer.id]);
    if (missingHcp.length) return fail(`Save handicaps first (missing: ${missingHcp.map((f) => f.golfer.first_name).join(", ")}).`);
    const ungrouped = active.filter((f) => !grouped.has(f.golfer.id));
    if (ungrouped.length) return fail(`Put everyone in a group first (missing: ${ungrouped.map((f) => f.golfer.first_name).join(", ")}).`);
    const used = day.groups.filter((g) => g.members.length > 0);
    const isActive = (u: string) => day.field.some((f) => f.golfer.id === u && f.status === "active");
    const minPerGroup = day.rules.minGolfersPerGroup ?? MIN_GAME_GOLFERS_PER_GROUP;
    const tooSmall = used.filter((g) => g.members.filter(isActive).length < minPerGroup);
    if (tooSmall.length) return fail(`Every group needs at least ${minPerGroup} golfers from the game (${tooSmall.map((g) => g.name).join(", ")} ${tooSmall.length === 1 ? "has" : "have"} fewer).`);
    // better ball: every team needs enough golfers for the balls that count
    const bb = day.rules.format?.kind === "better_ball" ? day.rules.format : null;
    if (bb) {
      const teams = new Map<string, string[]>();
      for (const f of active) {
        const key = teamKeyFor(day, f.golfer.id);
        if (!key) return fail(`Pair everyone up first (${f.golfer.first_name} isn't in a pair).`);
        teams.set(key, [...(teams.get(key) ?? []), f.golfer.first_name]);
      }
      const short = [...teams.values()].filter((t) => t.length < bb.ballsCount);
      if (short.length) return fail(`Each team needs at least ${bb.ballsCount} golfer${bb.ballsCount === 1 ? "" : "s"} (${short.map((t) => t.join(" & ")).join("; ")} ${short.length === 1 ? "is" : "are"} short).`);
      if (bb.teamSize === 2) {
        const big = [...teams.values()].filter((t) => t.length > 3);
        if (big.length) return fail(`A 2-man team can't have more than 3 golfers (${big.map((t) => t.join(" & ")).join("; ")}).`);
      }
    }
    const noKeeper = used.filter((g) => !g.scorekeeperId || !g.members.includes(g.scorekeeperId));
    if (noKeeper.length) return fail(`Pick a scorekeeper for ${noKeeper.map((g) => g.name).join(", ")}.`);

    const { supabase } = await viewer();
    const empty = day.groups.filter((g) => g.members.length === 0).map((g) => g.id);
    if (empty.length) await supabase.from("groups").delete().in("id", empty);
    const cards = used.flatMap((g) => g.members.map((u) => ({ game_id: gameId, user_id: u, group_id: g.id })));
    const { error: cErr } = await supabase.from("scorecards").upsert(cards, { onConflict: "game_id,user_id" });
    if (cErr) return fail(cErr);
    const { error: gErr } = await supabase.from("groups").update({ published: true }).eq("game_id", gameId);
    if (gErr) return fail(gErr);
    const { error } = await supabase.from("games").update({ state: "groups_published" }).eq("id", gameId);
    if (error) return fail(error);
    return ok("Groups are out. Scorekeepers can start entering scores.");
  }) as Promise<Result>;
}

export async function unpublishGroups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "playing") return fail("Groups aren't out.");
    if (Object.values(day.cards).some((c) => c.scores.some(Boolean))) return fail("Scores have been entered, so the groups can't be taken back.");
    const { supabase } = await viewer();
    const { error: cErr } = await supabase.from("scorecards").delete().eq("game_id", gameId);
    if (cErr) return fail(cErr);
    await supabase.from("groups").update({ published: false }).eq("game_id", gameId);
    const { error } = await supabase.from("games").update({ state: "registration_closed" }).eq("id", gameId);
    if (error) return fail(error);
    return ok("Groups taken back. Make your changes and publish again.");
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- scoring

export type ScoreWrite = { scorecardId: string; hole: number; gross: number; baseVersion: number; mutationId: string };
export type ScoreOutcome = { scorecardId: string; hole: number; status: "applied" | "duplicate" | "conflict" | "error"; version?: number; gross?: number; error?: string };

export async function saveScores(writes: ScoreWrite[]): Promise<ScoreOutcome[]> {
  const { supabase } = await viewer();
  const out: ScoreOutcome[] = [];
  for (const w of writes) {
    const { data, error } = await supabase.rpc("save_hole_score", {
      p_scorecard: w.scorecardId, p_hole: w.hole, p_gross: w.gross, p_base_version: w.baseVersion, p_mutation: w.mutationId,
    });
    if (error) out.push({ scorecardId: w.scorecardId, hole: w.hole, status: "error", error: error.message });
    else out.push({ scorecardId: w.scorecardId, hole: w.hole, status: data.status, version: data.version, gross: data.gross });
  }
  refresh();
  return out;
}

export async function submitGroupCards(gameId: string, groupId: string): Promise<Result> {
  return guard(async () => {
    const day = await getGameDay(gameId);
    if (!day) return fail("Game not found.");
    const group = day.groups.find((g) => g.id === groupId);
    if (!group) return fail("Group not found.");
    if (!(day.canManage || group.scorekeeperId === day.userId)) return fail("Only this group's scorekeeper can submit the cards.");
    const status = (u: string) => day.field.find((f) => f.golfer.id === u)?.status;
    const unfinished = group.members.filter((u) => status(u) === "active" && day.cards[u]?.scores.some((s) => !s));
    if (unfinished.length) {
      const names = unfinished.map((u) => day.field.find((f) => f.golfer.id === u)?.golfer.first_name).join(", ");
      return fail(`Every hole needs a score first (still missing for ${names}). Picked up on a hole? Enter X. If someone stopped playing altogether, ask the organizer to mark them DNF.`);
    }
    const { supabase, userId } = await viewer();
    const ids = group.members.map((u) => day.cards[u]?.id).filter(Boolean) as string[];
    const { error } = await supabase.from("scorecards")
      .update({ status: "submitted", submitted_at: new Date().toISOString(), submitted_by: userId })
      .in("id", ids).eq("status", "in_progress");
    if (error) return fail(error);
    await notify({ kind: "sign", groupId }, {
      title: "✍️ Time to sign your card",
      body: `Your scorekeeper submitted the cards for ${formatGameDate(day.game.game_date)}. Check your scores and sign.`,
      url: `/games/${gameId}/card`,
    });
    return ok("Cards submitted. Thanks for keeping score!");
  }) as Promise<Result>;
}

export async function reopenGroupCards(gameId: string, groupId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) === "final") return fail("This game is final.");
    const { supabase } = await viewer();
    const { error } = await supabase.from("scorecards")
      .update({ status: "in_progress", submitted_at: null, submitted_by: null }).eq("group_id", groupId);
    if (error) return fail(error);
    return ok("Cards reopened for changes.");
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- sign-off

/** The golfer signs their own card, or the organizer signs for them. */
export async function signCard(gameId: string, golferId: string): Promise<Result> {
  return guard(async () => {
    const day = await getGameDay(gameId);
    if (!day) return fail("Game not found.");
    const card = day.cards[golferId];
    if (!card) return fail("Scorecard not found.");
    if (golferId !== day.userId && !day.canManage) return fail("Only the golfer or the organizer can sign this card.");
    const { supabase } = await viewer();
    const { error } = await supabase.rpc("sign_scorecard", { p_card: card.id });
    if (error) return fail(error);
    return ok(golferId === day.userId ? "Card signed. The live leaderboard is open to you now." : "Signed for them.");
  }) as Promise<Result>;
}

/** The golfer flags a problem; the card goes back to the scorekeeper with their note. */
export async function flagCard(gameId: string, note: string): Promise<Result> {
  return guard(async () => {
    const day = await getGameDay(gameId);
    if (!day) return fail("Game not found.");
    const card = day.cards[day.userId];
    if (!card) return fail("You don't have a card in this game.");
    const { supabase } = await viewer();
    const { error } = await supabase.rpc("dispute_scorecard", { p_card: card.id, p_note: note });
    if (error) return fail(error);
    return ok("Sent back to your scorekeeper. You'll be asked to sign again once it's fixed.");
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- results

export async function finalizeGame(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "review") return fail("Every playing golfer's card needs to be submitted and signed first.");
    const result = liveCompetition(day);
    if (!result) return fail("There's nothing to finalize.");
    if (!result.reconciliation.balanced) return fail("The money doesn't balance. Nothing was saved. Please report this.");
    const { supabase } = await viewer();
    const { error } = await supabase.rpc("finalize_game", {
      p_game: gameId, p_result: result, p_input_hash: inputFingerprint(day), p_engine_version: ENGINE_VERSION,
    });
    if (error) return fail(error);
    // Record each bet's official result (and settle any play-credit exchange offers). Never blocks finalizing.
    try { await recordExchangeResults(gameId); } catch (e) { console.error("bet results", (e as Error).message); }
    return ok("Results are final.");
  }) as Promise<Result>;
}

export async function resetTestGame(): Promise<Result> {
  const { supabase, club } = await viewer();
  const { data, error } = await supabase.rpc("reset_demo_game", { p_club: club.id });
  if (error) return fail(error);
  redirect(`/games/${data}/manage`);
}

// ---------------------------------------------------------------- money bookkeeping (record only)

/** Organizer marks a golfer's entry fee as paid (or not). */
export async function setEntryPaid(gameId: string, golferId: string, paid: boolean): Promise<Result> {
  return guard(async () => {
    const { supabase } = await viewer();
    const { error } = await supabase.rpc("set_entry_paid", { p_game: gameId, p_user: golferId, p_paid: paid });
    if (error) return fail(error);
    if (paid) {
      const { data: g } = await supabase.from("games").select("game_date").eq("id", gameId).maybeSingle();
      await notify({ kind: "entry_paid", gameId, golferId }, {
        title: "✓ Entry fee received", body: `You're paid up for ${g ? formatGameDate(g.game_date) : "this week's game"}.`, url: `/games/${gameId}`,
      });
    }
    return ok();
  }) as Promise<Result>;
}

/** Organizer marks a golfer's winnings as paid out (or not). */
export async function setPaidOut(gameId: string, golferId: string, paid: boolean): Promise<Result> {
  return guard(async () => {
    const { supabase } = await viewer();
    const { error } = await supabase.rpc("set_paid_out", { p_game: gameId, p_user: golferId, p_paid: paid });
    if (error) return fail(error);
    if (paid) {
      const day = await getGameDay(gameId);
      const won = day?.official?.players.find((p) => p.id === golferId)?.totalWinningsCents ?? 0;
      const u = await getUnits();
      await notify({ kind: "paid_out", gameId, golferId }, {
        title: "💵 You've been paid out",
        body: `${won ? `${u.amount(won)} for ` : "Your winnings for "}${day ? formatGameDate(day.game.game_date) : "the game"}. Check your Venmo.`,
        url: `/games/${gameId}/results`,
      });
    }
    return ok();
  }) as Promise<Result>;
}
