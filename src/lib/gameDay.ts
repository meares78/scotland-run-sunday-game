import "server-only";
import { getViewer, type GameState, closeUnplayedGames } from "@/lib/data";
import { hasFeature } from "@/lib/club";
import type { CompetitionResult } from "@/engine/competition";
import { rulesFromConfig, teeLabel, type Card, type GameDay, type Golfer, type GroupInfo, type Snapshot, type Tee } from "@/lib/gameModel";
import { dbFail } from "@/lib/dbError";
import type { HoleOption } from "@/lib/courseEdit";

const GOLFER = "id, first_name, last_name, email, venmo_handle, handicap_index, preferred_tee_name, is_guest";

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null ? null : Number(v));
const golfer = (p: Row): Golfer => ({ ...(p as unknown as Golfer), handicap_index: num(p.handicap_index) });

/** Everything about one game needed for setup, scoring and results. */
export async function getGameDay(gameId: string): Promise<GameDay | null> {
  const { supabase, userId, isAdmin, club } = await getViewer();
  const { data: game, error } = await supabase
    .from("games")
    .select("id, game_date, state, is_demo, registration_closes_at, finalized_at, course_version_id, hole_choices, course_versions ( hole_options ), format, format_chosen, label, tee_time, game_series ( short_name, day_of_week ), rule_sets ( config, name, format_key )")
    .eq("id", gameId)
    .eq("club_id", club.id)
    .maybeSingle();
  if (error) dbFail(error);
  if (!game) return null;

  const [holes, tees, org, regs, parts, snaps, groups, cards, results, marks, teeSi, side] = await Promise.all([
    supabase.rpc("game_holes", { p_games: [game.id] }),
    supabase.from("tee_sets").select("id, name, gender, course_rating, slope, par, sort_order").eq("course_version_id", game.course_version_id).order("sort_order"),
    supabase.from("organizer_assignments").select(`user_id, profiles!organizer_assignments_user_id_fkey ( ${GOLFER} )`).eq("game_id", gameId).eq("active", true).maybeSingle(),
    supabase.from("registrations").select(`user_id, has_own_group, group_note, profiles!registrations_user_id_fkey ( ${GOLFER} )`).eq("game_id", gameId).eq("status", "registered"),
    supabase.from("participants").select(`status, profiles!participants_user_id_fkey ( ${GOLFER} )`).eq("game_id", gameId),
    supabase.from("handicap_snapshots").select("user_id, tee_set_id, handicap_index, course_handicap, playing_handicap, strokes").eq("game_id", gameId),
    supabase.from("groups").select("id, name, position, tee_time, start_hole, published, group_members ( user_id, position, team ), scorekeeper_assignments ( user_id, active )").eq("game_id", gameId).order("position"),
    supabase.from("scorecards").select("id, user_id, group_id, status, signed_at, signed_by, dispute_note, hole_scores ( hole_number, gross, version )").eq("game_id", gameId),
    supabase.from("result_runs").select("result").eq("game_id", gameId).eq("official", true).is("retired_at", null).maybeSingle(),
    supabase.from("payment_marks").select("user_id, entry_paid_at, paid_out_at").eq("game_id", gameId),
    supabase.from("tee_hole_stroke_indexes").select("tee_set_id, hole_number, stroke_index, tee_sets!inner ( course_version_id )").eq("tee_sets.course_version_id", game.course_version_id),
    supabase.from("side_rounds").select(`id, user_id, tee_set_id, playing_handicap, strokes, side_hole_scores ( hole_number, gross ), profiles!side_rounds_user_id_fkey ( ${GOLFER} )`).eq("game_id", gameId).eq("status", "playing"),
  ]);
  for (const r of [holes, tees, org, regs, parts, snaps, groups, cards, results, marks, teeSi, side]) if (r.error) dbFail(r.error);
  const siByTee = new Map<string, number[]>();
  for (const x of teeSi.data ?? []) {
    const arr = siByTee.get(x.tee_set_id) ?? Array(18).fill(0);
    arr[x.hole_number - 1] = x.stroke_index;
    siByTee.set(x.tee_set_id, arr);
  }

  const byName = (a: Golfer, b: Golfer) => (a.last_name || a.email).localeCompare(b.last_name || b.email) || a.first_name.localeCompare(b.first_name);
  const teeList: Tee[] = (tees.data ?? []).map((t) => ({
    id: t.id, name: t.name, gender: t.gender, courseRating: Number(t.course_rating), slope: t.slope, par: t.par, label: teeLabel(t),
    strokeIndexes: siByTee.get(t.id)?.every((n) => n > 0) ? siByTee.get(t.id) : null,
  }));
  const organizer = org.data?.profiles ? golfer(org.data.profiles as unknown as Row) : null;

  const snapshots: Record<string, Snapshot> = {};
  for (const s of snaps.data ?? []) {
    snapshots[s.user_id] = {
      tee_set_id: s.tee_set_id, handicap_index: Number(s.handicap_index), course_handicap: s.course_handicap,
      playing_handicap: s.playing_handicap, strokes: s.strokes,
    };
  }

  const groupList: GroupInfo[] = (groups.data ?? []).map((g) => ({
    id: g.id, name: g.name, position: g.position, tee_time: g.tee_time, start_hole: g.start_hole, published: g.published,
    members: [...(g.group_members ?? [])].sort((a, b) => a.position - b.position).map((m) => m.user_id),
    teams: Object.fromEntries((g.group_members ?? []).map((m) => [m.user_id, (m as { team?: number | null }).team ?? null])),
    scorekeeperId: (g.scorekeeper_assignments ?? []).find((k) => k.active)?.user_id ?? null,
  }));

  const cardMap: Record<string, Card> = {};
  for (const c of cards.data ?? []) {
    const scores: Card["scores"] = Array(18).fill(null);
    for (const h of c.hole_scores ?? []) scores[h.hole_number - 1] = { gross: h.gross, version: h.version };
    cardMap[c.user_id] = { id: c.id, group_id: c.group_id, status: c.status, scores, signedAt: c.signed_at, signedBy: c.signed_by, disputeNote: c.dispute_note };
  }

  const rules = rulesFromConfig((game.rule_sets as unknown as { config: Row } | null)?.config as never);

  const canManage = isAdmin || organizer?.id === userId;
  const mine = cardMap[userId];
  // the club's live leaderboard switch: everyone sees every group while the round is on
  const canSeeAll = canManage || game.state === "finalized" || hasFeature(club, "live_scoring") || Boolean(mine && mine.status === "submitted" && mine.signedAt);

  return {
    game: {
      id: game.id, game_date: game.game_date, state: game.state as GameState, is_demo: game.is_demo,
      registration_closes_at: game.registration_closes_at, finalized_at: game.finalized_at,
      format: game.format, seriesShort: (game.game_series as unknown as { short_name: string } | null)?.short_name ?? "Sunday",
      label: (game.label as string | null) ?? null, teeTime: game.tee_time ? String(game.tee_time).slice(0, 5) : null,
      formatKey: game.format === "sunday_game" ? (game.rule_sets as unknown as { format_key: string } | null)?.format_key ?? null : null,
      formatName: game.format === "sunday_game" ? (game.rule_sets as unknown as { name: string } | null)?.name ?? null : null,
      formatChosen: Boolean(game.format_chosen),
      holeOptions: ((game.course_versions as unknown as { hole_options: HoleOption[] } | null)?.hole_options ?? []),
      holeChoices: (game.hole_choices ?? {}) as Record<string, string>,
      dayOfWeek: (game.game_series as unknown as { day_of_week: number } | null)?.day_of_week ?? 0,
    },
    userId,
    isAdmin,
    canManage,
    canSeeAll,
    organizer,
    rules,
    holes: ((holes.data ?? []) as { hole_number: number; par: number; stroke_index: number }[]).map((h) => ({ number: h.hole_number, par: h.par, strokeIndex: h.stroke_index })),
    tees: teeList,
    registered: (regs.data ?? []).map((r) => ({ ...golfer(r.profiles as unknown as Row), ownGroup: r.has_own_group, groupNote: r.group_note })).sort(byName),
    field: (parts.data ?? []).map((p) => {
      const g = golfer(p.profiles as unknown as Row);
      const reg = (regs.data ?? []).find((r) => r.user_id === g.id);
      return { golfer: g, status: p.status, ownGroup: reg?.has_own_group ?? false, groupNote: reg?.group_note ?? null };
    }).sort((a, b) => byName(a.golfer, b.golfer)),
    snapshots,
    groups: groupList,
    cards: cardMap,
    official: (results.data?.result as CompetitionResult | undefined) ?? null,
    payments: Object.fromEntries((marks.data ?? []).map((m) => [m.user_id, { entryPaid: Boolean(m.entry_paid_at), paidOut: Boolean(m.paid_out_at) }])),
    outside: (side.data ?? []).map((r) => {
      const scores: (number | null)[] = Array(18).fill(null);
      for (const h of r.side_hole_scores ?? []) scores[h.hole_number - 1] = h.gross;
      return { ...golfer(r.profiles as unknown as Row), roundId: r.id, teeId: r.tee_set_id, playingHandicap: r.playing_handicap, strokes: r.strokes, scores };
    }).sort(byName),
  };
}

