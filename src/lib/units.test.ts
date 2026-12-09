import { describe, expect, it } from "vitest";
import { unitsFor } from "./units";

describe("units", () => {
  const m = unitsFor("money"), c = unitsFor("credits");
  it("dollars", () => {
    expect(m.amount(2000)).toBe("$20");
    expect(m.amount(1250)).toBe("$12.50");
    expect(m.amount(50)).toBe("$0.50");
    expect(m.signed(4500)).toBe("+$45");
    expect(m.signed(-500)).toBe("−$5");
    expect(m.signed(0)).toBe("$0");
    expect(m.whole(0.25, 2)).toBe("$0.25");
  });
  it("credits", () => {
    expect(c.amount(2000)).toBe("20 credits");
    expect(c.amount(100)).toBe("1 credit");
    expect(c.signed(4500)).toBe("+45 credits");
    expect(c.signed(-100)).toBe("−1 credit");
    expect(c.whole(5)).toBe("5 credits");
    expect(c.prefix).toBe("");
    expect(c.short(10000)).toBe("100");
    expect(m.short(10000)).toBe("$100");
    expect(c.column).toBe("Credits");
  });
  it("anything unknown is dollars", () => expect(unitsFor(undefined).amount(500)).toBe("$5"));
});
