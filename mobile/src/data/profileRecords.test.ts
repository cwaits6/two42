import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { ownProfileRecords } from "./profileRecords";
import type { Viewer } from "./types";

const viewer = { userId: "a0000000-0000-0000-0000-000000000111", orgId: "00000000-0000-0000-0000-0000000000a1" } as Viewer;

/** A client whose every chained query resolves to the table's canned answer, recording each filter. */
function clientWith(answers: Record<string, { data: unknown; error: unknown }>) {
  const filters: Record<string, unknown[][]> = {};
  const client = {
    from(table: string) {
      filters[table] = [];
      const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => (filters[table].push(["eq", ...args]), chain),
        neq: (...args: unknown[]) => (filters[table].push(["neq", ...args]), chain),
        then: (resolve: (value: unknown) => unknown) => resolve(answers[table]),
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, filters };
}

describe("ownProfileRecords", () => {
  it("reads the church's settings and the member's own values, in their org", async () => {
    const { client, filters } = clientWith({
      records_field_settings: { data: [{ field: "title", mode: "locked" }], error: null },
      records_field_values: {
        data: [{ field: "title", state: "records", church_value: { title: "Dr." } }],
        error: null,
      },
    });
    await expect(ownProfileRecords(client, viewer)).resolves.toEqual({
      settings: { title: "locked" },
      values: { title: { state: "records", churchValue: { title: "Dr." } } },
    });
    expect(filters.records_field_settings).toEqual([["eq", "org_id", viewer.orgId]]);
    expect(filters.records_field_values).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", viewer.orgId],
        ["eq", "profile_id", viewer.userId],
      ]),
    );
  });

  it("fails rather than offering a locked field when the settings read fails", async () => {
    const { client } = clientWith({
      records_field_settings: { data: null, error: { code: "42501" } },
      records_field_values: { data: [], error: null },
    });
    await expect(ownProfileRecords(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });

  it("fails rather than offering a locked field when the values read fails", async () => {
    const { client } = clientWith({
      records_field_settings: { data: [{ field: "title", mode: "locked" }], error: null },
      records_field_values: { data: null, error: { code: "42501" } },
    });
    await expect(ownProfileRecords(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });
});
