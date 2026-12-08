import { describe, expect, it } from "vitest";
import { diffClubConfig, gameDaysFromSeries, validateClubConfig, type ClubConfig } from "./clubConfig";

const SUN = "11111111-1111-4111-8111-111111111111", FRI = "22222222-2222-4222-8222-222222222222";
const series = [{ id: SUN, label: "Sunday" }, { id: FRI, label: "Friday" }];
const sr: ClubConfig = {
  timeZone: "America/New_York",
  settings: {
    branding: { club_name: "Scotland Run", app_name: "Sunday Game", full_name: "Scotland Run Sunday Game", description: "Sign-ups and payouts." },
    game_days: [{ day: 2, name: "Tuesday Game" }, { day: 5, name: "Friday Game" }, { day: 6, name: "Saturday Game" }, { day: 0, name: "Sunday Game" }],
    main_day: 0,
    features: { bets: true, team_bets: true, vegas: true, season: true },
    season: { rank_by: "winnings" },
  },
};

describe("validateClubConfig", () => {
  it("accepts Scotland Run's settings unchanged", () => {
    const r = validateClubConfig(sr, [SUN, FRI]);
    expect(r).toEqual({ ok: true, config: sr });
  });
  it("tidies text and drops blanks", () => {
    const r = validateClubConfig({ timeZone: "America/Chicago", settings: { branding: { club_name: "  Pine   Valley ", app_name: "" } } }, []);
    expect(r.ok && r.config.settings.branding).toEqual({ club_name: "Pine Valley" });
  });
  it("explains every problem at once", () => {
    const r = validateClubConfig({
      timeZone: "Mars/Olympus",
      settings: { branding: { club_name: " ", motto: "x" }, game_days: [{ day: 7, name: "x" }, { day: 1, name: "A" }, { day: 1, name: "B" }, { day: 3, name: " " }], main_day: 4, features: { vegas: "yes", real_money: true }, season: { rank_by: "birdies" }, payments: {} },
    }, [SUN]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining([
      "Unknown time zone: Mars/Olympus.", "Unknown setting: payments.", "Unknown branding setting: motto.", "The club needs a name.",
      "A game day must be 0 (Sunday) to 6 (Saturday).", "Monday is listed twice.", "Wednesday needs a name.",
      "The main game day must be one of the game days.", "vegas must be on or off.", "Unknown feature: real_money.",
      "Season ranking must be winnings or net.",
    ]));
  });
  it("limits lengths", () => {
    const r = validateClubConfig({ timeZone: "America/New_York", settings: { branding: { club_name: "x".repeat(61) } } }, []);
    expect(r.ok).toBe(false);
  });
});

describe("game days", () => {
  it("accepts any day of the week and sorts Monday first", () => {
    const r = validateClubConfig({ timeZone: "America/Denver", settings: { branding: { club_name: "Pine" }, game_days: [{ day: 0, name: "Sunday Skins" }, { day: 3, name: " Wednesday  Dogfight " }], main_day: 3 } }, []);
    expect(r.ok && r.config.settings.game_days).toEqual([{ day: 3, name: "Wednesday Dogfight" }, { day: 0, name: "Sunday Skins" }]);
  });
  it("reads days from the live records for older settings", () => {
    expect(gameDaysFromSeries([{ id: SUN, day_of_week: 0, name: "Sunday Game" }, { id: FRI, day_of_week: 5, name: "Friday Game" }], SUN))
      .toEqual({ game_days: [{ day: 5, name: "Friday Game" }, { day: 0, name: "Sunday Game" }], main_day: 0 });
  });
});

describe("diffClubConfig", () => {
  it("lists only what changed, in words", () => {
    const draft: ClubConfig = {
      timeZone: "America/Chicago",
      settings: {
        ...sr.settings, main_day: 3, features: { ...sr.settings.features, vegas: false }, branding: { ...sr.settings.branding, club_name: "Scotland Run GC" },
        game_days: [{ day: 3, name: "Hump Day" }, { day: 5, name: "Friday Game" }, { day: 6, name: "Saturday" }, { day: 0, name: "Sunday Game" }],
      },
    };
    expect(diffClubConfig(sr, draft, series)).toEqual([
      { what: "Club name", from: "Scotland Run", to: "Scotland Run GC" },
      { what: "Time zone", from: "Eastern", to: "Central" },
      { what: "Game days", from: "Tue, Fri, Sat, Sun", to: "Wed, Fri, Sat, Sun" },
      { what: "Wednesday (new)", from: "—", to: "Hump Day" },
      { what: "Saturday name", from: "Saturday Game", to: "Saturday" },
      { what: "Main game day", from: "Sunday", to: "Wednesday" },
      { what: "Vegas bets", from: "On", to: "Off" },
    ]);
  });
  it("is empty when nothing changed", () => {
    expect(diffClubConfig(sr, structuredClone(sr), series)).toEqual([]);
  });
});
