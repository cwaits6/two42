import { ReadError } from "./backend";
import {
  decideSuggestedChild,
  dismissRecordsNotice,
  ownHouseholdRecords,
  ownProfileRecords,
  readSuggestedChildren,
} from "./profileRecords";
import { ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "a0000000-0000-0000-0000-000000000111", orgId: "00000000-0000-0000-0000-0000000000a1" } as Viewer;
const OTHER = "a0000000-0000-0000-0000-000000000112";
const HOUSEHOLD = "f0000000-0000-0000-0000-000000000005";

const labels = (overrides = {}) => ({
  records_field_settings: ok([{ field: "title", mode: "locked" }]),
  records_field_values: ok([{ field: "title", state: "records", church_value: { title: "Dr." } }]),
  records_person_state: ok(null),
  ...overrides,
});

describe("ownProfileRecords", () => {
  it("reads the church's settings and the member's own values, in their org", async () => {
    const { client, queries } = recordingClient(labels());
    await expect(ownProfileRecords(client, viewer)).resolves.toEqual({
      settings: { title: "locked" },
      values: { title: { state: "records", churchValue: { title: "Dr." } } },
      noticeDue: false,
    });
    expect(queries.records_field_settings[0]).toContainEqual(["eq", "org_id", viewer.orgId]);
    expect(queries.records_field_values[0]).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", viewer.orgId],
        ["eq", "profile_id", viewer.userId],
        ["neq", "field", "anniversary"],
      ]),
    );
  });

  it("owes the notice once the church has filled something in, until the member has seen it", async () => {
    const filled = { notice_filled_at: "2026-11-01T00:00:00Z", notice_seen_at: null };
    const due = recordingClient(labels({ records_person_state: ok(filled) }));
    expect((await ownProfileRecords(due.client, viewer)).noticeDue).toBe(true);
    expect(due.queries.records_person_state[0]).toContainEqual(["eq", "profile_id", viewer.userId]);

    const seen = recordingClient(labels({ records_person_state: ok({ ...filled, notice_seen_at: "2026-11-02T00:00:00Z" }) }));
    expect((await ownProfileRecords(seen.client, viewer)).noticeDue).toBe(false);
  });

  it("reads a household member's values, and never anyone's notice but the member's own", async () => {
    const { client, queries } = recordingClient(
      labels({ records_person_state: ok({ notice_filled_at: "2026-11-01T00:00:00Z", notice_seen_at: null }) }),
    );
    expect((await ownProfileRecords(client, viewer, OTHER)).noticeDue).toBe(false);
    expect(queries.records_field_values[0]).toContainEqual(["eq", "profile_id", OTHER]);
    expect(queries.records_person_state).toBeUndefined();
  });

  it.each(["records_field_settings", "records_field_values", "records_person_state"])(
    "fails rather than offering a locked field when %s can't be read",
    async (table) => {
      const { client } = recordingClient(labels({ [table]: refused }));
      await expect(ownProfileRecords(client, viewer)).rejects.toBeInstanceOf(ReadError);
    },
  );
});

