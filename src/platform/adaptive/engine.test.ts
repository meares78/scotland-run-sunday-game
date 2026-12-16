import { describe, expect, it } from "vitest";
import { decide, gate, layout, score, signatureOf } from "./engine";
import { NO_PREFERENCES, type Assessment, type DecisionInput, type Preferences, type RegistryEntry } from "./types";

// the same 15 components as migration 54, in its column order
const R = (feature_key: string, kind: "card" | "tile", required_permission: string, club_feature: string | null, eligible_contexts: string[],
  default_priority: number, mandatory: boolean, pinnable: boolean, dismissible: boolean, reorderable: boolean, wagering: boolean, personalized_only: boolean): RegistryEntry =>
  ({ feature_key, display: feature_key, component: feature_key, route: null, kind, surfaces: ["home"], required_permission, club_feature, eligible_contexts,
     default_priority, mandatory, pinnable, dismissible, reorderable, wagering, personalized_only, measure_events: [], active: true });
const REGISTRY: RegistryEntry[] = [
  R("complete_profile", "card", "member", null, ["profile_incomplete"], 100, true, false, false, false, false, false),
  R("bet_offer", "card", "member", "bets", ["bet_offer_waiting"], 98, true, false, false, false, true, false),
  R("sign_card", "card", "member", null, ["card_to_sign"], 96, true, false, false, false, false, false),
  R("enter_scores", "card", "scorekeeper", null, ["assigned_scorekeeper"], 94, true, false, false, false, false, true),
  R("organizer_duty", "card", "organizer", null, ["organizer_responsibility"], 92, true, false, false, false, false, true),
  R("game_day_live", "card", "member", null, ["active_round"], 80, false, true, false, true, false, false),
  R("test_game", "card", "member", null, ["test_game"], 75, false, false, false, true, false, false),
  R("alerts_prompt", "card", "member", null, [], 72, false, false, false, true, false, false),
  R("next_game", "card", "member", null, [], 70, false, true, false, true, false, false),
  R("my_tee_time", "card", "member", null, ["groups_published"], 69, false, true, true, true, false, true),
  R("manage_game", "card", "organizer", null, [], 66, false, true, true, true, false, true),
  R("my_upcoming", "tile", "member", null, [], 40, false, true, true, true, false, false),
  R("bets_tile", "tile", "member", "bets", [], 38, false, true, true, true, true, false),
  R("season_standings", "tile", "member", "season", [], 30, false, true, true, true, false, true),
  R("my_stats", "tile", "member", null, [], 28, false, true, true, true, false, true),
];
const WEIGHTS = { context: 30, historical: 20, recent: 15, role: 15, predicted: 10, daytime: 5, discovery: 5 };

function input(over: Partial<DecisionInput> & { assessments?: Record<string, Assessment> } = {}): DecisionInput {
  const { assessments = {}, ...rest } = over;
  return {
    decisionId: "d1", surface: "home", personalized: true, registry: REGISTRY, prefs: NO_PREFERENCES,
    config: { weights: WEIGHTS, score_bucket: 10, reuse_hours: 12 }, configVersion: 1,
    permissions: new Set(["member"]), contexts: new Set(), clubFeature: () => true,
    assess: (k) => assessments[k] ?? { factors: {}, reasons: [] }, previous: null, now: new Date("2026-12-20T14:00:00Z"),
    ...rest,
  };
}
const prefs = (p: Partial<Preferences>): Preferences => ({ ...NO_PREFERENCES, ...p });

describe("standard experience (personalization off)", () => {
  it("is exactly today's homepage: default order, nothing new, bets tile included", () => {
    const d = decide(input({ personalized: false, contexts: new Set(["card_to_sign", "active_round"]) }));
    expect(d.order).toEqual(["sign_card", "game_day_live", "alerts_prompt", "next_game", "my_upcoming", "bets_tile"]);
    expect(d.items.find((i) => i.key === "sign_card")!.band).toBe("mandatory");
  });
  it("ignores the golfer's pins, order and hidden cards (they apply only when personalized)", () => {
    const d = decide(input({ personalized: false, prefs: prefs({ pinned: ["my_upcoming"], manual_order: ["my_upcoming"], dismissed: { bets_tile: null } }) }));
    expect(d.order).toEqual(["alerts_prompt", "next_game", "my_upcoming", "bets_tile"]);
  });
});

