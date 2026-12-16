import { describe, expect, it } from "vitest";
import { clubClock, homeContext, type HomeFacts } from "./context";

const NY = "America/New_York";
// Sunday Dec 20 2026, 9:00 AM in New York
const NOW = new Date("2026-12-20T14:00:00Z");
const base: HomeFacts = {
  timeZone: NY, isAdmin: false, profileIncomplete: false, betOffersWaiting: 0, cardsToSign: 0, activeGames: [], testGame: null,
  nextGame: null, myGroup: null, keeping: [], organizing: [], latestResultsDate: null, myLastPlayedDate: null, registeredUpcoming: 0,
};
const ctx = (f: Partial<HomeFacts>, now = NOW) => homeContext({ ...base, ...f }, now);

describe("club clock", () => {
  it("is the club's date and time, not the server's", () => {
    expect(clubClock(new Date("2026-12-21T04:30:00Z"), NY)).toEqual({ date: "2026-12-20", minutes: 23 * 60 + 30 });
    expect(clubClock(new Date("2026-12-21T04:30:00Z"), "America/Los_Angeles")).toEqual({ date: "2026-12-20", minutes: 20 * 60 + 30 });
  });
});

describe("contexts from authoritative records", () => {
  it("no upcoming games", () => {
    expect(ctx({}).contexts.has("no_upcoming_game")).toBe(true);
  });
  it("registration open, then closing soon when the golfer isn't in", () => {
    expect(ctx({ nextGame: { id: "g", game_date: "2026-12-27", registrationOpen: true, closesAt: "2026-12-26T23:00:00Z", registered: false } }).contexts.has("registration_open")).toBe(true);
    const soon = ctx({ nextGame: { id: "g", game_date: "2026-12-21", registrationOpen: true, closesAt: "2026-12-20T23:00:00Z", registered: false } });
    expect(soon.contexts.has("registration_closing_soon")).toBe(true);
    expect(soon.assessments.next_game.reasons).toEqual(["closing_soon"]);
  });
  it("registered for an upcoming game", () => {
    expect(ctx({ nextGame: { id: "g", game_date: "2026-12-27", registrationOpen: true, closesAt: "2026-12-26T23:00:00Z", registered: true } }).contexts.has("registered")).toBe(true);
  });
  it("groups published, then tee time soon on the day", () => {
    const group = { gameId: "g", game_date: "2026-12-20", name: "Group 2", teeTime: "10:30:00", startHole: 1 };
    const c = ctx({ myGroup: group });
    expect(c.contexts.has("groups_published")).toBe(true);
    expect(c.contexts.has("tee_time_soon")).toBe(true);                       // 9:00, tee at 10:30
    expect(c.contexts.has("game_day")).toBe(true);
    expect(ctx({ myGroup: { ...group, teeTime: "13:30:00" } }).contexts.has("tee_time_soon")).toBe(false);
    expect(ctx({ myGroup: { ...group, game_date: "2026-12-27" } }).contexts.has("tee_time_soon")).toBe(false);
  });
  it("tee time uses the club's clock", () => {
    // 9:00 AM in New York is 6:00 AM in Los Angeles: a 7:30 AM Pacific tee time is soon, a 10:30 one isn't
    const group = { gameId: "g", game_date: "2026-12-20", name: "G", teeTime: "07:30:00", startHole: 1 };
    expect(homeContext({ ...base, timeZone: "America/Los_Angeles", myGroup: group }, NOW).contexts.has("tee_time_soon")).toBe(true);
    expect(homeContext({ ...base, timeZone: "America/Los_Angeles", myGroup: { ...group, teeTime: "10:30:00" } }, NOW).contexts.has("tee_time_soon")).toBe(false);
  });
  it("assigned scorekeeper in an active round, until the group's cards are all in", () => {
    const k = { gameId: "g", groupId: "gr", name: "Group 1", game_date: "2026-12-20", allSubmitted: false };
    const c = ctx({ keeping: [k], activeGames: [{ id: "g", game_date: "2026-12-20" }] });
    expect(c.contexts.has("assigned_scorekeeper")).toBe(true);
    expect(c.permissions.has("scorekeeper")).toBe(true);
    expect(c.keeperGroup?.groupId).toBe("gr");
    expect(ctx({ keeping: [{ ...k, allSubmitted: true }] }).contexts.has("assigned_scorekeeper")).toBe(false);
    expect(ctx({ keeping: [{ ...k, game_date: "2026-12-27" }] }).contexts.has("assigned_scorekeeper")).toBe(false);
  });
  it("active organizer: publish groups on the day, finalize when scoring is done", () => {
    const today = { gameId: "g", game_date: "2026-12-20", state: "registration_closed", groupsPublished: false };
    expect(ctx({ organizing: [today] }).duty).toEqual({ gameId: "g", game_date: "2026-12-20", job: "publish_groups" });
    expect(ctx({ organizing: [{ ...today, groupsPublished: true }] }).duty).toBeNull();
    expect(ctx({ organizing: [{ ...today, state: "pending_finalization", groupsPublished: true }] }).duty?.job).toBe("finalize");
    expect(ctx({ organizing: [{ ...today, game_date: "2026-12-27" }] }).duty).toBeNull();
    expect(ctx({ organizing: [today] }).permissions.has("organizer")).toBe(true);
  });
  it("scorecard awaiting signature, results available, completed round", () => {
    const c = ctx({ cardsToSign: 1, latestResultsDate: "2026-12-19", myLastPlayedDate: "2026-12-19" });
    expect([...c.contexts]).toEqual(expect.arrayContaining(["card_to_sign", "results_available", "completed_round"]));
    expect(ctx({ latestResultsDate: "2026-12-01" }).contexts.has("results_available")).toBe(false);
  });
  it("permissions come from roles and records only", () => {
    expect([...ctx({}).permissions]).toEqual(["member"]);
    expect(ctx({ isAdmin: true }).permissions.has("admin")).toBe(true);
    expect(ctx({ isAdmin: true }).permissions.has("scorekeeper")).toBe(false);
  });
  it("the test game shows for its players and admins", () => {
    expect(ctx({ testGame: { id: "t", mine: false } }).contexts.has("test_game")).toBe(false);
    expect(ctx({ testGame: { id: "t", mine: true } }).contexts.has("test_game")).toBe(true);
    expect(ctx({ testGame: { id: "t", mine: false }, isAdmin: true }).contexts.has("test_game")).toBe(true);
  });
});
