import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizeGhin, normalizeName, normalizePhone, normalizeVenmo } from "./normalize";

describe("names", () => {
  it.each([
    ["RYAN", "Ryan"], ["DIMPERIO", "Dimperio"], ["richard", "Richard"], ["wisdo jr", "Wisdo Jr."], ["SMITH III", "Smith III"],
    ["o'brien", "O'Brien"], ["O’NEILL", "O'Neill"], ["smith-jones", "Smith-Jones"], ["MCNULTY", "McNulty"], ["mary ann", "Mary Ann"],
    ["  tom   ", "Tom"], ["mack", "Mack"], ["d'angelo", "D'Angelo"], ["van der berg", "Van Der Berg"],
  ])("%s -> %s", (a, b) => expect(normalizeName(a)).toBe(b));
  it.each(["McNulty", "DiLullo", "DeAngelis", "Joey", "MacDonald", "van Dyke"])("keeps mixed case: %s", (n) => expect(normalizeName(n)).toBe(n));
  it("single capital initial stays", () => expect(normalizeName("J")).toBe("J"));
});

describe("details", () => {
  it("email", () => expect(normalizeEmail("  Joe.Smith@GMAIL.com ")).toBe("joe.smith@gmail.com"));
  it.each([["6095551234", "(609) 555-1234"], ["1-609-555-1234", "(609) 555-1234"], ["609.555.1234", "(609) 555-1234"], ["+44 20 7946 0958", "+44 20 7946 0958"]])(
    "phone %s", (a, b) => expect(normalizePhone(a)).toBe(b));
  it("empty phone is null", () => expect(normalizePhone("  ")).toBeNull());
  it("venmo", () => expect(normalizeVenmo(" @Joe-Smith ")).toBe("Joe-Smith"));
  it("ghin", () => expect(normalizeGhin(" 123 4567 ")).toBe("1234567"));
});
