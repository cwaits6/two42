import type { SupabaseClient } from "@supabase/supabase-js";

import { movedNotice } from "@/shared/emailOutcome";
import { NO_ADDRESS } from "@/shared/hostingFields";

import {
  supperFeedLink,
  supperHostUnavailable,
  supperJoinWaitlist,
  supperLength,
  supperMove,
  supperRemoveSignUp,
  supperReply,
  supperSaveBringList,
  supperSignUp,
  supperWithdraw,
} from "./supperWrites";
import type { SupperSignUpInput } from "./supperTypes";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;

type Answer = { data: unknown; error: { code?: string } | null };
type Call = { table: string; op: string; payload: unknown; filters: [string, string, unknown][] };

/** A client whose writes answer from `answers`, keyed by "table.op" or "rpc.name", and record what was asked. */
function fake(answers: Record<string, Answer>, token: string | null = "token") {
  const calls: Call[] = [];
  const rpcs: [string, unknown][] = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
    rpc: async (name: string, args: unknown) => {
      rpcs.push([name, args]);
      return answers[`rpc.${name}`] ?? { data: null, error: null };
    },
    from(table: string) {
      const call: Call = { table, op: "", payload: undefined, filters: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ["update", "upsert", "delete"]) {
        builder[op] = (payload: unknown) => {
          call.op = op;
          call.payload = payload;
          return builder;
        };
      }
      for (const filter of ["eq", "in"]) {
        builder[filter] = (column: string, value: unknown) => {
          call.filters.push([filter, column, value]);
          return builder;
        };
      }
      builder.select = () => builder;
      builder.then = (resolve: (answer: Answer) => unknown) =>
        resolve(answers[`${table}.${call.op}`] ?? { data: [{}], error: null });
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, calls, rpcs };
}

