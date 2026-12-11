import { describe, expect, it } from "vitest";
import { addressName, clubAddress, cookieDomainFor, hostOf, isApex, subdomainOf } from "./hosts";

describe("web addresses", () => {
  it("reads the host", () => expect(hostOf("ScotlandRun.MembersGame.com:443")).toBe("scotlandrun.membersgame.com"));
  it("knows the product site", () => {
    expect(isApex("membersgame.com")).toBe(true);
    expect(isApex("www.membersgame.com")).toBe(true);
    expect(isApex("scotlandrun.membersgame.com")).toBe(false);
  });
  it("finds the club part", () => {
    expect(subdomainOf("scotlandrun.membersgame.com")).toBe("scotlandrun");
    expect(subdomainOf("www.membersgame.com")).toBeNull();
    expect(subdomainOf("scotland-run-sunday-game.vercel.app")).toBeNull();
    expect(subdomainOf("evilmembersgame.com")).toBeNull();
  });
  it("club addresses", () => {
    expect(addressName("scotland-run")).toBe("scotlandrun");
    expect(clubAddress("pine-valley")).toBe("https://pinevalley.membersgame.com");
  });
  it("sign-ins shared only across membersgame.com", () => {
    expect(cookieDomainFor("scotlandrun.membersgame.com")).toBe(".membersgame.com");
    expect(cookieDomainFor("membersgame.com")).toBe(".membersgame.com");
    expect(cookieDomainFor("scotland-run-sunday-game.vercel.app")).toBeUndefined();
    expect(cookieDomainFor("localhost")).toBeUndefined();
  });
});
