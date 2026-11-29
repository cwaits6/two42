import { describe, expect, it } from "vitest";
import type { GroupAbility } from "@/lib/groups/abilities";
import { saveAbilities } from "./saveAbilities";

type Result = { data?: unknown; error: unknown };

/** A request client that answers each write with the next queued result. */
function fakeClient(results: { insert?: Result; delete?: Result }, user: { id: string } | null = { id: "leader" }) {
  const writes: string[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => {
      expect(table).toBe("group_member_abilities");
      return {
        insert: async (rows: unknown[]) => {
          writes.push(`insert ${rows.length}`);
          return results.insert ?? { error: null };
        },
        delete: () => {
          writes.push("delete");
          const chain = {
            eq: () => chain,
            in: () => chain,
            select: async () => results.delete ?? { data: [], error: null },
          };
          return chain;
        },
      };
    },
  };
  return { client: client as never, writes };
}

const change = (before: GroupAbility[], after: GroupAbility[]) => ({
  groupId: "g1",
  personId: "p1",
  before,
  after: new Set(after),
});

describe("saveAbilities", () => {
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
