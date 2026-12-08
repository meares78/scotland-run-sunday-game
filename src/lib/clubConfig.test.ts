import { describe, expect, it } from "vitest";
import { diffClubConfig, validateClubConfig, type ClubConfig } from "./clubConfig";

const SUN = "11111111-1111-4111-8111-111111111111", FRI = "22222222-2222-4222-8222-222222222222";
const series = [{ id: SUN, label: "Sunday" }, { id: FRI, label: "Friday" }];
const sr: ClubConfig = {
  timeZone: "America/New_York",
  settings: {
    branding: { club_name: "Scotland Run", app_name: "Sunday Game", full_name: "Scotland Run Sunday Game", description: "Sign-ups and payouts." },
    primary_series_id: SUN,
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
      settings: { branding: { club_name: " ", motto: "x" }, primary_series_id: "nope", features: { vegas: "yes", real_money: true }, season: { rank_by: "birdies" }, payments: {} },
    }, [SUN]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining([
      "Unknown time zone: Mars/Olympus.", "Unknown setting: payments.", "Unknown branding setting: motto.", "The club needs a name.",
      "The main game day must be one of this club's days.", "vegas must be on or off.", "Unknown feature: real_money.",
      "Season ranking must be winnings or net.",
    ]));
  });
  it("limits lengths", () => {
    const r = validateClubConfig({ timeZone: "America/New_York", settings: { branding: { club_name: "x".repeat(61) } } }, []);
    expect(r.ok).toBe(false);
  });
});

describe("diffClubConfig", () => {
  it("lists only what changed, in words", () => {
    const draft: ClubConfig = {
      timeZone: "America/Chicago",
      settings: { ...sr.settings, primary_series_id: FRI, features: { ...sr.settings.features, vegas: false }, branding: { ...sr.settings.branding, club_name: "Scotland Run GC" } },
    };
    expect(diffClubConfig(sr, draft, series)).toEqual([
      { what: "Club name", from: "Scotland Run", to: "Scotland Run GC" },
      { what: "Time zone", from: "Eastern", to: "Central" },
      { what: "Main game day", from: "Sunday", to: "Friday" },
      { what: "Vegas bets", from: "On", to: "Off" },
    ]);
  });
  it("is empty when nothing changed", () => {
    expect(diffClubConfig(sr, structuredClone(sr), series)).toEqual([]);
  });
});
