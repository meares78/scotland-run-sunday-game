import "server-only";
/**
 * The adaptive homepage decision for the signed-in golfer (Member Game adapter, server side).
 *
 * One call to personalization_state decides whether the golfer gets the personalized homepage. If not, or if anything
 * fails or runs slow, the caller renders the standard homepage exactly as it was. When personalized, a few extra
 * reads give the game context; the engine ranks; the decision is logged after the page has been sent.
 */
import { after } from "next/server";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decide } from "@/platform/adaptive/engine";
import { NO_PREFERENCES, type Decision, type DecisionConfig, type Preferences, type RegistryEntry } from "@/platform/adaptive/types";
import { clubClock, homeContext, type HomeContext, type HomeFacts, DEFAULT_CONTEXT_SETTINGS, type ContextSettings } from "./context";

/** If personalization takes longer than this, the standard homepage is shown instead. */
const BUDGET_MS = 700;
const PLAYING = ["registration_closed", "groups_published", "ready_to_play", "in_progress", "scoring_complete", "pending_finalization"];

export type FallbackReason = "off" | "club_off" | "user_off" | "engine_error" | "timeout";
export interface PersonalizationState {
  enabled: boolean;
  reason: FallbackReason | null;
  available: boolean;
  prefs: Preferences;
  config: { version: number; config: DecisionConfig & Partial<ContextSettings> } | null;
  registry: RegistryEntry[];
  last: { decision_id: string; signature: string | null; order: string[]; config_version: number | null; created_at: string; since: string | null;
    selected?: { key: string; position: number; band: string; score: number; reasons: string[] }[] } | null;
}

export type HomeDecision =
  | { personalized: false; reason: FallbackReason }
  | { personalized: true; decision: Decision; ctx: HomeContext; registry: Map<string, RegistryEntry>; facts: HomeFacts; prefs: Preferences };

/** What the homepage already loaded, so it isn't fetched twice. */
export interface HomeInputs {
  supabase: SupabaseClient;
  userId: string;
  clubId: string;
  timeZone: string;
  isAdmin: boolean;
  profileIncomplete: boolean;
  betOffersWaiting: number;
  cardsToSign: number;
  activeGames: { id: string; game_date: string; is_demo: boolean }[];
  testGame: { id: string; mine: boolean } | null;
  nextGame: { id: string; game_date: string; registrationOpen: boolean; registration_closes_at: string; myStatus: string | null } | null;
  registeredUpcoming: number;
  /** Club switches (clubs.settings.features): a component tied to a switched-off feature is never shown. */
  clubFeature: (key: string) => boolean;
}

export async function getState(supabase: SupabaseClient, clubId: string, surface = "home"): Promise<PersonalizationState | null> {
  const { data, error } = await supabase.rpc("personalization_state", { p_club: clubId, p_surface: surface });
  if (error || !data) return null;
  const s = data as Omit<PersonalizationState, "prefs"> & { prefs?: Partial<Preferences> };
  return { ...s, registry: s.registry ?? [], last: s.last ?? null, config: s.config ?? null,
    prefs: { ...NO_PREFERENCES, ...(s.prefs ?? {}), dismissed: (s.prefs?.dismissed ?? {}) as Preferences["dismissed"] } };
}

const withBudget = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);

/** The extra game facts the personalized homepage needs (all from records the golfer can already read). */
async function loadFacts(i: HomeInputs, today: string): Promise<Pick<HomeFacts, "myGroup" | "keeping" | "organizing" | "latestResultsDate" | "myLastPlayedDate">> {
  const sb = i.supabase;
  const [groupRes, keepRes, orgRes, latestRes, playedRes] = await Promise.all([
    sb.from("group_members").select("groups!inner ( id, name, tee_time, start_hole, published, game_id, games!inner ( game_date, state, club_id, is_demo ) )")
      .eq("user_id", i.userId).eq("groups.published", true).eq("groups.games.club_id", i.clubId).eq("groups.games.is_demo", false)
      .gte("groups.games.game_date", today).not("groups.games.state", "in", "(finalized,cancelled)"),
    sb.from("scorekeeper_assignments").select("groups!inner ( id, name, published, game_id, games!inner ( game_date, state, club_id ), scorecards ( status ) )")
      .eq("user_id", i.userId).eq("active", true).eq("groups.published", true).eq("groups.games.club_id", i.clubId)
      .in("groups.games.state", PLAYING).lte("groups.games.game_date", today),
    sb.from("organizer_assignments").select("game_id, games!inner ( game_date, state, club_id, is_demo, groups ( published ) )")
      .eq("user_id", i.userId).eq("active", true).eq("games.club_id", i.clubId).eq("games.is_demo", false)
      .not("games.state", "in", "(finalized,cancelled)"),
    sb.from("games").select("game_date").eq("club_id", i.clubId).eq("state", "finalized").eq("is_demo", false).order("game_date", { ascending: false }).limit(1).maybeSingle(),
    sb.from("participants").select("games!inner ( game_date, state, club_id, is_demo )").eq("user_id", i.userId)
      .eq("games.club_id", i.clubId).eq("games.state", "finalized").eq("games.is_demo", false).limit(200),
  ]);
  for (const r of [groupRes, keepRes, orgRes, latestRes, playedRes]) if (r.error) throw r.error;

  type G = { id: string; name: string; tee_time: string | null; start_hole: number; game_id: string; games: { game_date: string } };
  const groups = (groupRes.data ?? []).map((r) => r.groups as unknown as G).sort((a, b) => a.games.game_date.localeCompare(b.games.game_date));
  const g = groups[0];
  type K = { id: string; name: string; game_id: string; games: { game_date: string }; scorecards: { status: string }[] };
  type O = { game_id: string; games: { game_date: string; state: string; groups: { published: boolean }[] } };
  return {
    myGroup: g ? { gameId: g.game_id, game_date: g.games.game_date, name: g.name, teeTime: g.tee_time, startHole: g.start_hole } : null,
    keeping: (keepRes.data ?? []).map((r) => r.groups as unknown as K).map((k) => ({
      gameId: k.game_id, groupId: k.id, name: k.name, game_date: k.games.game_date,
      allSubmitted: k.scorecards.length > 0 && k.scorecards.every((c) => c.status === "submitted") })),
    organizing: ((orgRes.data ?? []) as unknown as O[]).map((o) => ({
      gameId: o.game_id, game_date: o.games.game_date, state: o.games.state, groupsPublished: o.games.groups.some((x) => x.published) })),
    latestResultsDate: (latestRes.data as { game_date: string } | null)?.game_date ?? null,
    myLastPlayedDate: ((playedRes.data ?? []) as unknown as { games: { game_date: string } }[]).map((p) => p.games.game_date).sort().at(-1) ?? null,
  };
}