describe("gates", () => {
  it("no component appears without its permission, club feature or context", () => {
    expect(gate(REGISTRY.find((r) => r.feature_key === "manage_game")!, { ...input(), permissions: new Set(["member"]) })).toBe("no_permission");
    expect(gate(REGISTRY.find((r) => r.feature_key === "season_standings")!, { ...input(), clubFeature: () => false })).toBe("club_feature_off");
    expect(gate(REGISTRY.find((r) => r.feature_key === "sign_card")!, input())).toBe("not_relevant_now");
    const d = decide(input({ permissions: new Set(["member"]) }));
    expect(d.order).not.toContain("manage_game");
    expect(d.order).not.toContain("enter_scores");
    expect(d.order).not.toContain("organizer_duty");
  });
  it("pins and the golfer's order can't bring back a component they aren't allowed to see", () => {
    const d = decide(input({ prefs: prefs({ pinned: ["manage_game"], manual_order: ["manage_game"] }) }));
    expect(d.order).not.toContain("manage_game");
    expect(d.left_out).toContainEqual({ key: "manage_game", why: "no_permission" });
  });
});

describe("obligations come first", () => {
  it("an assigned scorekeeper in an active round sees score entry first, whatever they usually do", () => {
    const d = decide(input({
      permissions: new Set(["member", "scorekeeper"]), contexts: new Set(["assigned_scorekeeper", "active_round"]),
      prefs: prefs({ pinned: ["my_stats", "season_standings"], manual_order: ["season_standings", "my_stats"] }),
      profileConfidence: 1,
      assessments: { my_stats: { factors: { historical: 1, recent: 1, predicted: 1 }, reasons: ["you_use_this"] } },
    }));
    expect(d.order[0]).toBe("enter_scores");
    expect(d.items[0].band).toBe("mandatory");
  });
  it("an unsigned scorecard is near the top, after a missing profile and a bet waiting for an answer", () => {
    const d = decide(input({ contexts: new Set(["card_to_sign", "profile_incomplete", "bet_offer_waiting"]) }));
    expect(d.order.slice(0, 3)).toEqual(["complete_profile", "bet_offer", "sign_card"]);
  });
  it("obligations can't be hidden", () => {
    const d = decide(input({ contexts: new Set(["card_to_sign"]), prefs: prefs({ dismissed: { sign_card: null } }) }));
    expect(d.order[0]).toBe("sign_card");
  });
});

describe("the golfer's own choices", () => {
  it("pinned cards stay, right after obligations, in the golfer's order", () => {
    const d = decide(input({ contexts: new Set(["card_to_sign"]), prefs: prefs({ pinned: ["my_stats", "my_upcoming"], manual_order: ["my_upcoming", "my_stats"] }) }));
    expect(d.order.slice(0, 3)).toEqual(["sign_card", "my_upcoming", "my_stats"]);
    expect(d.items[1].band).toBe("pinned");
  });
  it("pins survive any context change", () => {
    for (const ctx of [[], ["active_round"], ["groups_published", "test_game"], ["card_to_sign", "active_round"]]) {
      expect(decide(input({ contexts: new Set(ctx), prefs: prefs({ pinned: ["my_stats"] }) })).order).toContain("my_stats");
    }
  });
  it("the golfer's order beats the ranking", () => {
    const d = decide(input({ contexts: new Set(["active_round"]), prefs: prefs({ manual_order: ["my_stats", "next_game"] }),
      assessments: { game_day_live: { factors: { context: 1, daytime: 1 }, reasons: ["round_underway"] } } }));
    expect(d.order.slice(0, 2)).toEqual(["my_stats", "next_game"]);
  });
  it("hidden cards stay hidden until the date, then come back", () => {
    const now = new Date("2026-12-20T14:00:00Z");
    expect(decide(input({ now, prefs: prefs({ dismissed: { my_stats: "2026-12-21T00:00:00Z" } }) })).order).not.toContain("my_stats");
    expect(decide(input({ now, prefs: prefs({ dismissed: { my_stats: "2026-12-19T00:00:00Z" } }) })).order).toContain("my_stats");
    expect(decide(input({ now, prefs: prefs({ dismissed: { my_stats: null } }) })).order).not.toContain("my_stats");
  });
});

