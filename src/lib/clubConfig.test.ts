import { describe, expect, it } from "vitest";
import { diffClubConfig, examplePayout, fullRules, gameDaysFromSeries, validateClubConfig, type ClubConfig } from "./clubConfig";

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
    rules: { feeLowNetCents: 2000, feeSkinsCents: 1000, feeTwosCents: 1000, minPlayers: 8, paidFraction: 0.25, payoutLastToFirst: 0.25,
      skinsBasis: "gross", skinsMaxToPar: null, twosParThreesOnly: false, allowancePct: 100, minGolfersPerGroup: 2 },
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

describe("game rules", () => {
  it("refuses rules it can't apply", () => {
    const r = validateClubConfig({ ...sr, settings: { ...sr.settings, rules: { feeLowNetCents: 2050, unitCents: 500, allowancePct: 40, paidFraction: 0.9, skinsMaxToPar: 0 } } }, [SUN]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining([
      "Entry fees are whole dollars from $0 to $1,000.", "Unknown rule: unitCents.", "Handicap allowance must be 50% to 100%.",
      "Places paid must be 5% to 50% of the field.", "Skins either need a birdie or better, or any score can win.",
    ]));
    const zero = validateClubConfig({ ...sr, settings: { ...sr.settings, rules: { feeLowNetCents: 0, feeSkinsCents: 0, feeTwosCents: 0 } } }, [SUN]);
    expect(!zero.ok && zero.errors).toContain("At least one entry fee must be more than $0.");
  });
  it("fills in defaults for rules a club hasn't set", () => {
    expect(fullRules({ feeLowNetCents: 3000 })).toMatchObject({ feeLowNetCents: 3000, feeSkinsCents: 1000, allowancePct: 100, minGolfersPerGroup: 2, skinsMaxToPar: null });
  });
  it("describes rule changes in words", () => {
    const draft: ClubConfig = { ...sr, settings: { ...sr.settings, rules: { ...sr.settings.rules, feeLowNetCents: 2500, allowancePct: 90, skinsMaxToPar: -1, paidFraction: 0.3 } } };
    expect(diffClubConfig(sr, draft, series)).toEqual([
      { what: "Low net entry", from: "$20", to: "$25" },
      { what: "Places paid", from: "25% of the field", to: "30% of the field" },
      { what: "Skins need a birdie", from: "No", to: "Yes" },
      { what: "Handicap allowance", from: "100%", to: "90%" },
    ]);
  });
  it("works out an example payout like the real results do", () => {
    const e = examplePayout(sr.settings.rules, 12);
    expect(e).toMatchObject({ official: true, lowNet: 24000, skins: 12000, twos: 12000 });
    expect(e.places).toHaveLength(3);
    expect(e.places.reduce((a, b) => a + b, 0)).toBe(24000);
    expect(examplePayout(sr.settings.rules, 6).official).toBe(false);
  });
});
