import { describe, expect, it } from "vitest";
import { ENTRIES, ENTRY_TTL_MS, isEntry, resolveEntry } from "./entry";
import { cleanProps } from "./queue";

describe("entry: how a golfer reached a screen", () => {
  it("the first screen after the app opens is direct, later ones in_app, when nothing marked the tap", () => {
    expect(resolveEntry(null, 1000, true)).toBe("direct");
    expect(resolveEntry(null, 1000, false)).toBe("in_app");
  });
  it("a tap on a marked element sets the next screen's entry", () => {
    expect(resolveEntry({ entry: "tab_bar", at: 1000 }, 1500, false)).toBe("tab_bar");
    expect(resolveEntry({ entry: "home_default", at: 1000 }, 1000 + ENTRY_TTL_MS, false)).toBe("home_default");
    expect(resolveEntry({ entry: "push", at: 1000 }, 1200, true)).toBe("push");
  });
  it("a mark older than a few seconds no longer applies (the tap didn't open this screen)", () => {
    expect(resolveEntry({ entry: "tab_bar", at: 1000 }, 1001 + ENTRY_TTL_MS, false)).toBe("in_app");
  });
  it("a mark from the future (clock change) is ignored", () => {
    expect(resolveEntry({ entry: "tab_bar", at: 5000 }, 1000, false)).toBe("in_app");
  });
  it("only known entries are accepted", () => {
    for (const e of ENTRIES) expect(isEntry(e)).toBe(true);
    expect(isEntry("homepage")).toBe(false);
    expect(isEntry(undefined)).toBe(false);
    expect(isEntry(3)).toBe(false);
  });
  it("the property survives the app's own privacy filter (its key holds no personal-looking word)", () => {
    expect(cleanProps({ entry: "home_personalized" })).toEqual({ entry: "home_personalized" });
  });
});
