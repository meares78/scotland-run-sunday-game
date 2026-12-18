import { describe, expect, it } from "vitest";
import { gameTitle } from "./format";

describe("gameTitle", () => {
  it("names weekly games by their day", () => expect(gameTitle({ seriesShort: "Sunday", label: null, teeTime: null })).toBe("Sunday game"));
  it("names scheduled rounds by course and tee time", () => {
    expect(gameTitle({ seriesShort: "Round", label: "Palmer", teeTime: "07:40" })).toBe("Palmer · 7:40 AM");
    expect(gameTitle({ seriesShort: "Round", label: "Watson", teeTime: "13:40" })).toBe("Watson · 1:40 PM");
    expect(gameTitle({ seriesShort: "Round", label: "Nicklaus", teeTime: "12:05" })).toBe("Nicklaus · 12:05 PM");
    expect(gameTitle({ seriesShort: "Round", label: "Member-guest", teeTime: null })).toBe("Member-guest · tee time TBD");
  });
});
