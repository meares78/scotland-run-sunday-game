import { describe, expect, it } from "vitest";
import { closeFromOffset, closeLabel, diffClubConfig, examplePayout, fullRules, gameDaysFromSeries, validateClubConfig, type ClubConfig } from "./clubConfig";

const SUN = "11111111-1111-4111-8111-111111111111", FRI = "22222222-2222-4222-8222-222222222222";
const series = [{ id: SUN, label: "Sunday" }, { id: FRI, label: "Friday" }];
const sr: ClubConfig = {
  timeZone: "America/New_York",
  settings: {
    branding: { club_name: "Scotland Run", app_name: "Sunday Game", full_name: "Scotland Run Sunday Game", description: "Sign-ups and payouts." },
    game_days: [{ day: 2, name: "Tuesday Game", format: null }, { day: 5, name: "Friday Game", format: null }, { day: 6, name: "Saturday Game", format: null }, { day: 0, name: "Sunday Game", format: "sunday-game" }],
    main_day: 0,
    features: { bets: true, team_bets: true, vegas: true, season: true },
    season: { rank_by: "winnings" },
    formats: [{ key: "sunday-game", name: "Sunday Game", rules: { format: { kind: "stroke" }, feeLowNetCents: 2000, feeSkinsCents: 1000, feeTwosCents: 1000, minPlayers: 8,
      paidFraction: 0.25, payoutLastToFirst: 0.25, skinsBasis: "gross", skinsMaxToPar: null, twosParThreesOnly: false, allowancePct: 100, minGolfersPerGroup: 2 } }],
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
        game_days: [{ day: 3, name: "Hump Day", format: null }, { day: 5, name: "Friday Game", format: null }, { day: 6, name: "Saturday", format: null }, { day: 0, name: "Sunday Game", format: "sunday-game" }],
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
    const bad = (rules: object) => ({ ...sr, settings: { ...sr.settings, formats: [{ key: "sunday-game", name: "Sunday Game", rules }] } });
    const r = validateClubConfig(bad({ feeLowNetCents: 2050, unitCents: 500, allowancePct: 40, paidFraction: 0.9, skinsMaxToPar: 0 }), [SUN]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(expect.arrayContaining([
      "Entry fees are whole amounts from 0 to 1,000.", "Unknown rule: unitCents.", "Handicap allowance must be 50% to 100%.",
      "Places paid must be 5% to 50% of the field.", "Skins either need a birdie or better, or any score can win.",
    ]));
    const zero = validateClubConfig(bad({ feeLowNetCents: 0, feeSkinsCents: 0, feeTwosCents: 0 }), [SUN]);
    expect(!zero.ok && zero.errors).toContain("At least one entry fee must be more than 0.");
    const gross = validateClubConfig(bad({ format: { kind: "stableford", basis: "net" }, feeLowGrossCents: 1000 }), [SUN]);
    expect(!gross.ok && gross.errors).toContain("A low gross pot goes with low net only.");
    const balls = validateClubConfig(bad({ format: { kind: "better_ball", teamSize: 2, ballsCount: 3, basis: "net" } }), [SUN]);
    expect(!balls.ok && balls.errors).toContain("Balls that count must be 1 to the team size.");
  });
  it("fills in defaults for rules a club hasn't set", () => {
    expect(fullRules({ feeLowNetCents: 3000 })).toMatchObject({ feeLowNetCents: 3000, feeSkinsCents: 1000, allowancePct: 100, minGolfersPerGroup: 2, skinsMaxToPar: null });
  });
  it("describes rule changes in words", () => {
    const sun = sr.settings.formats![0];
    const draft: ClubConfig = { ...sr, settings: { ...sr.settings,
      game_days: sr.settings.game_days!.map((d) => (d.day === 6 ? { ...d, format: "sat" } : d)),
      formats: [{ ...sun, rules: { ...sun.rules, feeLowNetCents: 2500, allowancePct: 90, skinsMaxToPar: -1, paidFraction: 0.3 } },
        { key: "sat", name: "Saturday Stableford", rules: { format: { kind: "stableford", basis: "net" }, feeTwosCents: 0 } }] } };
    expect(diffClubConfig(sr, draft, series)).toEqual([
      { what: "Saturday format", from: "Its own game (not in the app)", to: "Saturday Stableford" },
      { what: "Sunday Game: main entry", from: "$20", to: "$25" },
      { what: "Sunday Game: places paid", from: "25% of the field", to: "30% of the field" },
      { what: "Sunday Game: skins need a birdie", from: "No", to: "Yes" },
      { what: "Sunday Game: handicap allowance", from: "100%", to: "90%" },
      { what: "New format: Saturday Stableford", from: "—", to: "Net Stableford · skins" },
    ]);
  });
  it("works out an example payout like the real results do", () => {
    const e = examplePayout(sr.settings.formats![0].rules, 12);
    expect(e).toMatchObject({ official: true, lowNet: 24000, skins: 12000, twos: 12000 });
    expect(e.places).toHaveLength(3);
    expect(e.places.reduce((a, b) => a + b, 0)).toBe(24000);
    expect(examplePayout(sr.settings.formats![0].rules, 6).official).toBe(false);
    const team = examplePayout({ format: { kind: "better_ball", teamSize: 2, ballsCount: 1, basis: "net" } }, 16);
    expect(team.teams).toBe(8);
    expect(team.places).toHaveLength(2);   // 25% of 8 teams
  });
});