function respond(status: number, body: string, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(body, { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const input = (fields: Partial<SupperSignUpInput> = {}): SupperSignUpInput => ({
  rotationId: "r1",
  groupId: "g1",
  format: "same_table_rotating",
  partyId: null,
  partnerId: "u2",
  canHost: true,
  seats: "8",
  preferredDateId: "d1",
  kidsWelcome: true,
  accessNotes: " Two steps ",
  pets: "",
  address: { ...NO_ADDRESS, address_line1: "12 Sample St" },
  foodNotes: " No nuts ",
  unavailable: [],
  ...fields,
});

describe("supperSignUp", () => {
  it("creates the party, then saves its answers, address and food needs in the member's org", async () => {
    const { client, calls, rpcs } = fake({ "rpc.supper_party_create": { data: "p1", error: null } });
    await expect(supperSignUp(client, viewer, input())).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([["supper_party_create", { _rotation_id: "r1", _profile_ids: ["u1", "u2"] }]]);
    const party = calls.find((c) => c.table === "supper_parties")!;
    expect(party.payload).toEqual({
      can_host: true,
      seats: 8,
      preferred_rotation_date_id: "d1",
      kids_welcome: true,
      access_notes: "Two steps",
      pets: null,
    });
    expect(party.filters).toEqual([
      ["eq", "org_id", "o1"],
      ["eq", "id", "p1"],
    ]);
    expect(calls.find((c) => c.table === "supper_party_addresses")!.op).toBe("upsert");
    expect(calls.find((c) => c.table === "supper_party_notes")!.payload).toMatchObject({ party_id: "p1", food_notes: "No nuts" });
  });

  it("clears the hosting answers, address and food needs of someone who isn't hosting", async () => {
    const { client, calls, rpcs } = fake({
      "supper_party_addresses.delete": { data: [], error: null },
      "supper_party_notes.delete": { data: [], error: null },
    });
    const result = await supperSignUp(client, viewer, input({ partyId: "p1", canHost: false, foodNotes: " " }));
    expect(result).toEqual({ ok: true });
    expect(rpcs).toEqual([]);
    expect(calls.find((c) => c.table === "supper_parties")!.payload).toEqual({
      can_host: false,
      seats: null,
      preferred_rotation_date_id: null,
      kids_welcome: null,
      access_notes: null,
      pets: null,
    });
    expect(calls.filter((c) => c.op === "delete").map((c) => c.table)).toEqual(["supper_party_addresses", "supper_party_notes"]);
  });

  it("says who is already signed up, and that sign-ups are closed", async () => {
    const taken = fake({ "rpc.supper_party_create": { data: null, error: { code: "23505" } } });
    await expect(supperSignUp(taken.client, viewer, input())).resolves.toEqual({
      ok: false,
      message: "Someone in this party is already signed up for this rotation.",
      partyId: null,
    });
    const closed = fake({ "rpc.supper_party_create": { data: null, error: { code: "SC003" } } });
    await expect(supperSignUp(closed.client, viewer, input())).resolves.toMatchObject({ message: "Sign-ups are closed." });
  });

  it("hands back the party it made when a later step is refused, so a retry saves instead of signing up again", async () => {
    const { client } = fake({
      "rpc.supper_party_create": { data: "p1", error: null },
      "supper_parties.update": { data: [], error: null },
    });
    const result = await supperSignUp(client, viewer, input());
    expect(result).toMatchObject({ ok: false, partyId: "p1" });
  });

  it("replaces the dates a host can't host for new tables, and fails on a short count", async () => {
    const ok = fake({ "rpc.supper_party_unavailable_dates_replace": { data: 2, error: null } });
    const fields = { partyId: "p1", format: "new_tables" as const, unavailable: ["d1", "d2"] };
    await expect(supperSignUp(ok.client, viewer, input(fields))).resolves.toEqual({ ok: true });
    expect(ok.rpcs).toEqual([["supper_party_unavailable_dates_replace", { _party_id: "p1", _rotation_date_ids: ["d1", "d2"] }]]);
    const short = fake({ "rpc.supper_party_unavailable_dates_replace": { data: 1, error: null } });
    await expect(supperSignUp(short.client, viewer, input(fields))).resolves.toMatchObject({ ok: false, partyId: "p1" });
  });
});

describe("filtered writes", () => {
  it("treats a write that changed no row as refused", async () => {
    const { client } = fake({ "supper_parties.update": { data: [], error: null } });
    await expect(supperWithdraw(client, viewer, "p1", "Withdraw")).resolves.toMatchObject({ ok: false });
  });

  it("withdraws the party in the member's org", async () => {
    const { client, calls } = fake({});
    await expect(supperWithdraw(client, viewer, "p1", "Withdraw")).resolves.toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ table: "supper_parties", op: "update", payload: { status: "withdrawn" } });
    expect(calls[0].filters).toContainEqual(["eq", "org_id", "o1"]);
  });

  it("saves a reply for one person at one supper", async () => {
    const { client, calls } = fake({});
    await expect(supperReply(client, viewer, "s1", "u2", "going")).resolves.toEqual({ ok: true });
    expect(calls[0].payload).toEqual({ supper_id: "s1", profile_id: "u2", status: "going" });
  });

  it("joins the waiting list, and says so when someone is already signed up", async () => {
    const ok = fake({});
    await expect(supperJoinWaitlist(ok.client, viewer, "r1", null)).resolves.toEqual({ ok: true });
    expect(ok.rpcs).toEqual([["supper_party_create", { _rotation_id: "r1", _profile_ids: ["u1"] }]]);
    const taken = fake({ "rpc.supper_party_create": { data: null, error: { code: "23505" } } });
    await expect(supperJoinWaitlist(taken.client, viewer, "r1", "u2")).resolves.toEqual({
      ok: false,
      message: "Someone in this party is already signed up for this rotation.",
    });
  });
});

describe("writes row security can refuse without an error", () => {
  const none = { data: [], error: null };

  it("removes a sign-up in the member's org, and fails when no row went", async () => {
    const landed = fake({});
    await expect(supperRemoveSignUp(landed.client, viewer, "p1")).resolves.toEqual({ ok: true });
    expect(landed.calls[0]).toMatchObject({
      table: "supper_parties",
      op: "delete",
      filters: [
        ["eq", "org_id", "o1"],
        ["eq", "id", "p1"],
      ],
    });
    const refused = fake({ "supper_parties.delete": none });
    await expect(supperRemoveSignUp(refused.client, viewer, "p1")).resolves.toMatchObject({ ok: false });
  });

  it("saves that a host can't host, and fails when no row changed", async () => {
    const landed = fake({});
    await expect(supperHostUnavailable(landed.client, viewer, "s1", true)).resolves.toEqual({ ok: true });
    expect(landed.calls[0]).toMatchObject({
      table: "suppers",
      op: "update",
      payload: { host_unavailable: true },
      filters: [
        ["eq", "org_id", "o1"],
        ["eq", "id", "s1"],
      ],
    });
    const refused = fake({ "suppers.update": none });
    await expect(supperHostUnavailable(refused.client, viewer, "s1", false)).resolves.toMatchObject({ ok: false });
  });

  it("saves a supper's length, and fails when no row changed", async () => {
    const landed = fake({});
    await expect(supperLength(landed.client, viewer, "s1", 180)).resolves.toEqual({ ok: true });
    expect(landed.calls[0]).toMatchObject({ table: "suppers", op: "update", payload: { length_minutes: 180 } });
    const refused = fake({ "suppers.update": none });
    await expect(supperLength(refused.client, viewer, "s1", 180)).resolves.toMatchObject({ ok: false });
  });
});

describe("supperSaveBringList", () => {
  const supper = { id: "s1", rotationId: "r1", groupId: "g1", tableId: "t1" };

  it("stores the changed items and clears the rest", async () => {
    const { client, calls } = fake({
      "supper_contributions.upsert": { data: [{}], error: null },
      "supper_contributions.delete": { data: [{}, {}], error: null },
    });
    const save = { supper, items: [{ partyId: "p2", item: "Salad" }], cleared: ["p3", "p4"] };
    await expect(supperSaveBringList(client, viewer, save)).resolves.toEqual({ ok: true });
    expect(calls[0].payload).toEqual([
      { supper_id: "s1", party_id: "p2", rotation_id: "r1", group_id: "g1", table_id: "t1", item: "Salad" },
    ]);
    expect(calls[1].filters).toEqual([
      ["eq", "org_id", "o1"],
      ["eq", "supper_id", "s1"],
      ["in", "party_id", ["p3", "p4"]],
    ]);
  });

  it("fails when fewer rows came back than were sent", async () => {
    const { client } = fake({ "supper_contributions.delete": { data: [{}], error: null } });
    const result = await supperSaveBringList(client, viewer, { supper, items: [], cleared: ["p3", "p4"] });
    expect(result).toMatchObject({ ok: false, changed: true });
  });

  it("asks nothing when nothing changed", async () => {
    const { client, calls } = fake({});
    await expect(supperSaveBringList(client, viewer, { supper, items: [], cleared: [] })).resolves.toEqual({ ok: true });
    expect(calls).toEqual([]);
  });
});

describe("supperMove", () => {
  it("moves through the web app as the member and reports the emails", async () => {
    const fetchMock = respond(200, JSON.stringify({ sent: 3, capped: false, unsent: false }));
    const result = await supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z");
    expect(result).toMatchObject({ ok: true, notice: { kind: "success" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/supper-club\/suppers\/s1\/move$/);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ startsAt: "2031-01-05T23:30:00.000Z" }));
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("shows the sentence the web app wrote for a date it won't take", async () => {
    respond(400, JSON.stringify({ error: "Pick a date in the future." }));
    await expect(supperMove(fake({}).client, "s1", "2020-01-01T00:00:00.000Z")).resolves.toEqual({
      ok: false,
      message: "Pick a date in the future.",
    });
  });

  it("shows the web app's sentence for a supper that can no longer be moved", async () => {
    respond(409, JSON.stringify({ error: "This supper has already started." }));
    await expect(supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z")).resolves.toEqual({
      ok: false,
      message: "This supper has already started.",
    });
  });

  it("uses its own words for a refusal the web app wrote none for the mover", async () => {
    respond(404, JSON.stringify({ error: "Not found" }));
    const result = await supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z");
    expect(result.ok).toBe(false);
    expect(result).not.toMatchObject({ message: "Not found" });
  });

  it("says how many emails wait for the daily email limit to reset", async () => {
    respond(200, JSON.stringify({ sent: 0, queued: 2, capped: false, unsent: false }));
    await expect(supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z")).resolves.toEqual({
      ok: true,
      notice: { kind: "success", text: "Supper moved. 2 emails go out when the daily email limit resets." },
    });
  });

  it("says nothing was sent when the date did not change, and warns when an email could not go", async () => {
    respond(200, JSON.stringify({ sent: 0, capped: false, unsent: false, unchanged: true }));
    const same = await supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z");
    expect(same).toEqual({ ok: true, notice: movedNotice("Supper moved.", { sent: 0, capped: false, unsent: false, unchanged: true }) });

    respond(200, JSON.stringify({ sent: 2, capped: false, unsent: true }));
    const short = await supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z");
    expect(short).toMatchObject({ ok: true, notice: { kind: "warning" } });
    respond(200, JSON.stringify({ sent: 0, capped: true, unsent: true }));
    await expect(supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z")).resolves.toMatchObject({
      ok: true,
      notice: { kind: "warning" },
    });
  });

  it("fails on the sign-in page a refused request is redirected to", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(supperMove(fake({}).client, "s1", "2031-01-05T23:30:00.000Z")).resolves.toMatchObject({ ok: false });
  });

  it("fails without a session and asks nothing", async () => {
    const fetchMock = respond(200, "{}");
    await expect(supperMove(fake({}, null).client, "s1", "2031-01-05T23:30:00.000Z")).resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("supperFeedLink", () => {
  it("builds the calendar link from the token the web app makes", async () => {
    respond(200, JSON.stringify({ token: "a b" }));
    const result = await supperFeedLink(fake({}).client);
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.url).toMatch(/\/api\/supper-club\/feed\.ics\?token=a%20b$/);
  });

  it("fails on an answer with no token", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(supperFeedLink(fake({}).client)).resolves.toMatchObject({ ok: false });
  });
});
