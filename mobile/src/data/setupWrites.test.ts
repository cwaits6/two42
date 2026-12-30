import type { SupabaseClient } from "@supabase/supabase-js";

import { addOwnHousehold, findHouseholds, finishSetup, type SetupSave } from "./setupWrites";
import type { Viewer } from "./types";

const HOUSEHOLD = "f0000000-0000-0000-0000-000000000001";
const AVA = "a0000000-0000-0000-0000-000000000101";
const NOAH = "a0000000-0000-0000-0000-000000000102";

const viewer: Viewer = {
  userId: "a0000000-0000-0000-0000-000000000199",
  orgId: "0a000000-0000-0000-0000-000000000001",
  role: "member",
  setupCompleted: false,
  firstName: "Riley",
  preferredName: null,
  lastName: "Sampleton",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: null,
};

function sessionClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(body, { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("findHouseholds", () => {
  it("posts the last name as the member and returns the households the route offers", async () => {
    const fetchMock = respond(
      200,
      JSON.stringify({
        matches: [
          {
            id: HOUSEHOLD,
            family_name: "Sampleton Family",
            members: [
              { id: AVA, name: "Ava Sampleton", relationship: "primary", can_link: true, in_family: false },
              { name: "Mia Sampleton", relationship: "child", can_link: true },
            ],
          },
        ],
      }),
    );
    await expect(findHouseholds(sessionClient("token"), "Sampleton")).resolves.toEqual({
      ok: true,
      matches: [
        {
          id: HOUSEHOLD,
          family_name: "Sampleton Family",
          members: [
            { id: AVA, name: "Ava Sampleton", relationship: "primary", can_link: true, in_family: false },
            // Listed without an account: there is nobody to ask.
            { id: "", name: "Mia Sampleton", relationship: "child", can_link: false, in_family: false },
          ],
        },
      ],
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/profile\/resolve-family$/);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ last_name: "Sampleton" }));
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("finds none when the route answers with no matches", async () => {
    respond(200, JSON.stringify({ matches: [] }));
    await expect(findHouseholds(sessionClient("token"), "Nobody")).resolves.toEqual({ ok: true, matches: [] });
  });

  it("says to sign in again when the route answers 401 or there is no session", async () => {
    const message = "Couldn't search for your household. Sign in again, then try again.";
    respond(401, JSON.stringify({ error: "Unauthorized" }));
    await expect(findHouseholds(sessionClient("token"), "Sampleton")).resolves.toEqual({ ok: false, message });
    await expect(findHouseholds(sessionClient(null), "Sampleton")).resolves.toEqual({ ok: false, message });
  });

  it("fails when the query fails", async () => {
    respond(500, JSON.stringify({ error: "Query failed" }));
    await expect(findHouseholds(sessionClient("token"), "Sampleton")).resolves.toEqual({
      ok: false,
      message: "Couldn't search for your household. Try again.",
    });
  });

  it("fails on the sign-in page a refused request is redirected to", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(findHouseholds(sessionClient("token"), "Sampleton")).resolves.toEqual({
      ok: false,
      message: "Couldn't search for your household. Try again.",
    });
  });

  it("says to check the connection when the request never gets an answer", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(findHouseholds(sessionClient("token"), "Sampleton")).resolves.toEqual({
      ok: false,
      message: "Couldn't search for your household. Check your connection and try again.",
    });
  });
});

describe("addOwnHousehold", () => {
  const rpcClient = (result: { data: unknown; error: unknown }) => {
    const rpc = jest.fn(async () => result);
    return { client: { rpc } as unknown as SupabaseClient, rpc };
  };

  it("adds the household through the function that also puts the member in it", async () => {
    const { client, rpc } = rpcClient({ data: HOUSEHOLD, error: null });
    await expect(addOwnHousehold(client, "Sampleton Family")).resolves.toEqual({ ok: true, id: HOUSEHOLD });
    expect(rpc).toHaveBeenCalledWith("create_own_household", { _family_name: "Sampleton Family" });
  });

  it("fails on an error and on an answer with no id", async () => {
    const failed = { ok: false, message: "Couldn't add the household. Try again." };
    await expect(addOwnHousehold(rpcClient({ data: null, error: { code: "42501" } }).client, "X Family")).resolves.toEqual(failed);
    await expect(addOwnHousehold(rpcClient({ data: null, error: null }).client, "X Family")).resolves.toEqual(failed);
  });
});

type Call = { table: string; op: string; payload?: unknown; options?: unknown; filters: [string, ...unknown[]][] };

/**
 * A client that records every statement and answers each from `answers`, keyed
 * "<table>.<op>" and, for a profiles update, by the column it writes.
 */
