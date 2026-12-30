import { ReadError } from "./backend";
import { createSupabaseGettingThere } from "./gettingThere";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import { dropped, ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const cole = { id: "u2", first_name: "Cole", last_name: "Seedly", preferred_name: null, suffix: null };
const row = { parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "u2", contact: cole };

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("an event's getting there", () => {
  it("is read from the event's own row, inside the church and the group, with the number the database gives for the date", async () => {
    const { client, queries, rpcs } = recordingClient({ events: ok(row) }, { rpc: { event_contact_phone: ok("+15555550100") } });
    expect(await createSupabaseGettingThere(client).eventGettingThere(viewer, "g1", "s1", "2027-01-05")).toEqual({
      parking: "Lot B",
      entrance: null,
      accessibility: null,
      contact: cole,
      contactId: "u2",
      phone: "+15555550100",
    });
    expect(queries.events[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "group_id", "g1"], ["eq", "id", "s1"]]));
    expect(rpcs).toContainEqual(["event_contact_phone", { _event_id: "s1", _occurrence_date: "2027-01-05" }]);
  });

  it("never reads a phone number from a person's row", async () => {
    const { client, queries } = recordingClient({ events: ok(row) }, { rpc: { event_contact_phone: ok(null) } });
    await createSupabaseGettingThere(client).eventGettingThere(viewer, "g1", "s1", "2027-01-05");
    expect(Object.keys(queries)).toEqual(["events"]);
    expect(JSON.stringify(queries)).not.toMatch(/phone/);
  });

  it("names a contact hidden from the directory, with no number", async () => {
    const { client } = recordingClient(
      { events: ok({ ...row, contact: null }) },
      { hidden: [hiddenPerson("u2", "Ruth", "Fixtureton")], rpc: { event_contact_phone: ok(null) } },
    );
    expect(await createSupabaseGettingThere(client).eventGettingThere(viewer, "g1", "s1", "2027-01-05")).toMatchObject({
      contact: { first_name: "Ruth" },
      contactId: "u2",
      phone: null,
    });
  });

  it("shows the rest when the number couldn't be read, and throws when the event couldn't", async () => {
    const failedPhone = recordingClient({ events: ok(row) }, { rpc: { event_contact_phone: dropped } });
    expect(await createSupabaseGettingThere(failedPhone.client).eventGettingThere(viewer, "g1", "s1", "2027-01-05")).toMatchObject({
      parking: "Lot B",
      contact: cole,
      phone: null,
      unreadParts: ["contact", "contactId", "phone"],
    });
    const failed = recordingClient({ events: refused }, { rpc: { event_contact_phone: ok(null) } });
    await expect(createSupabaseGettingThere(failed.client).eventGettingThere(viewer, "g1", "s1", "2027-01-05")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("the choices for the contact", () => {
  it("are the event's hosts, or the group's for a new event", async () => {
    const { client, rpcs } = recordingClient({}, { rpc: { event_host_choices: ok([cole]) } });
    const backend = createSupabaseGettingThere(client);
    expect(await backend.eventContactChoices(viewer, "g1", "s1")).toEqual([cole]);
    expect(await backend.eventContactChoices(viewer, "g1", null)).toEqual([cole]);
    expect(rpcs).toEqual([
      ["event_host_choices", { _group_id: "g1", _event_id: "s1" }],
      ["event_host_choices", { _group_id: "g1" }],
    ]);
  });

  it("throw when they couldn't be read", async () => {
    const { client } = recordingClient({}, { rpc: { event_host_choices: refused } });
    await expect(createSupabaseGettingThere(client).eventContactChoices(viewer, "g1", "s1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saving getting there", () => {
  it("writes only the changed values to the event's own row", async () => {
    const { client, queries } = recordingClient({ events: ok([{ id: "s1" }]) });
    expect(await createSupabaseGettingThere(client).saveGettingThere(viewer, "g1", "s1", { parking: null, contact_profile_id: "u2" })).toEqual({ ok: true });
    expect(queries.events[0]).toEqual(
      expect.arrayContaining([["update", { parking: null, contact_profile_id: "u2" }], ["eq", "org_id", "o1"], ["eq", "group_id", "g1"], ["eq", "id", "s1"]]),
    );
  });

  it("fails when no row was written, or the write was refused", async () => {
    const none = recordingClient({ events: ok([]) });
    expect((await createSupabaseGettingThere(none.client).saveGettingThere(viewer, "g1", "s1", { parking: "Lot B" })).ok).toBe(false);
    const no = recordingClient({ events: refused });
    expect((await createSupabaseGettingThere(no.client).saveGettingThere(viewer, "g1", "s1", { parking: "Lot B" })).ok).toBe(false);
  });
});
