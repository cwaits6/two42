import type { SupabaseClient } from "@supabase/supabase-js";

import { NO_ADDRESS } from "@/shared/hostingFields";

import {
  ANOTHER_ROTATION,
  DATE_OUTSIDE,
  supperDateAdd,
  supperDateDelete,
  supperDateMove,
  supperDatesPropose,
  supperDraftSave,
  supperHostingDetails,
  supperPartyAdd,
  supperPartyRemove,
  supperPublish,
  supperRotationAdd,
  supperRotationDelete,
  supperRotationEnd,
  supperRotationOpen,
  supperRotationSave,
} from "./supperLeaderWrites";
import type { RotationColumns } from "./supperLeaderTypes";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;

type Answer = { data: unknown; error: { code?: string } | null };
type Call = { table: string; op: string; payload: unknown; options: unknown; filters: [string, string, unknown][] };

/** A client whose writes answer from `answers`, keyed by "table.op" or "rpc.name", and record what was asked. */
function fake(answers: Record<string, Answer> = {}, token: string | null = "token") {
  const calls: Call[] = [];
  const rpcs: [string, unknown][] = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
    rpc: async (name: string, args: unknown) => {
      rpcs.push([name, args]);
      return answers[`rpc.${name}`] ?? { data: null, error: null };
    },
    from(table: string) {
      const call: Call = { table, op: "", payload: undefined, options: undefined, filters: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ["insert", "update", "upsert", "delete"]) {
        builder[op] = (payload: unknown, options: unknown) => {
          call.op = op;
          call.payload = payload;
          call.options = options;
          return builder;
        };
      }
      builder.eq = (column: string, value: unknown) => {
        call.filters.push(["eq", column, value]);
        return builder;
      };
      builder.select = () => builder;
      builder.then = (resolve: (answer: Answer) => unknown) =>
        resolve(answers[`${table}.${call.op}`] ?? { data: [{ id: "new" }], error: null });
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, calls, rpcs };
}