function recordingClient(answers: Record<string, { data?: unknown; error?: unknown }> = {}) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const start = (op: string, payload?: unknown, options?: unknown) => {
      const call: Call = { table, op, payload, options, filters: [] };
      calls.push(call);
      const key =
        table === "profiles" && op === "update" && payload && "setup_completed" in (payload as object)
          ? "profiles.finish"
          : `${table}.${op}`;
      const answer = { data: [{ id: "row" }], error: null, ...answers[key] };
      const chain: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve),
      };
      for (const method of ["eq", "not", "limit", "select", "maybeSingle"]) {
        chain[method] = (...args: unknown[]) => {
          call.filters.push([method, ...args]);
          return chain;
        };
      }
      return chain;
    };
    return {
      update: (payload: unknown) => start("update", payload),
      upsert: (payload: unknown, options: unknown) => start("upsert", payload, options),
      select: (columns: string) => start("select", columns),
    };
  };
  const rpc = async (name: string, args: unknown) => {
    calls.push({ table: name, op: "rpc", payload: args, filters: [] });
    return { data: null, error: null, ...answers[`${name}.${(args as { _person_id?: string })._person_id}`] };
  };
  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}

const save: SetupSave = {
  profile: {
    first_name: "Riley",
    last_name: "Sampleton",
    preferred_name: null,
    birth_month: 3,
    birth_day: 14,
    birth_year: null,
    phone_mobile: "+15551234567",
    phone_home: null,
    phone_work: null,
    hide_email: false,
    gender: null,
    family_id: HOUSEHOLD,
    occupation: "Teacher",
    employer: null,
  },
  removesBirthday: false,
  anniversary: null,
  people: [],
};

const SPOUSE_KEY = "5f0c2f6e-3a44-4a6e-9a51-0d6c1b7e8f90";
const spouse = { key: SPOUSE_KEY, first_name: "Sam", last_name: null, birth_month: null, birth_day: null, birth_year: null, relationship: "spouse" as const };

const steps = (calls: Call[]) => calls.map((call) => `${call.table}.${call.op}`);

