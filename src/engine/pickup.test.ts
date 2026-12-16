import { describe, expect, it } from "vitest";
import { splitPickUps } from "./pickup";

describe("splitPickUps", () => {
  it("turns stored 0 into an X and leaves missing holes missing", () => {
    expect(splitPickUps([4, 0, null, undefined, 5])).toEqual({ gross: [4, null, null, null, 5], x: [false, true, false, false, false] });
  });
});