/** All golfers, for adding someone to the field. */
export async function getAllGolfers(): Promise<Golfer[]> {
  const { supabase, club } = await getViewer();
  const { data, error } = await supabase.from("profiles").select(`${GOLFER}, club_members!club_members_user_id_fkey!inner ( club_id )`)
    .eq("club_members.club_id", club.id).eq("is_demo", false).order("last_name");
  if (error) dbFail(error);
  return (data ?? []).map((p) => golfer(p as unknown as Row));
}

/** Games the viewer is playing in or running that are underway (field locked, not yet final). Test game included. */
export async function getActiveGameIds(): Promise<{ id: string; game_date: string; is_demo: boolean; state: GameState; label: string | null; tee_time: string | null }[]> {
  const { supabase, userId, isAdmin, club } = await getViewer();
  await closeUnplayedGames();
  const { data, error } = await supabase
    .from("games")
    .select("id, game_date, is_demo, state, label, tee_time, participants ( user_id ), organizer_assignments ( user_id, active )")
    .eq("club_id", club.id)
    .in("state", ["registration_closed", "groups_published", "ready_to_play", "in_progress", "scoring_complete", "pending_finalization"])
    .order("is_demo")
    .order("game_date")
    .order("tee_time", { nullsFirst: true });
  if (error) dbFail(error);
  return (data ?? [])
    .filter((g) => isAdmin || g.participants.some((p) => p.user_id === userId) || g.organizer_assignments.some((o) => o.active && o.user_id === userId))
    .map(({ id, game_date, is_demo, state, label, tee_time }) => ({ id, game_date, is_demo, state: state as GameState, label, tee_time }));
}