describe("finishSetup", () => {
  it("saves the profile, then marks setup finished, on the member's own row", async () => {
    const { client, calls } = recordingClient();
    await expect(finishSetup(client, viewer, save)).resolves.toEqual({ ok: true, birthdayKept: false, familyFailed: false });
    expect(steps(calls)).toEqual(["profiles.update", "profiles.update"]);
    expect(calls[0].payload).toEqual(save.profile);
    expect(calls[1].payload).toEqual({ setup_completed: true });
    for (const call of calls) expect(call.filters).toContainEqual(["eq", "id", viewer.userId]);
  });

  it("writes a joined household and the relationship in one update", async () => {
    const { client, calls } = recordingClient();
    await finishSetup(client, viewer, { ...save, profile: { ...save.profile, relationship: "child" } });
    expect(calls[0].payload).toMatchObject({ family_id: HOUSEHOLD, relationship: "child" });
  });

  it("stores the anniversary and the listed people before the flag, each in the member's church", async () => {
    const { client, calls } = recordingClient();
    const anniversary = { anniversary_month: 6, anniversary_day: 12, anniversary_year: null };
    await finishSetup(client, viewer, { ...save, anniversary, people: [spouse] });
    expect(steps(calls)).toEqual(["profiles.update", "family_units.update", "family_members.upsert", "profiles.update"]);
    expect(calls[1].payload).toEqual(anniversary);
    expect(calls[1].filters).toEqual([
      ["eq", "org_id", viewer.orgId],
      ["eq", "id", HOUSEHOLD],
      ["select", "id"],
    ]);
    const { key, ...columns } = spouse;
    expect(calls[2].payload).toEqual([{ ...columns, family_id: HOUSEHOLD, is_class_member: false, setup_key: key }]);
  });

  it("clears the claimed household record's birthday first and says when the record kept it", async () => {
    const { client, calls } = recordingClient({ "family_members.select": { data: [{ id: "kept" }] } });
    await expect(finishSetup(client, viewer, { ...save, removesBirthday: true })).resolves.toEqual({
      ok: true,
      birthdayKept: true,
      familyFailed: false,
    });
    expect(steps(calls).slice(0, 3)).toEqual(["family_members.update", "family_members.select", "profiles.update"]);
    expect(calls[0].payload).toEqual({ birth_month: null, birth_day: null, birth_year: null });
    for (const call of calls.slice(0, 2)) {
      expect(call.filters).toEqual(
        expect.arrayContaining([
          ["eq", "org_id", viewer.orgId],
          ["eq", "claimed_profile_id", viewer.userId],
        ]),
      );
    }
  });

  it("reports no kept birthday when the claimed record is clear", async () => {
    const { client } = recordingClient({ "family_members.select": { data: [] } });
    await expect(finishSetup(client, viewer, { ...save, removesBirthday: true })).resolves.toEqual({
      ok: true,
      birthdayKept: false,
      familyFailed: false,
    });
  });

  const failed = (profileSaved: boolean | null, peopleSaved: boolean) => ({
    ok: false,
    message: "Couldn't finish setting up your profile. Try again.",
    profileSaved,
    peopleSaved,
  });

  it.each([
    ["the profile save errors", false, { "profiles.update": { error: { code: "42501" } } }],
    ["the profile save matches no row", false, { "profiles.update": { data: [] } }],
    ["the anniversary save errors", true, { "family_units.update": { error: { code: "42501" } } }],
    ["the anniversary save matches no row", true, { "family_units.update": { data: [] } }],
    ["the people save errors", true, { "family_members.upsert": { error: { code: "42501" } } }],
  ])("never marks setup finished when %s, and says whether the profile was stored", async (_name, profileSaved, answers) => {
    const { client, calls } = recordingClient(answers);
    const anniversary = { anniversary_month: 6, anniversary_day: 12, anniversary_year: null };
    await expect(finishSetup(client, viewer, { ...save, anniversary, people: [spouse] })).resolves.toEqual(failed(profileSaved, false));
    expect(calls.some((call) => call.payload && "setup_completed" in (call.payload as object))).toBe(false);
  });

  it.each([
    ["was stored although its answer was lost", true, { data: { family_id: HOUSEHOLD } }],
    ["may have been stored, since that can't be read", true, { data: null, error: { code: "" } }],
    ["wasn't stored", false, { data: { family_id: null } }],
  ])("says when a failed save's join %s", async (_name, profileSaved, read) => {
    const { client, calls } = recordingClient({ "profiles.update": { error: { code: "" } }, "profiles.select": read });
    const join = { ...save, profile: { ...save.profile, relationship: "child" as const } };
    await expect(finishSetup(client, viewer, join)).resolves.toEqual(failed(profileSaved, false));
    expect(steps(calls)).toEqual(["profiles.update", "profiles.select"]);
    expect(calls[1].filters).toContainEqual(["eq", "id", viewer.userId]);
  });

  it("sends each listed person with their key, and has the database skip a key the household already holds", async () => {
    const { client, calls } = recordingClient();
    await finishSetup(client, viewer, { ...save, people: [spouse] });
    await finishSetup(client, viewer, { ...save, people: [spouse] });
    const sent = calls.filter((call) => call.table === "family_members" && call.op === "upsert");
    expect(sent).toHaveLength(2);
    for (const call of sent) {
      expect(call.payload).toEqual([
        {
          family_id: HOUSEHOLD,
          first_name: "Sam",
          last_name: null,
          birth_month: null,
          birth_day: null,
          birth_year: null,
          relationship: "spouse",
          is_class_member: false,
          setup_key: SPOUSE_KEY,
        },
      ]);
      expect(call.options).toEqual({ onConflict: "org_id,family_id,setup_key", ignoreDuplicates: true });
    }
  });

  it("stops before the profile when the claimed birthday can't be cleared", async () => {
    const { client, calls } = recordingClient({ "family_members.update": { error: { code: "42501" } } });
    await expect(finishSetup(client, viewer, { ...save, removesBirthday: true })).resolves.toEqual(failed(null, false));
    expect(steps(calls)).toEqual(["family_members.update"]);
  });

  it.each([
    ["errors", { error: { code: "42501" } }],
    ["matches no row", { data: [] }],
  ])("says the people were stored when the last write %s, so a retry leaves them out", async (_name, answer) => {
    const { client } = recordingClient({ "profiles.finish": answer });
    await expect(finishSetup(client, viewer, { ...save, people: [spouse] })).resolves.toEqual(failed(true, true));
  });

  it("sends one family request for each person chosen, after setup is finished", async () => {
    const { client, calls } = recordingClient();
    const family = { lastName: "Sampleton", asks: [{ personId: AVA, is: "parent" as const }, { personId: NOAH, is: "child" as const }] };
    await expect(finishSetup(client, viewer, { ...save, family })).resolves.toMatchObject({ ok: true, familyFailed: false });
    expect(steps(calls)).toEqual(["profiles.update", "profiles.update", "family_link_ask_in_setup.rpc", "family_link_ask_in_setup.rpc"]);
    expect(calls.slice(2).map((call) => call.payload)).toEqual([
      { _person_id: AVA, _asked_is: "parent", _last_name: "Sampleton" },
      { _person_id: NOAH, _asked_is: "child", _last_name: "Sampleton" },
    ]);
  });

  it("finishes setup when a family request can't be sent, and says so", async () => {
    const { client, calls } = recordingClient({ [`family_link_ask_in_setup.${AVA}`]: { error: { code: "FL001" } } });
    const family = { lastName: "Sampleton", asks: [{ personId: AVA, is: "parent" as const }, { personId: NOAH, is: "parent" as const }] };
    await expect(finishSetup(client, viewer, { ...save, family })).resolves.toEqual({ ok: true, birthdayKept: false, familyFailed: true });
    expect(steps(calls).filter((step) => step === "family_link_ask_in_setup.rpc")).toHaveLength(2);
  });

  it("sends no family request when setup itself doesn't finish", async () => {
    const { client, calls } = recordingClient({ "profiles.finish": { error: { code: "XX000" } } });
    const family = { lastName: "Sampleton", asks: [{ personId: AVA, is: "parent" as const }] };
    await expect(finishSetup(client, viewer, { ...save, family })).resolves.toMatchObject({ ok: false });
    expect(steps(calls)).not.toContain("family_link_ask_in_setup.rpc");
  });
});