describe("wagering", () => {
  it("bets show only as an obligation or when pinned", () => {
    expect(decide(input()).order).not.toContain("bets_tile");
    expect(decide(input()).left_out).toContainEqual({ key: "bets_tile", why: "wagering_pin_only" });
    expect(decide(input({ prefs: prefs({ pinned: ["bets_tile"] }) })).order).toContain("bets_tile");
    expect(decide(input({ contexts: new Set(["bet_offer_waiting"]) })).order[0]).toBe("bet_offer");
  });
  it("bets never gain score from behavior, role, timing or discovery", () => {
    const all = { context: 0, historical: 1, recent: 1, role: 1, predicted: 1, daytime: 1, discovery: 1 };
    expect(score(all, WEIGHTS, 1, true)).toBe(0);
    expect(score(all, WEIGHTS, 1, false)).toBe(70);
  });
});

describe("ranking", () => {
  it("an organizer and a regular participant get differently ordered homepages for the same game", () => {
    const organizer = decide(input({ permissions: new Set(["member", "organizer"]), contexts: new Set(["groups_published"]),
      assessments: { manage_game: { factors: { role: 1, context: 0.8 }, reasons: ["you_organize"] }, my_tee_time: { factors: { context: 0.7 }, reasons: ["groups_out"] } } }));
    const player = decide(input({ permissions: new Set(["member"]), contexts: new Set(["groups_published"]),
      assessments: { my_tee_time: { factors: { context: 0.7 }, reasons: ["groups_out"] } } }));
    expect(organizer.order.indexOf("manage_game")).toBeLessThan(organizer.order.indexOf("my_tee_time"));
    expect(player.order).not.toContain("manage_game");
    expect(organizer.order).not.toEqual(player.order);
  });
  it("behavior counts only as far as the profile is trusted (none yet)", () => {
    const f = { historical: 1, recent: 1, predicted: 1 };
    expect(score(f, WEIGHTS, 0)).toBe(0);
    expect(score(f, WEIGHTS, 0.5)).toBe(22.5);
  });
  it("factor values outside 0..1 can't inflate a score", () => {
    expect(score({ context: 50 }, WEIGHTS)).toBe(30);
    expect(score({ context: -3, role: Number.NaN }, WEIGHTS)).toBe(0);
  });
});