describe("ownHouseholdRecords", () => {
  const household = (overrides = {}) => ({
    records_field_settings: ok([{ field: "address", mode: "member" }]),
    records_household_values: ok([{ field: "address", state: "changed", church_value: { address_line1: "1 Elm St" } }]),
    records_household_anniversary: ok({ state: "records", church_value: { anniversary_month: 6 } }),
    ...overrides,
  });

  it("reads the household's address, home phone and anniversary sources", async () => {
    const { client, queries } = recordingClient(household());
    await expect(ownHouseholdRecords(client, viewer, HOUSEHOLD)).resolves.toEqual({
      settings: { address: "member" },
      values: {
        address: { state: "changed", churchValue: { address_line1: "1 Elm St" } },
        anniversary: { state: "records", churchValue: { anniversary_month: 6 } },
      },
      noticeDue: false,
    });
    for (const table of ["records_household_values", "records_household_anniversary"]) {
      expect(queries[table][0]).toEqual(
        expect.arrayContaining([
          ["eq", "org_id", viewer.orgId],
          ["eq", "family_id", HOUSEHOLD],
        ]),
      );
    }
  });

  it("is nothing when none of the household's details came from the records", async () => {
    const { client } = recordingClient(household({ records_household_values: ok([]), records_household_anniversary: ok(null) }));
    await expect(ownHouseholdRecords(client, viewer, HOUSEHOLD)).resolves.toBeNull();
  });

  it("fails when a read fails", async () => {
    const { client } = recordingClient(household({ records_household_anniversary: refused }));
    await expect(ownHouseholdRecords(client, viewer, HOUSEHOLD)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("dismissRecordsNotice", () => {
  it("marks the member's own notice seen", async () => {
    const { client, queries } = recordingClient({ records_person_state: ok([{ profile_id: viewer.userId }]) });
    await expect(dismissRecordsNotice(client, viewer)).resolves.toEqual({ ok: true });
    const [update, ...filters] = queries.records_person_state[0];
    expect(update[0]).toBe("update");
    expect(Object.keys(update[1] as object)).toEqual(["notice_seen_at"]);
    expect(filters).toEqual(expect.arrayContaining([["eq", "profile_id", viewer.userId], ["select", "profile_id"]]));
  });

  it.each([ok([]), refused])("fails when no row was written", async (answer) => {
    const { client } = recordingClient({ records_person_state: answer });
    await expect(dismissRecordsNotice(client, viewer)).resolves.toEqual({ ok: false, message: "Couldn't save that. Try again." });
  });
});

describe("suggested children", () => {
  const child = { id: "s1", first_name: "Emma", last_name: "Mockingham", birth_month: 5, birth_day: 9, graduation_year: 2037 };

  it("reads the household's open suggestions, leaving out one without a full name", async () => {
    const { client, queries } = recordingClient({
      records_child_suggestions: ok([child, { ...child, id: "s2", last_name: null }]),
    });
    await expect(readSuggestedChildren(client, viewer, HOUSEHOLD)).resolves.toEqual([child]);
    expect(queries.records_child_suggestions[0]).toEqual([
      ["select", "id, first_name, last_name, birth_month, birth_day, graduation_year"],
      ["eq", "org_id", viewer.orgId],
      ["eq", "family_id", HOUSEHOLD],
      ["eq", "state", "open"],
      ["order", "first_name"],
    ]);
  });

  it("gives no answer when they can't be read", async () => {
    const { client } = recordingClient({ records_child_suggestions: refused });
    await expect(readSuggestedChildren(client, viewer, HOUSEHOLD)).rejects.toMatchObject({ refused: true });
  });

  it.each(["records_add_suggested_child", "records_dismiss_suggested_child"] as const)("%s names the suggestion", async (rpc) => {
    const { client, rpcs } = recordingClient({});
    await expect(decideSuggestedChild(client, rpc, child)).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([[rpc, { _suggestion_id: "s1" }]]);
  });

  it("says a suggestion already decided is no longer available", async () => {
    const { client } = recordingClient({}, { rpc: { records_add_suggested_child: { data: null, error: { code: "RC001" } } } });
    await expect(decideSuggestedChild(client, "records_add_suggested_child", child)).resolves.toEqual({
      ok: false,
      message: "This suggestion is no longer available.",
      changed: true,
    });
  });

  it("names what failed otherwise", async () => {
    const { client } = recordingClient(
      {},
      { rpc: { records_add_suggested_child: refused, records_dismiss_suggested_child: refused } },
    );
    expect(await decideSuggestedChild(client, "records_add_suggested_child", child)).toMatchObject({
      message: "Couldn't add Emma. Try again.",
    });
    expect(await decideSuggestedChild(client, "records_dismiss_suggested_child", child)).toMatchObject({
      message: "Couldn't dismiss this suggestion. Try again.",
    });
  });
});