/** The current test game, if any. */
export async function getDemoGame(): Promise<{ id: string; game_date: string; state: GameState; mine: boolean } | null> {
  const { supabase, userId, club } = await getViewer();
  const { data } = await supabase
    .from("games")
    .select("id, game_date, state, registrations ( user_id, status )")
    .eq("club_id", club.id)
    .eq("is_demo", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return {
    id: data.id, game_date: data.game_date, state: data.state as GameState,
    mine: data.registrations.some((r) => r.user_id === userId && r.status === "registered"),
  };
}

/** Official results for every finalized game the viewer played, newest first. Test games excluded. */
export async function getMyHistory() {
  const { supabase, userId, club } = await getViewer();
  const { data, error } = await supabase
    .from("result_runs")
    .select("result, games!inner ( id, game_date, is_demo, participants!inner ( user_id ) )")
    .eq("club_id", club.id)
    .eq("official", true)
    .is("retired_at", null)
    .eq("games.is_demo", false)
    .eq("games.participants.user_id", userId);
  if (error) dbFail(error);
  return (data ?? [])
    .map((r) => {
      const g = r.games as unknown as { id: string; game_date: string };
      const res = r.result as CompetitionResult;
      return { gameId: g.id, game_date: g.game_date, result: res, me: res.players.find((p) => p.id === userId) ?? null };
    })
    .sort((a, b) => b.game_date.localeCompare(a.game_date));
}

/** Cards waiting for the viewer's signature, in games not yet final. */
export async function getCardsToSign(): Promise<{ gameId: string; game_date: string; is_demo: boolean }[]> {
  const { supabase, userId } = await getViewer();
  const { data, error } = await supabase
    .from("scorecards")
    .select("game_id, games!inner ( game_date, is_demo, state )")
    .eq("user_id", userId)
    .eq("status", "submitted")
    .is("signed_at", null)
    .neq("games.state", "finalized");
  if (error) dbFail(error);
  return (data ?? []).map((c) => {
    const g = c.games as unknown as { game_date: string; is_demo: boolean };
    return { gameId: c.game_id, game_date: g.game_date, is_demo: g.is_demo };
  });
}
