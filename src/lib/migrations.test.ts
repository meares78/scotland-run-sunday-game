import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Supabase refuses an UPDATE or DELETE without a WHERE clause when it comes through the API (the safeupdate guard), but
 * a plain local Postgres doesn't, so the SQL tests can't catch it. Every one inside a function the app can call needs
 * a WHERE, even on a one-row table ("where only_row"). One-off statements at the top level of a migration run in the
 * SQL editor, where the guard doesn't apply. Excludes "on conflict ... do update set", which isn't a separate statement.
 */
describe("migrations", () => {
  const dir = join(__dirname, "../../supabase/migrations");
  const offenders: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const file = readFileSync(join(dir, f), "utf8").replace(/--[^\n]*/g, "");
    // only function bodies: create [or replace] function ... as $tag$ ... $tag$
    const sql = [...file.matchAll(/create\s+(?:or\s+replace\s+)?function[\s\S]*?\$(\w*)\$([\s\S]*?)\$\1\$/gi)].map((m) => m[2]).join("\n");
    for (const m of sql.matchAll(/\b(do\s+)?update\s+[\w."]+(?:\s+[a-z]\w*)?\s+set\b[^;]*;/gi)) {
      if (m[1]) continue;
      if (!/\bwhere\b/i.test(m[0])) offenders.push(`${f}: ${m[0].slice(0, 80).replace(/\s+/g, " ")}`);
    }
    for (const m of sql.matchAll(/\bdelete\s+from\s+[\w."]+\s*;/gi)) offenders.push(`${f}: ${m[0]}`);
  }
  it("every UPDATE and DELETE has a WHERE clause (Supabase refuses them otherwise)", () => {
    expect(offenders).toEqual([]);
  });
});
