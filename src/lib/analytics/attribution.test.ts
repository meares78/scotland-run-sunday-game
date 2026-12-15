import { describe, expect, it } from "vitest";
import { attributionProps, cleanTag, parseAttribution, sameTouch, stillValid, touchFrom } from "./attribution";
import { screenNameFor } from "./registry";

const T = 1_800_000_000_000;

describe("homepage vs member home", () => {
  it("names / on membersgame.com 'welcome' and / on a club 'home'", () => {
    expect(screenNameFor("/", "membersgame.com")).toBe("welcome");
    expect(screenNameFor("/", "www.membersgame.com")).toBe("welcome");
    expect(screenNameFor("/", "scotlandrun.membersgame.com")).toBe("home");
    expect(screenNameFor("/", "scotland-run-sunday-game.vercel.app")).toBe("home");
    expect(screenNameFor("/")).toBe("home");
    expect(screenNameFor("/pricing", "membersgame.com")).toBe("pricing");
  });
});

describe("visit source", () => {
  it("keeps link tags and the other site's host only", () => {
    const a = touchFrom("https://membersgame.com/pricing?utm_source=Newsletter&utm_medium=email&utm_campaign=Dec%20Launch&x=1",
      "https://www.google.com/search?q=golf+app+for+my+club", "pricing", T);
    expect(a).toEqual({ landing: "pricing", at: T, referrer_host: "google.com", utm_source: "newsletter", utm_medium: "email", utm_campaign: "dec-launch" });
  });
  it("direct visits and our own addresses aren't a source", () => {
    expect(touchFrom("https://membersgame.com/", "", "welcome", T)).toBeNull();
    expect(touchFrom("https://membersgame.com/pricing", "https://membersgame.com/", "pricing", T)).toBeNull();
    expect(touchFrom("https://membersgame.com/", "https://scotlandrun.membersgame.com/live", "welcome", T)).toBeNull();
    expect(touchFrom("https://scotland-run-sunday-game.vercel.app/", "https://scotland-run-sunday-game.vercel.app/x", "home", T)).toBeNull();
  });
  it("a referrer alone counts", () => {
    expect(touchFrom("https://membersgame.com/", "https://www.linkedin.com/feed/", "welcome", T)).toMatchObject({ referrer_host: "linkedin.com" });
  });
  it("tags that look personal are dropped", () => {
    expect(cleanTag("bob@mail.com")).toBeUndefined();
    expect(cleanTag("  Spring Promo!! ")).toBe("spring-promo");
    expect(cleanTag("x".repeat(100))).toHaveLength(60);
    expect(cleanTag(42)).toBeUndefined();
  });
  it("lasts 30 days", () => {
    const a = { landing: "welcome", referrer_host: "google.com", at: T };
    expect(stillValid(a, T + 29 * 86_400_000)).toBe(a);
    expect(stillValid(a, T + 30 * 86_400_000)).toBeNull();
    expect(stillValid(null, T)).toBeNull();
  });
  it("a reload of the same source isn't counted twice", () => {
    const a = { landing: "welcome", utm_source: "linkedin", at: T };
    expect(sameTouch(a, { ...a, at: T + 60_000 })).toBe(true);
    expect(sameTouch(a, { ...a, at: T + 31 * 60_000 })).toBe(false);
    expect(sameTouch(a, { ...a, utm_source: "newsletter", at: T + 60_000 })).toBe(false);
    expect(sameTouch(null, a)).toBe(false);
    const fromSite = { landing: "welcome", referrer_host: "linkedin.com", utm_source: "linkedin", at: T };
    expect(sameTouch(fromSite, { landing: "welcome", utm_source: "linkedin", at: T + 5_000 })).toBe(true);   // reload, referrer gone
    expect(sameTouch(fromSite, { ...fromSite, referrer_host: "google.com", at: T + 5_000 })).toBe(false);
  });
  it("forms: re-checks what the browser sent, drops the time", () => {
    expect(attributionProps({ landing: "pricing", utm_source: "x", at: T })).toEqual({ landing: "pricing", utm_source: "x" });
    expect(parseAttribution(JSON.stringify({ landing: "pricing", referrer_host: "Google.com/path", utm_source: "a@b.c", utm_campaign: "Launch" })))
      .toEqual({ landing: "pricing", referrer_host: "google.com", utm_campaign: "launch" });
    expect(parseAttribution("not json")).toBeNull();
    expect(parseAttribution(JSON.stringify({ landing: "pricing" }))).toBeNull();
    expect(parseAttribution("x".repeat(700))).toBeNull();
  });
});
