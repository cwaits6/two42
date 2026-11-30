import { describe, expect, it } from "vitest";
import type { GroupAbility } from "@/lib/groups/abilities";
import { saveAbilities } from "./saveAbilities";

type Result = { data?: unknown; error: unknown };

/** A request client that answers each write with the next queued result. */
function fakeClient(results: { insert?: Result; delete?: Result }, user: { id: string } | null = { id: "leader" }) {
  const writes: string[] = [];
  const inserted: unknown[] = [];
  const deleteFilters: [string, unknown][] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => {
      expect(table).toBe("group_member_abilities");
      return {
        insert: async (rows: unknown[]) => {
          writes.push(`insert ${rows.length}`);
          inserted.push(...rows);
          return results.insert ?? { error: null };
        },
        delete: () => {
          writes.push("delete");
          const chain = {
            eq: (column: string, value: unknown) => {
              deleteFilters.push([column, value]);
              return chain;
            },
            in: (column: string, values: unknown) => {
              deleteFilters.push([column, values]);
              return chain;
            },
            select: async () => results.delete ?? { data: [], error: null },
          };
          return chain;
        },
      };
    },
  };
  return { client: client as never, writes, inserted, deleteFilters };
}

const change = (before: GroupAbility[], after: GroupAbility[]) => ({
  groupId: "g1",
  personId: "p1",
  before,
  after: new Set(after),
});

describe("saveAbilities", () => {
  it("writes only the changed abilities, for this person in this group", async () => {
    const { client, inserted, deleteFilters } = fakeClient({
      delete: { data: [{ ability: "calendar" }, { ability: "giving" }], error: null },
    });
    expect(await saveAbilities(client, change(["calendar", "giving", "lessons"], ["lessons", "members", "teams"]))).toBe(
      "saved",
    );
    expect(inserted).toEqual([
      { group_id: "g1", profile_id: "p1", ability: "members", granted_by: "leader" },
      { group_id: "g1", profile_id: "p1", ability: "teams", granted_by: "leader" },
    ]);
    expect(deleteFilters).toEqual([
      ["group_id", "g1"],
      ["profile_id", "p1"],
      ["ability", ["calendar", "giving"]],
    ]);
  });

  it("is saved when the database removes every ability taken away", async () => {
    const { client } = fakeClient({ delete: { data: [{ ability: "calendar" }], error: null } });
    expect(await saveAbilities(client, change(["calendar"], []))).toBe("saved");
  });

  it("fails when the database removes no row, as a refused delete does", async () => {
    const { client } = fakeClient({ delete: { data: [], error: null } });
    expect(await saveAbilities(client, change(["calendar"], []))).toBe("failed");
  });

  it("stops at a failed insert and never deletes", async () => {
    const { client, writes } = fakeClient({ insert: { error: { code: "42501" } } });
    expect(await saveAbilities(client, change(["calendar"], ["members"]))).toBe("failed");
    expect(writes).toEqual(["insert 1"]);
  });

  it("writes nothing for a signed-out viewer", async () => {
    const { client, writes } = fakeClient({}, null);
    expect(await saveAbilities(client, change([], ["members"]))).toBe("failed");
    expect(writes).toEqual([]);
  });
});