describe("stability", () => {
  const base = { contexts: new Set(["groups_published"]), assessments: {
    my_tee_time: { factors: { context: 0.7 }, reasons: [] }, next_game: { factors: { context: 0.6 }, reasons: [] } } };
  it("an unchanged situation keeps the last order", () => {
    const first = decide(input(base));
    const again = decide(input({ ...base, previous: { signature: first.signature, order: ["my_stats", ...first.order.filter((k) => k !== "my_stats")], created_at: "2026-12-20T13:00:00Z" },
      assessments: { ...base.assessments, my_tee_time: { factors: { context: 1 }, reasons: [] } } }));
    expect(again.reused).toBe(true);
    expect(again.order[0]).toBe("my_stats");
  });
  it("a changed situation re-ranks", () => {
    const first = decide(input(base));
    const later = decide(input({ contexts: new Set(["groups_published", "active_round"]), previous: { signature: first.signature, order: first.order, created_at: "2026-12-20T13:00:00Z" },
      assessments: { game_day_live: { factors: { context: 1, daytime: 1 }, reasons: [] } } }));
    expect(later.reused).toBe(false);
    expect(later.order[0]).toBe("game_day_live");
  });
  it("small score differences don't swap cards that were already in order", () => {
    const prev = { signature: "other", order: ["next_game", "my_tee_time"], created_at: "2026-12-20T13:00:00Z" };
    const d = decide(input({ ...base, previous: prev, assessments: {
      my_tee_time: { factors: { context: 0.75 }, reasons: [] }, next_game: { factors: { context: 0.7 }, reasons: [] } } }));
    expect(d.order.indexOf("next_game")).toBeLessThan(d.order.indexOf("my_tee_time"));
  });
  it("right after a decision the order holds even though the situation changed (no jumping while on screen)", () => {
    const first = decide(input(base));
    const d = decide(input({ contexts: new Set(["groups_published", "active_round"]), config: { weights: WEIGHTS, score_bucket: 10, reuse_hours: 12, hold_minutes: 3 },
      previous: { signature: first.signature, order: ["my_stats", "next_game"], created_at: "2026-12-20T13:58:30Z" },
      assessments: { game_day_live: { factors: { context: 1, daytime: 1 }, reasons: [] } } }));
    expect(d.reused).toBe(true);
    expect(d.order.slice(0, 2)).toEqual(["my_stats", "next_game"]);
    expect(d.order).toContain("game_day_live");                     // new cards still appear, after the held ones
  });
  it("repeated views can't hold one order forever: the hold ends five windows after the order was set up", () => {
    const first = decide(input(base));
    const d = decide(input({ contexts: new Set(["groups_published", "active_round"]), config: { weights: WEIGHTS, score_bucket: 10, reuse_hours: 12, hold_minutes: 3 },
      previous: { signature: first.signature, order: ["my_stats"], created_at: "2026-12-20T13:59:00Z", since: "2026-12-20T13:40:00Z" },
      assessments: { game_day_live: { factors: { context: 1, daytime: 1 }, reasons: [] } } }));
    expect(d.reused).toBe(false);
    expect(d.order[0]).toBe("game_day_live");
  });
  it("an old order isn't reused after the reuse window", () => {
    const first = decide(input(base));
    const d = decide(input({ ...base, previous: { signature: first.signature, order: ["my_stats"], created_at: "2026-12-19T00:00:00Z" } }));
    expect(d.reused).toBe(false);
  });
  it("the signature changes with context, eligibility, preferences and configuration", () => {
    const s = (o: Partial<Parameters<typeof signatureOf>[0]>) => signatureOf({ eligible: ["a"], contexts: ["x"], prefsUpdatedAt: "t", configVersion: 1, ...o });
    expect(s({})).toBe(s({}));
    for (const o of [{ eligible: ["b"] }, { contexts: ["y"] }, { prefsUpdatedAt: "u" }, { configVersion: 2 }]) expect(s(o)).not.toBe(s({}));
  });
});

describe("layout", () => {
  it("puts consecutive tiles side by side", () => {
    const t = (k: string) => ({ k, kind: "tile" as const }), c = (k: string) => ({ k, kind: "card" as const });
    expect(layout([c("a"), t("b"), t("c"), c("d"), t("e")])).toEqual([c("a"), [t("b"), t("c")], c("d"), [t("e")]]);
  });
});

import { explain } from "./explain";
describe("explanations", () => {
  it("uses the app's words first, then the engine's, and always says something", () => {
    expect(explain(["tee_time_soon"], { tee_time_soon: "Your tee time is soon." })).toBe("Your tee time is soon.");
    expect(explain(["pinned", "tee_time_soon"], {})).toBe("You pinned this.");
    expect(explain(["unknown_code"], {})).toBe("Its usual place.");
  });
});