function respond(status: number, body: unknown) {
  const fetchMock = jest.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const sent = { sent: 3, unsent: false };
const DRAFT = { version: 1 as const, seed: 3, tables: [] };

describe("the writes that tell the tables go through the web app", () => {
  it("moves a date with the member's token and the web's notice", async () => {
    const fetchMock = respond(200, sent);
    const { client, calls } = fake();
    await expect(supperDateMove(client, "d1", "2027-01-09T23:00:00.000Z")).resolves.toEqual({
      ok: true,
      notice: { kind: "success", text: "Date moved." },
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/supper-club\/rotation-dates\/d1\/move$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ startsAt: "2027-01-09T23:00:00.000Z" });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    // Never a direct write, which would tell nobody.
    expect(calls).toEqual([]);
  });

  it("shows the route's own sentence for a refused move, and the web's words otherwise", async () => {
    respond(400, { error: "A date whose suppers have happened stays." });
    await expect(supperDateMove(fake().client, "d1", "x")).resolves.toEqual({
      ok: false,
      message: "A date whose suppers have happened stays.",
    });
    respond(500, { error: "Something went wrong" });
    await expect(supperDateMove(fake().client, "d1", "x")).resolves.toEqual({
      ok: false,
      message: "Couldn't move the date. Try again.",
    });
  });

  it("says when the emails about a moved date wait for the limit to reset", async () => {
    respond(200, { sent: 2, queued: 4, unsent: false });
    await expect(supperDateMove(fake().client, "d1", "x")).resolves.toEqual({
      ok: true,
      notice: {
        kind: "success",
        text: "Date moved. 4 emails go out when the daily email limit resets.",
      },
    });
  });

  it("deletes a date through its route", async () => {
    const fetchMock = respond(200, { sent: 1, unsent: true });
    await expect(supperDateDelete(fake().client, "d1")).resolves.toEqual({
      ok: true,
      notice: { kind: "warning", text: "Date deleted. Some people weren't told. Let the tables know their supper is off." },
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/supper-club\/rotation-dates\/d1$/);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("deletes a rotation through its route at the stage confirmed, never directly", async () => {
    const fetchMock = respond(200, { sent: 0, unsent: true });
    const { client, calls } = fake();
    await expect(supperRotationDelete(client, "r1", "open")).resolves.toEqual({
      ok: true,
      notice: { kind: "warning", text: "Rotation deleted. Nobody was told. Let the people signed up know it's off." },
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/supper-club\/rotations\/r1\?status=open$/);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("DELETE");
    expect(calls).toEqual([]);
  });

  it("says a rotation moved on in the route's words, and any other refusal in one sentence", async () => {
    respond(409, { error: "The rotation has changed. Refresh and try again." });
    await expect(supperRotationDelete(fake().client, "r1", "open")).resolves.toEqual({
      ok: false,
      message: "The rotation has changed. Refresh and try again.",
    });
    respond(404, { error: "Not found" });
    await expect(supperRotationDelete(fake().client, "r1", "open")).resolves.toEqual({
      ok: false,
      message: "Couldn't delete the rotation. Try again.",
    });
  });

  it("waits for a rotation's delete as long as its route may send", async () => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      global.fetch = jest.fn((_url: string, init?: RequestInit) => {
        signal = init?.signal;
        return new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      }) as unknown as typeof fetch;
      const answer = supperRotationDelete(fake().client, "r1", "open");
      await jest.advanceTimersByTimeAsync(59_000);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(2_000);
      await expect(answer).resolves.toMatchObject({ ok: false });
    } finally {
      jest.useRealTimers();
    }
  });

  it("publishes through its route, with the count of changed tables", async () => {
    const fetchMock = respond(200, { changed: 4, ...sent });
    await expect(supperPublish(fake().client, "r1", DRAFT)).resolves.toEqual({
      ok: true,
      notice: { kind: "success", text: "Tables published. 3 people were told." },
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/supper-club\/rotations\/r1\/publish$/);
    respond(400, { error: "Check the tables and try again." });
    await expect(supperPublish(fake().client, "r1", DRAFT)).resolves.toEqual({ ok: false, message: "Check the tables and try again." });
    respond(409, { error: "The rotation has changed. Refresh and try again." });
    const refused = await supperPublish(fake().client, "r1", DRAFT);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? "" : refused.message).toMatch(/^Couldn't publish the tables\./);
  });

  it("sends the confirmed draft, and asks for the current one when the tables changed since", async () => {
    const fetchMock = respond(409, {
      error: "The tables changed since you confirmed them. Check them and publish again.",
      tablesChanged: true,
    });
    await expect(supperPublish(fake().client, "r1", DRAFT)).resolves.toEqual({
      ok: false,
      message: "The tables changed since you confirmed them. Check them and publish again.",
      reload: true,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ draft: DRAFT });
  });

  it("sends nothing without a session", async () => {
    const fetchMock = respond(200, sent);
    const answer = await supperDateDelete(fake({}, null).client, "d1");
    expect(answer).toEqual({ ok: false, message: "Couldn't delete the date. Try again." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const row: RotationColumns = {
  title: "Spring 2027",
  format: "same_table_one_host",
  starts_on: "2027-03-01",
  ends_on: "2027-06-30",
  length_months: 4,
  repeat_kind: "weeks",
  repeat_weeks: 4,
  repeat_week_of_month: null,
  weekday: 6,
  default_start_time: "18:00",
  table_size_min: 6,
  table_size_max: 8,
  signup_closes_on: "2027-02-20",
  allow_back_to_back_hosting: false,
  bring_list_enabled: true,
};

describe("the rotation's own writes, as the signed-in member", () => {
  it("adds a rotation, then its proposed dates", async () => {
    const { client, calls } = fake({ "supper_rotation_dates.insert": { data: [{}, {}], error: null } });
    await expect(supperRotationAdd(client, viewer, "g1", row, "r0", ["a", "b"])).resolves.toEqual({
      ok: true,
      rotationId: "new",
      datesAdded: true,
    });
    expect(calls[0].payload).toEqual({ ...row, group_id: "g1", created_by: "u1", previous_rotation_id: "r0" });
    expect(calls[1].payload).toEqual([
      { rotation_id: "new", group_id: "g1", starts_at: "a" },
      { rotation_id: "new", group_id: "g1", starts_at: "b" },
    ]);
  });

  it("says the rotation was added when its dates weren't", async () => {
    const { client } = fake({ "supper_rotation_dates.insert": { data: [{}], error: null } });
    await expect(supperRotationAdd(client, viewer, "g1", row, null, ["a", "b"])).resolves.toMatchObject({ datesAdded: false });
  });

  it("scopes every update and delete to the member's church", async () => {
    const { client, calls } = fake();
    await supperRotationSave(client, viewer, "r1", { title: "New" });
    await supperRotationEnd(client, viewer, "r1");
    await supperPartyRemove(client, viewer, "p1", false);
    for (const call of calls) expect(call.filters).toContainEqual(["eq", "org_id", "o1"]);
    expect(calls.map((c) => c.op)).toEqual(["update", "update", "delete"]);
  });

  it("refuses to open sign-ups beside another running rotation in the web's words", async () => {
    const { client } = fake({ "supper_rotations.update": { data: null, error: { code: "23505" } } });
    await expect(supperRotationOpen(client, viewer, "r1")).resolves.toEqual({ ok: false, message: ANOTHER_ROTATION });
  });

  it("treats a write that matched no row as a failure", async () => {
    const { client } = fake({ "supper_rotations.update": { data: [], error: null } });
    await expect(supperRotationEnd(client, viewer, "r1")).resolves.toEqual({
      ok: false,
      message: "Couldn't end the rotation. Try again.",
    });
  });

  it("adds a date, refusing one outside the rotation", async () => {
    const { client, calls } = fake();
    await expect(supperDateAdd(client, "r1", "g1", "2027-03-06T00:00:00.000Z")).resolves.toEqual({ ok: true });
    expect(calls[0].payload).toEqual({ rotation_id: "r1", group_id: "g1", starts_at: "2027-03-06T00:00:00.000Z" });
    const outside = fake({ "supper_rotation_dates.insert": { data: null, error: { code: "SC004" } } });
    await expect(supperDateAdd(outside.client, "r1", "g1", "x")).resolves.toEqual({ ok: false, message: DATE_OUTSIDE });
  });

  it("proposes dates again only when every date was replaced", async () => {
    const { client, rpcs } = fake({ "rpc.supper_rotation_dates_replace": { data: 2, error: null } });
    await expect(supperDatesPropose(client, "r1", ["a", "b"])).resolves.toEqual({ ok: true });
    expect(rpcs).toEqual([["supper_rotation_dates_replace", { _rotation_id: "r1", _starts_at: ["a", "b"] }]]);
    await expect(supperDatesPropose(client, "r1", ["a"])).resolves.toEqual({
      ok: false,
      message: "Couldn't replace the dates. Try again.",
    });
  });

  it("keeps the draft by rotation", async () => {
    const { client, calls } = fake({ "supper_drafts.upsert": { data: [{}], error: null } });
    const draft = { version: 1 as const, seed: 4, tables: [] };
    await expect(supperDraftSave(client, "r1", "g1", draft)).resolves.toEqual({ ok: true });
    expect(calls[0].payload).toEqual({ rotation_id: "r1", group_id: "g1", body: draft });
    expect(calls[0].options).toEqual({ onConflict: "rotation_id" });
  });

  it("saves a stand-in host's address before marking them a host", async () => {
    const { client, calls } = fake();
    const address = { ...NO_ADDRESS, address_line1: " 1 Main St " };
    await supperHostingDetails(client, viewer, { party: { id: "p1", names: "Ethan" }, rotationId: "r1", groupId: "g1", seats: "6", address });
    expect(calls.map((c) => c.table)).toEqual(["supper_party_addresses", "supper_parties"]);
    expect(calls[0].payload).toMatchObject({ party_id: "p1", address_line1: "1 Main St" });
    expect(calls[1].payload).toEqual({ can_host: true, seats: 6 });

    const failed = fake({ "supper_party_addresses.upsert": { data: [], error: null } });
    await expect(
      supperHostingDetails(failed.client, viewer, { party: { id: "p1", names: "Ethan" }, rotationId: "r1", groupId: "g1", seats: "6", address }),
    ).resolves.toEqual({ ok: false, message: "Couldn't save the hosting details. Try again." });
    expect(failed.calls.map((c) => c.table)).toEqual(["supper_party_addresses"]);
  });

  it("adds a party through the database's own check, and withdraws one from published tables", async () => {
    const { client, rpcs, calls } = fake({ "rpc.supper_party_create": { data: null, error: { code: "23505" } } });
    await expect(supperPartyAdd(client, "r1", ["a", "b"])).resolves.toEqual({
      ok: false,
      message: "Someone in this party is already signed up for this rotation.",
    });
    expect(rpcs[0]).toEqual(["supper_party_create", { _rotation_id: "r1", _profile_ids: ["a", "b"] }]);
    await supperPartyRemove(client, viewer, "p1", true);
    expect(calls[0]).toMatchObject({ op: "update", payload: { status: "withdrawn" } });
  });
});
