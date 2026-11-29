import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LAST_LEADER } from "@/lib/groups/lastLeader";

const MIGRATIONS = join(process.cwd(), "supabase/migrations");

/** The body of the newest migration's definition of the last-leader trigger function. */
function latestGuardBody(): string {
  const definitions = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => {
      const sql = readFileSync(join(MIGRATIONS, f), "utf8");
      const start = sql.search(/create (or replace )?function public\.group_members_keep_a_leader\(\)/i);
      return start === -1 ? [] : [sql.slice(start, sql.indexOf("$$;", start))];
    });
  expect(definitions.length).toBeGreaterThan(0);
  return definitions.at(-1)!;
}

describe("LAST_LEADER", () => {
  it("is the SQLSTATE the database's last-leader guard raises", () => {
    expect(latestGuardBody()).toContain(`errcode = '${LAST_LEADER}'`);
  });
});