describe("sign-up close", () => {
  const withClose = (closes: unknown): ClubConfig => ({ ...sr, settings: { ...sr.settings,
    game_days: sr.settings.game_days!.map((d) => (d.day === 0 ? { ...d, closes } : d)) as ClubConfig["settings"]["game_days"] } });
  it("keeps a valid close time", () => {
    const r = validateClubConfig(withClose({ days_before: 0, time: "07:30" }), []);
    expect(r.ok && r.config.settings.game_days!.find((d) => d.day === 0)!.closes).toEqual({ days_before: 0, time: "07:30" });
  });
  it("refuses a close it can't use", () => {
    for (const bad of [{ days_before: 7, time: "18:00" }, { days_before: 1, time: "6pm" }, { days_before: 1, time: "24:00" }, { days_before: 1.5, time: "18:00" }, { days_before: 1, time: "18:00", tz: "x" }])
      expect(validateClubConfig(withClose(bad), []).ok).toBe(false);
  });
  it("reads the stored offset", () => {
    expect(closeFromOffset("06:00:00")).toEqual({ days_before: 1, time: "18:00" });
    expect(closeFromOffset("-07:00:00")).toEqual({ days_before: 0, time: "07:00" });
    expect(closeFromOffset("1 day -18:00:00")).toEqual({ days_before: 1, time: "18:00" });
    expect(closeFromOffset("2 days 03:00:00")).toEqual({ days_before: 3, time: "21:00" });
    expect(closeFromOffset("00:00:00")).toEqual({ days_before: 0, time: "00:00" });
    expect(closeFromOffset("nonsense")).toBeNull();
  });
  it("says when, in words", () => {
    expect(closeLabel(0, { days_before: 1, time: "18:00" })).toBe("Saturday at 6:00 PM (the day before)");
    expect(closeLabel(0, { days_before: 0, time: "07:00" })).toBe("Sunday at 7:00 AM (game day)");
    expect(closeLabel(1, { days_before: 3, time: "12:15" })).toBe("Friday at 12:15 PM (3 days before)");
  });
  it("shows a changed close time", () => {
    const a = withClose({ days_before: 1, time: "18:00" }), b = withClose({ days_before: 0, time: "07:00" });
    expect(diffClubConfig(a, b, series)).toContainEqual({ what: "Sunday sign-ups close", from: "Saturday at 6:00 PM (the day before)", to: "Sunday at 7:00 AM (game day)" });
  });
});
