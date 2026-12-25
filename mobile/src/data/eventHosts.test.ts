import { ReadError } from "./backend";
import { createSupabaseEventHosts } from "./eventHosts";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import { ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const person = (id: string, last: string) => ({ id, first_name: "Ann", last_name: last, preferred_name: null, suffix: null, avatar_url: null });

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("an event's hosts", () => {
  it("are read inside the church and the group, keeping someone whose profile can't be read", async () => {
    const { client, queries } = recordingClient({
      events: ok({ created_by: "u1", show_maker_as_host: true, maker: null, event_hosts: [{ profile_id: "u2", person: person("u2", "Seedly") }] }),
    });
    expect(await createSupabaseEventHosts(client).eventHosts(viewer, "g1", "s1")).toEqual({
      maker: { id: "u1", person: null },
      makerShown: true,
      coHosts: [{ id: "u2", person: person("u2", "Seedly") }],
    });
    expect(queries.events[0][0][1]).toMatch(/^created_by, show_maker_as_host, maker:/);
    expect(queries.events[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "group_id", "g1"], ["eq", "id", "s1"]]));
  });

  it("name a hidden host and co-host", async () => {
    const { client } = recordingClient(
      { events: ok({ created_by: "h1", maker: null, event_hosts: [{ profile_id: "h2", person: null }] }) },
      { hidden: [hiddenPerson("h1", "Ruth", "Fixtureton"), hiddenPerson("h2", "Rita", "Quill")] },
    );
    expect(await createSupabaseEventHosts(client).eventHosts(viewer, "g1", "s1")).toMatchObject({
      maker: { id: "h1", person: { first_name: "Ruth", avatar_url: "stored/h1.jpg" } },
      coHosts: [{ id: "h2", person: { first_name: "Rita" } }],
    });
  });

  it("say when the maker chose not to show, and keep who the maker is", async () => {
    const { client } = recordingClient({ events: ok({ created_by: "u1", show_maker_as_host: false, maker: person("u1", "Seedly"), event_hosts: [] }) });
    expect(await createSupabaseEventHosts(client).eventHosts(viewer, "g1", "s1")).toEqual({
      maker: { id: "u1", person: person("u1", "Seedly") },
      makerShown: false,
      coHosts: [],
    });
  });

  it("throw when they couldn't be read", async () => {
    const { client } = recordingClient({ events: refused });
    await expect(createSupabaseEventHosts(client).eventHosts(viewer, "g1", "s1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("what someone may do to an event", () => {
  it("is what the database's two checks answer", async () => {
    const { client, rpcs } = recordingClient({}, { rpc: { can_manage_event: ok(true), can_delete_event: ok(false) } });
    expect(await createSupabaseEventHosts(client).eventAccess(viewer, "g1", "e1")).toEqual({ canEdit: true, canDelete: false });
    expect(rpcs).toEqual([["can_manage_event", { _event_id: "e1" }], ["can_delete_event", { _event_id: "e1" }]]);
  });

  it("throws when either check fails", async () => {
    const { client } = recordingClient({}, { rpc: { can_manage_event: ok(true), can_delete_event: refused } });
    await expect(createSupabaseEventHosts(client).eventAccess(viewer, "g1", "e1")).rejects.toBeInstanceOf(ReadError);
  });
});

it("lists the group's members by last name", async () => {
  const { client, queries } = recordingClient({
    group_members: [
      ok([{ profiles: { ...person("a", "Young"), role: "member" } }, { profiles: { ...person("b", "Adams"), role: "admin" } }]),
      ok([]),
    ],
  });
  expect(await createSupabaseEventHosts(client).coHostCandidates(viewer, "g1")).toEqual([person("b", "Adams"), person("a", "Young")]);
  expect(queries.group_members[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "group_id", "g1"]]));
});

it("offers the group's hidden people as co-hosts, and not those of another group", async () => {
  const { client } = recordingClient(
    { group_members: [ok([{ profiles: { ...person("a", "Young"), role: "member" } }]), ok([])] },
    { hidden: [hiddenPerson("h1", "Ruth", "Fixtureton"), hiddenPerson("h2", "Rita", "Quill", { group_ids: ["g2"] })] },
  );
  expect((await createSupabaseEventHosts(client).coHostCandidates(viewer, "g1")).map((p) => p.id)).toEqual(["h1", "a"]);
});

describe("changing co-hosts", () => {
  it("adds one, and counts someone already added as added", async () => {
    const { client, queries } = recordingClient({ event_hosts: [ok(null), { data: null, error: { code: "23505" } }] });
    const hosts = createSupabaseEventHosts(client);
    expect(await hosts.addCoHost(viewer, "g1", "s1", "u2")).toEqual({ ok: true });
    expect(queries.event_hosts[0]).toEqual([["insert", { org_id: "o1", event_id: "s1", group_id: "g1", profile_id: "u2" }]]);
    expect(await hosts.addCoHost(viewer, "g1", "s1", "u2")).toEqual({ ok: true });
  });

  it("says so when an add is refused", async () => {
    const { client } = recordingClient({ event_hosts: refused });
    expect(await createSupabaseEventHosts(client).addCoHost(viewer, "g1", "s1", "u2")).toEqual({
      ok: false,
      message: "Couldn't add the co-host. Try again.",
    });
  });

  it("removes one, and treats a delete that matched no row as a failure", async () => {
    const { client, queries } = recordingClient({ event_hosts: [ok([{ profile_id: "u2" }]), ok([])] });
    const hosts = createSupabaseEventHosts(client);
    expect(await hosts.removeCoHost(viewer, "g1", "s1", "u2")).toEqual({ ok: true });
    expect(queries.event_hosts[0]).toEqual(
      expect.arrayContaining([["delete"], ["eq", "org_id", "o1"], ["eq", "event_id", "s1"], ["eq", "profile_id", "u2"]]),
    );
    expect(await hosts.removeCoHost(viewer, "g1", "s1", "u2")).toEqual({
      ok: false,
      message: "Couldn't remove the co-host. Try again.",
    });
  });
});
