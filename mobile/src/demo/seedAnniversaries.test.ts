import { readFileSync } from "node:fs";

import { DEMO_ANNIVERSARIES } from "./seedAnniversaries";
import { DEMO_HOUSEHOLDS } from "./seedPeople";

const SEED = readFileSync(new URL("../../../supabase/seed.sql", `file://${__filename}`), "utf8");

/** Each seeded household's surname and anniversary literal, from INSERT INTO seed_households. */
function seededAnniversaries(): [string, string][] {
  const start = SEED.indexOf("INSERT INTO seed_households ");
  const body = SEED.slice(SEED.indexOf("VALUES", start), SEED.indexOf(";", start));
  return [...body.matchAll(/^\s*\('([^']+)',.*?,\s*(NULL|'\d{4}-\d{2}-\d{2}'),\s*'\{/gm)].map(([, surname, date]) => [
    surname,
    date.replace(/'/g, ""),
  ]);
}

describe("demo anniversaries", () => {
  it("are the seed's, household for household", () => {
    const seeded = seededAnniversaries();
    expect(seeded).toHaveLength(DEMO_HOUSEHOLDS.length);
    const fixtures = DEMO_HOUSEHOLDS.map((h): [string, string] => {
      const date = DEMO_ANNIVERSARIES[h.id];
      const pad = (n: number) => String(n).padStart(2, "0");
      return [h.family_name, date ? `${date.year}-${pad(date.month)}-${pad(date.day)}` : "NULL"];
    });
    expect(fixtures).toEqual(seeded);
  });
});
