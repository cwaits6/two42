import { readFileSync } from "node:fs";

import { DEMO_ANNIVERSARIES } from "./seedAnniversaries";
import { DEMO_GROUPS, DEMO_HOUSEHOLDS, DEMO_PEOPLE, SEED_PASSWORD } from "./seedPeople";

const SEED = readFileSync(new URL("../../../supabase/seed.sql", `file://${__filename}`), "utf8");

/** The value tuples of the seed's INSERT INTO <table>, each split into its SQL literals. */
function seedRows(table: string): string[][] {
  const start = SEED.indexOf(`INSERT INTO ${table} `);
  const body = SEED.slice(SEED.indexOf("VALUES", start), SEED.indexOf(";", start));
  return [...body.matchAll(/^\s*\((.*)\),?$/gm)].map(([, tuple]) =>
    [...tuple.matchAll(/'([^']*)'|(\bNULL\b|\btrue\b|\bfalse\b|-?\d+)/g)].map(([, quoted, bare]) => quoted ?? bare),
  );
}

describe("demo fixtures", () => {
  it("are the seed's households, field for field", () => {
    const seeded = seedRows("seed_households").map(([surname, street, city, state, zip, phone, anniversary, groups]) => ({
      family_name: surname,
      address_line1: street,
      city,
      state,
      postal_code: zip,
      phone_home: phone === "NULL" ? null : phone,
      anniversary: anniversary === "NULL" ? null : anniversary,
      groups,
    }));
    const fixtures = DEMO_HOUSEHOLDS.map((h) => {
      const names = new Set(
        DEMO_PEOPLE.filter((p) => p.family_id === h.id).flatMap((p) =>
          p.groups.map((g) => DEMO_GROUPS.find((group) => group.id === g.id)!.name),
        ),
      );
      const date = DEMO_ANNIVERSARIES[h.id];
      const pad = (n: number) => String(n).padStart(2, "0");
      return {
        family_name: h.family_name,
        address_line1: h.address_line1,
        city: h.city,
        state: h.state,
        postal_code: h.postal_code,
        phone_home: h.phone_home,
        anniversary: date ? `${date.year}-${pad(date.month)}-${pad(date.day)}` : null,
        groups: `{${[...names].sort().join(",")}}`,
      };
    });
    expect(fixtures).toEqual(seeded);
  });

  it("are the seed's people, with an address only for those with an account", () => {
    const seeded = seedRows("seed_people").map(([surname, first, relationship, account, month, day]) => ({
      name: `${first} ${surname}`,
      relationship,
      email: account === "true" ? `${first}.${surname}@example.test`.toLowerCase() : null,
      birthday: `${month}/${day}`,
    }));
    const fixtures = DEMO_PEOPLE.map((p) => ({
      name: `${p.first_name} ${p.last_name}`,
      relationship: p.relationship,
      email: p.email,
      birthday: `${p.birth_month}/${p.birth_day}`,
    }));
    expect(fixtures).toEqual(seeded);
  });

  it("are the seed's groups", () => {
    const quoted = (text: string) => `'${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`;
    for (const group of DEMO_GROUPS) {
      // Group A is renamed by an UPDATE; the others are inserted.
      expect(SEED).toMatch(new RegExp(`${quoted(group.name)},\\s*(description = )?${quoted(group.description)}`));
    }
  });

  it("hold the account the simulator flow signs in with", () => {
    const read = (name: string) => readFileSync(new URL(`../../.maestro/${name}`, `file://${__filename}`), "utf8");
    const email = read("tabs.yaml").match(/^\s*EMAIL: (\S+)$/m)?.[1];
    // The flow types the password in parts: its first character, then the rest.
    const password = [...read("sign-in.yaml").matchAll(/inputText: "([^"]*)"/g)].map((m) => m[1]).join("");
    expect(DEMO_PEOPLE.map((p) => p.email)).toContain(email);
    expect(password).toBe(SEED_PASSWORD);
    expect(SEED).toContain(`crypt('${SEED_PASSWORD}'`);
  });

  it("hold the leader the roles flow signs in as, and the seed holds its church admin", () => {
    const maestro = (path: string) => readFileSync(new URL(`../../.maestro/${path}`, `file://${__filename}`), "utf8");
    // The runner maps each role a group file names to the account it signs in as.
    const accounts = new Map(
      [...maestro("run-devices.sh").matchAll(/^\s*(\w+)\) set -- ROLE=\1 EMAIL=(\S+) ;;$/gm)].map(([, role, email]) => [role, email]),
    );
    const roles = [...maestro("groups/020-roles.txt").matchAll(/\|roles\.yaml\|(\w+)$/gm)].map(([, role]) => role);
    const emails = roles.map((role) => accounts.get(role));
    expect(emails).toEqual(["zoe.dummyfield@example.test", "admin@local.dev"]);
    // Every other flow signs in as one of those two or as a member the demo holds.
    expect(accounts.size).toBe(3);
    for (const email of accounts.values()) expect(email === emails[1] || DEMO_PEOPLE.some((p) => p.email === email)).toBe(true);
    const leader = DEMO_PEOPLE.find((p) => p.email === emails[0])!;
    expect(leader.groups.some((g) => g.leader)).toBe(true);
    expect(SEED).toContain(`'${emails[1]}'`);
  });
});
