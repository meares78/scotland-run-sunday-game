import { describe, expect, it } from "vitest";
import { csvRows, parseRoster } from "./roster";

// shaped like a ForeTees "Member Roster Report" export (made-up people)
const SAMPLE = `Member Roster Report,,,
<i>This report was generated on Wednesday, December 9, 2026 4:39:10 PM CST</i>,
 ,,,
Last Name,First Name,Email Address 1,Phone 1
Abbott,Greg,Greg.Abbott@Example.com,610-555-2484
Alcorn,Easton,,856-555-3910
"Browne,_Sr",Donald,donald@example.net,609-555-1235
Bottino_Jr.,Mark,markjr@example.com,(856) 555-5170
Driscoll,Sean,golfshop@pinesclub.com,
Golf_SHOP,Pines,golfshop@pinesclub.com,
Support,ForeTees,,
Borro,Nick,borro@acmegolf.com,
Ottinger,Chad,chad@gmail.com,
,,,
`;

describe("roster import", () => {
  it("splits quoted CSV", () => expect(csvRows('a,"b, c",d\n')[0]).toEqual(["a", "b, c", "d"]));
  it("reads a club export", () => {
    const { rows, error } = parseRoster(SAMPLE, "Pines Club");
    expect(error).toBeUndefined();
    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatchObject({ first: "Greg", last: "Abbott", email: "greg.abbott@example.com", phone: "6105552484" });
    expect(rows[1]).toMatchObject({ first: "Easton", last: "Alcorn", email: "" });
    expect(rows[2].last).toBe("Browne, Sr");
    expect(rows[3]).toMatchObject({ last: "Bottino Jr.", phone: "8565555170" });
  });
  it("flags staff and system rows, not members", () => {
    const flagged = parseRoster(SAMPLE, "Pines Club").rows.filter((r) => r.flag).map((r) => `${r.first} ${r.last}`);
    expect(flagged).toEqual(["Sean Driscoll", "Pines Golf SHOP", "ForeTees Support", "Nick Borro"]);
  });
  it("one Name column works too", () => {
    const { rows } = parseRoster("Name,Email,Mobile\n\"Smith, Jo\",jo@x.com,555-111-2222\nAl Jones,al@x.com,\n");
    expect(rows.map((r) => [r.first, r.last])).toEqual([["Jo", "Smith"], ["Al", "Jones"]]);
  });
  it("explains a file it can't use", () => expect(parseRoster("a,b\n1,2\n").error).toMatch(/email column/));
});
