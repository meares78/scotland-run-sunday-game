import { describe, expect, it } from "vitest";
import { activeIncrement, nextSession, SESSION_TIMEOUT_MS } from "./session";
import { acknowledge, backoffMs, cleanProps, enqueue, MAX_QUEUE, nextBatch, type QueuedEvent } from "./queue";
import { groupMessage, loginFailureReason, screenNameFor } from "./registry";
import { deviceFromUserAgent } from "./device";

const ev = (i: number): QueuedEvent => ({ event_id: `id-${i}`, event_name: "screen_viewed", event_ts: new Date(i).toISOString() });

describe("sessions", () => {
  let n = 0; const id = () => `s${++n}`;
  it("starts a session, keeps it while active, starts a new one after 30 idle minutes", () => {
    const a = nextSession(null, 1000, id);
    expect(a.isNew).toBe(true);
    const b = nextSession(a.session, 1000 + SESSION_TIMEOUT_MS - 1, id);
    expect(b.isNew).toBe(false);
    expect(b.session.id).toBe(a.session.id);
    const c = nextSession(b.session, b.session.lastAt + SESSION_TIMEOUT_MS, id);
    expect(c.isNew).toBe(true);
    expect(c.session.id).not.toBe(a.session.id);
  });
  it("a clock that jumps backwards starts a fresh session rather than stretching one", () => {
    const a = nextSession(null, 10_000_000, id);
    expect(nextSession(a.session, 1000, id).isNew).toBe(true);
  });
});

describe("active time", () => {
  it("counts only while visible and recently touched", () => {
    expect(activeIncrement(true, 10_000, 9_000, 5000)).toBe(5000);
    expect(activeIncrement(false, 10_000, 9_000, 5000)).toBe(0);
    expect(activeIncrement(true, 100_000, 9_000, 5000)).toBe(0);
  });
  it("a phone left open for a four-hour round adds about a minute per touch, not four hours", () => {
    let total = 0;
    const touches = [0, 15 * 60_000, 30 * 60_000];          // three touches in the first half hour
    for (let t = 0; t < 4 * 3600_000; t += 5000) {
      const last = Math.max(...touches.filter((x) => x <= t));
      total += activeIncrement(true, t, last, 5000);
    }
    expect(total).toBeLessThanOrEqual(3 * 60_000);
  });
});

describe("queue", () => {
  it("keeps the same event id across retries and removes only what was confirmed", () => {
    let q: QueuedEvent[] = [];
    for (let i = 0; i < 30; i++) q = enqueue(q, ev(i));
    const batch = nextBatch(q);
    expect(batch[0].event_id).toBe("id-0");
    q = enqueue(q, ev(99));                                // arrives while the batch is in flight
    q = acknowledge(q, batch);
    expect(q.map((e) => e.event_id)).toEqual([...Array.from({ length: 5 }, (_, i) => `id-${25 + i}`), "id-99"]);
  });
  it("drops the oldest when the phone has been offline a long time", () => {
    let q: QueuedEvent[] = [];
    for (let i = 0; i < MAX_QUEUE + 10; i++) q = enqueue(q, ev(i));
    expect(q.length).toBe(MAX_QUEUE);
    expect(q[0].event_id).toBe("id-10");
  });
  it("backs off 2s, 4s, 8s ... up to 5 minutes", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([2000, 4000, 8000]);
    expect(backoffMs(20)).toBe(300_000);
  });
  it("properties: plain and short, nothing personal", () => {
    expect(cleanProps({ tab: "net", email: "a@b.c", playerName: "Bob", n: 3.7, ok: true, obj: { a: 1 }, long: "x".repeat(300) }))
      .toEqual({ tab: "net", n: 4, ok: true, long: "x".repeat(200) });
  });
});

describe("registry", () => {
  it("names screens without ids", () => {
    expect(screenNameFor("/games/123e4567-e89b-12d3-a456-426614174000/score/abc")).toBe("score_entry");
    expect(screenNameFor("/games/x/results/")).toBe("game_results");
    expect(screenNameFor("/")).toBe("home");
    expect(screenNameFor("/nowhere")).toBe("other");
  });
  it("groups error messages so one bug counts once", () => {
    expect(groupMessage("Cannot read 'x' of undefined at 123")).toBe(groupMessage("Cannot read 'y' of undefined at 456"));
    expect(groupMessage("failed for bob@x.com")).not.toContain("bob");
  });
  it("sign-in failures are categories, never the message", () => {
    expect(loginFailureReason("Invalid login credentials")).toBe("invalid_credentials");
    expect(loginFailureReason("Email not confirmed")).toBe("unconfirmed");
  });
  it("device from user agent", () => {
    expect(deviceFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Safari/604.1"))
      .toMatchObject({ os: "iOS", browser: "Safari", device_category: "mobile" });
    expect(deviceFromUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36")).toMatchObject({ os: "Windows", browser: "Chrome", device_category: "desktop" });
  });
});
