"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getGameDay } from "@/lib/gameDay";
import { buildSnapshot, ENGINE_VERSION, groupSizes, inputFingerprint, liveCompetition, phase } from "@/lib/gameModel";
import { parseHandicapIndex } from "@/engine/handicap";

export type Result = { ok: true; message?: string } | { ok: false; error: string };

async function viewer() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) throw new Error("Please sign in again.");
  return { supabase, userId };
}

const fail = (e: { message: string } | string): Result => ({
  ok: false,
  error: typeof e === "string" ? e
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
    return fail(e as Error);
  }
}

// ---------------------------------------------------------------- field

export async function closeSignups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (day.game.state !== "registration_open") return fail("Sign-ups are already closed.");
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
      const snap = buildSnapshot(index, tee, day.holes);
      rows.push({ game_id: gameId, user_id: e.userId, ...snap, allowance_pct: 100, confirmed_by: me, confirmed_at: new Date().toISOString() });
    }
    if (rows.length === 0) return fail("No golfers to save.");
    const { error } = await supabase.from("handicap_snapshots").upsert(rows, { onConflict: "game_id,user_id" });
    if (error) return fail(error);
    return ok(`Handicaps saved for ${rows.length} golfers.`);
  }) as Promise<Result>;
}

// ---------------------------------------------------------------- groups

export async function makeGroups(gameId: string): Promise<Result> {
  return guard(async () => {
    const day = await managed(gameId);
    if (phase(day) !== "setup") return fail("Groups are already out.");
    const players = day.field.filter((f) => f.status === "active").map((f) => f.golfer.id);
    if (players.length === 0) return fail("No one is in the field.");
    for (let i = players.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [players[i], players[j]] = [players[j], players[i]];
    }
    const { supabase, userId: me } = await viewer();
    const { error: delErr } = await supabase.from("groups").delete().eq("game_id", gameId);
    if (delErr) return fail(delErr);
    let k = 0;
    const sizes = groupSizes(players.length);
    for (let gi = 0; gi < sizes.length; gi++) {
      const { data: g, error } = await supabase.from("groups")
        .insert({ game_id: gameId, name: `Group ${gi + 1}`, position: gi + 1, start_hole: 1 })
        .select("id").single();
      if (error) return fail(error);
      const members = players.slice(k, k + sizes[gi]);
      k += sizes[gi];
      const { error: mErr } = await supabase.from("group_members")
        .insert(members.map((u, pos) => ({ group_id: g.id, game_id: gameId, user_id: u, position: pos })));
      if (mErr) return fail(mErr);
      // The organizer keeps score for their own group by default; otherwise the first golfer listed.
      const keeper = members.includes(me) ? me : members[0];
      const { error: kErr } = await supabase.from("scorekeeper_assignments").insert({ group_id: g.id, user_id: keeper });
      if (kErr) return fail(kErr);
    }
    return ok(`${sizes.length} groups made. Move golfers around if you like, then publish.`);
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
    if (from && from.scorekeeperId === userId) {
      await setKeeper(from.id, from.members.find((m) => m !== userId) ?? null);
    }
    if (!target.scorekeeperId) await setKeeper(toGroupId, userId);
    return ok();
  }) as Promise<Result>;
}

async function setKeeper(groupId: string, userId: string | null) {
  const { supabase } = await viewer();
  const { error } = await supabase.from("scorekeeper_assignments")
    .update({ active: false, ended_at: new Date().toISOString() }).eq("group_id", groupId).eq("active", true);
  if (error) throw error;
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
      return fail(`Every hole needs a score first (still missing for ${names}). If someone stopped playing, ask the organizer to mark them DNF.`);
    }
    const { supabase, userId } = await viewer();
    const ids = group.members.map((u) => day.cards[u]?.id).filter(Boolean) as string[];
    const { error } = await supabase.from("scorecards")
      .update({ status: "submitted", submitted_at: new Date().toISOString(), submitted_by: userId })
      .in("id", ids).eq("status", "in_progress");
    if (error) return fail(error);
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
    return ok("Results are final.");
  }) as Promise<Result>;
}

export async function resetTestGame(): Promise<Result> {
  const { supabase } = await viewer();
  const { data, error } = await supabase.rpc("reset_demo_game");
  if (error) return fail(error);
  redirect(`/games/${data}/manage`);
}
