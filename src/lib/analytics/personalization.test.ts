import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ImpressionTimer, TASK_OUTCOMES, TASK_WINDOW_MS, completesTask, isTask } from "./personalization";
import { CLIENT_EVENT_NAMES } from "./registry";
import { cleanProps } from "./queue";

describe("impressions", () => {
  it("counts a component seen at least half for a full second, once", () => {
    const t = new ImpressionTimer();
    expect(t.update("d1:sign_card", 0.6, 0)).toEqual([]);
    expect(t.tick(999)).toEqual([]);
    expect(t.tick(1000)).toEqual(["d1:sign_card"]);
    expect(t.tick(5000)).toEqual([]);
    expect(t.update("d1:sign_card", 1, 6000)).toEqual([]);
    expect(t.tick(9000)).toEqual([]);
  });
  it("a card that scrolls past quickly, or is mostly hidden, is not an impression", () => {
    const t = new ImpressionTimer();
    t.update("a", 0.9, 0);
    t.update("a", 0.1, 600);
    expect(t.tick(2000)).toEqual([]);
    t.update("b", 0.3, 0);
    expect(t.tick(5000)).toEqual([]);
  });
  it("the clock restarts when a card leaves and comes back", () => {
    const t = new ImpressionTimer();
    t.update("a", 0.9, 0);
    t.update("a", 0, 800);
    t.update("a", 0.9, 900);
    expect(t.tick(1800)).toEqual([]);
    expect(t.tick(1900)).toEqual(["a"]);
  });
  it("time in the background doesn't count", () => {
    const t = new ImpressionTimer();
    t.update("a", 1, 0);
    t.hideAll();
    expect(t.tick(5000)).toEqual([]);
  });
  it("a new decision can count the same component again", () => {
    const t = new ImpressionTimer();
    t.update("a", 1, 0);
    expect(t.tick(1000)).toEqual(["a"]);
    t.reset();
    t.update("a", 1, 2000);
    expect(t.tick(3000)).toEqual(["a"]);
  });
});

describe("tasks", () => {
  it("only the matching database outcome completes a task, never a tap", () => {
    expect(completesTask("sign_card", 1000, { event_name: "scorecard_signed", at: 5000 })).toBe(true);
    expect(completesTask("sign_card", 1000, { event_name: "personalization_component_clicked", at: 1100 })).toBe(false);
    expect(completesTask("register", 1000, { event_name: "scorecard_signed", at: 1100 })).toBe(false);
  });
  it("an outcome before the start, or after the window, doesn't count", () => {
    expect(completesTask("register", 1000, { event_name: "game_registration_completed", at: 999 })).toBe(false);
    expect(completesTask("register", 0, { event_name: "game_registration_completed", at: TASK_WINDOW_MS + 1 })).toBe(false);
  });
  it("knows its tasks", () => {
    expect(isTask("enter_scores")).toBe(true);
    expect(isTask("toString")).toBe(false);
    expect(isTask("wager")).toBe(false);
  });
});

/** Event names registered in migrations, by source. */
function migrationEvents(): Map<string, string> {
  const dir = join(__dirname, "../../../supabase/migrations");
  const out = new Map<string, string>();
  for (const f of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, f), "utf8");
    if (!sql.includes("event_registry")) continue;
    for (const m of sql.matchAll(/^\(\s*'([a-z0-9_]+)',\s*'[a-z_]+',\s*'(client|server)'/gm)) out.set(m[1], m[2]);
  }
  return out;
}

describe("app and database agree on events", () => {
  const db = migrationEvents();
  it("every event the app can send is registered in the database as an app event", () => {
    for (const name of CLIENT_EVENT_NAMES) expect([name, db.get(name)]).toEqual([name, "client"]);
  });
  it("every app event the database accepts is one the app knows", () => {
    const fromDb = [...db].filter(([, s]) => s === "client").map(([n]) => n).sort();
    expect(fromDb).toEqual([...CLIENT_EVENT_NAMES].sort());
  });
  it("all 14 personalization events are registered", () => {
    expect([...db.keys()].filter((n) => n.startsWith("personalization_")).length).toBe(14);
  });
  it("personalization property keys survive the privacy filter", () => {
    const props = { decision_id: "d", component: "sign_card", position: 1, reason: "context", score: 72, task: "register", surface: "home" };
    expect(cleanProps(props)).toEqual(props);
  });
  it("task outcomes are real database events", () => {
    for (const names of Object.values(TASK_OUTCOMES)) for (const n of names) expect([n, db.get(n)]).toEqual([n, "server"]);
  });
});