export async function homeDecision(i: HomeInputs): Promise<HomeDecision> {
  const t0 = performance.now();
  try {
    const run = async (): Promise<HomeDecision> => {
      const state = await getState(i.supabase, i.clubId);
      if (!state) return { personalized: false, reason: "engine_error" };
      if (!state.enabled || !state.config) return { personalized: false, reason: state.reason ?? "off" };
      const now = new Date();
      const today = clubClock(now, i.timeZone).date;
      const more = await loadFacts(i, today);
      const facts: HomeFacts = {
        timeZone: i.timeZone, isAdmin: i.isAdmin, profileIncomplete: i.profileIncomplete, betOffersWaiting: i.betOffersWaiting,
        cardsToSign: i.cardsToSign, activeGames: i.activeGames.filter((g) => !g.is_demo), testGame: i.testGame,
        nextGame: i.nextGame ? { id: i.nextGame.id, game_date: i.nextGame.game_date, registrationOpen: i.nextGame.registrationOpen,
          closesAt: i.nextGame.registration_closes_at, registered: i.nextGame.myStatus === "registered" } : null,
        registeredUpcoming: i.registeredUpcoming, ...more,
      };
      const settings = { ...DEFAULT_CONTEXT_SETTINGS, ...pick(state.config.config, ["closing_soon_hours", "tee_time_soon_minutes", "recent_result_days"]) };
      const ctx = homeContext(facts, now, settings);
      const decision = decide({
        decisionId: randomUUID(), surface: "home", personalized: true, registry: state.registry, prefs: state.prefs,
        config: state.config.config, configVersion: state.config.version, permissions: ctx.permissions, contexts: ctx.contexts,
        clubFeature: i.clubFeature, assess: (k) => ctx.assessments[k] ?? { factors: {}, reasons: [] },
        profileConfidence: 0, previous: state.last ? { signature: state.last.signature, order: state.last.order ?? [], created_at: state.last.created_at, since: state.last.since } : null, now,
      });
      return { personalized: true, decision, ctx, registry: new Map(state.registry.map((r) => [r.feature_key, r])), facts, prefs: state.prefs };
    };
    const result = await withBudget(run(), BUDGET_MS);
    if (result === "timeout") return { personalized: false, reason: "timeout" };
    if (result.personalized) {
      const d = result.decision;
      const latency = Math.round(performance.now() - t0);
      // logged after the page is on its way: the homepage never waits for it
      after(async () => {
        const { error } = await i.supabase.rpc("personalization_log_decision", { p_club: i.clubId, p: {
          decision_id: d.decisionId, surface: d.surface, signature: d.signature, order: d.order, tags: d.tags, reused: d.reused, since: d.since,
          config_version: d.configVersion, latency_ms: latency,
          selected: d.items.map((x) => ({ key: x.key, position: x.position, band: x.band, score: x.score, reasons: x.reasons })),
        } });
        if (error) console.error("personalization_log_decision", error.message);
      });
    }
    return result;
  } catch (e) {
    console.error("homeDecision", e instanceof Error ? e.message : e);
    return { personalized: false, reason: "engine_error" };
  }
}

function pick<T extends object, K extends string>(o: T, keys: K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const k of keys) { const v = (o as Record<string, unknown>)[k]; if (typeof v === "number") out[k] = v; }
  return out;
}
