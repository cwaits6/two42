import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import {
  addListedPerson,
  deleteAdminHousehold,
  readAdminHousehold,
  readAdminHouseholds,
  removeListedPerson,
  saveAdminHousehold,
  saveListedPerson,
} from "./churchAdminHouseholds";
import type { HouseholdPayload, ListedPersonInput } from "./churchHouseholdsBackend";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { Viewer } from "./types";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));

const viewer = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;

const row = (id: string, family_name: string) => ({
  id,
  family_name,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  phone_home: null,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
});

const payload: HouseholdPayload = {
  family_name: "Okafor",
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  phone_home: null,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
};

const person: ListedPersonInput = {
  first_name: "Ruth",
  last_name: "Okafor",
  relationship: "child",
  birth_month: 3,
  birth_day: 14,
  birth_year: null,
};

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: unknown) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("readAdminHouseholds", () => {
  it("reads the church's households with the members whose profile names each, never an address", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "family_units"
        ? ok([row("h1", "Lee"), row("h2", "Okafor")])
        : ok([{ id: "p1", first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null, family_id: "h1" }]),
    );
    const households = await readAdminHouseholds(client, viewer);
    expect(households.map((h) => [h.family_name, h.members.map((m) => m.first_name)])).toEqual([
      ["Lee", ["Ann"]],
      ["Okafor", []],
    ]);
    const profiles = statements.find((s) => s.table === "profiles")!;
    expect(profiles.columns).toBe("id, first_name, last_name, preferred_name, suffix, family_id");
    expect(has(profiles, "not", "family_id", "is", null)).toBe(true);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("throws a failed read instead of showing a short list", async () => {
    const { client } = recordingClient((s) => (s.table === "profiles" ? failed() : ok([])));
    await expect(readAdminHouseholds(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readAdminHousehold", () => {
  it("reads one household, its members and the people listed without an account", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "family_units"
        ? ok(row("h1", "Lee"))
        : s.table === "profiles"
          ? ok([{ id: "p1", first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null, family_id: "h1" }])
          : ok([{ id: "f1", first_name: "Sam", last_name: "Lee", relationship: "child", birth_month: null, birth_day: null, birth_year: null, claimed_profile_id: null }]),
    );
    const detail = await readAdminHousehold(client, viewer, "h1");
    expect(detail?.household.members.map((m) => m.id)).toEqual(["p1"]);
    expect(detail?.people.map((p) => p.id)).toEqual(["f1"]);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("is null for a household the church doesn't have", async () => {
    const { client } = recordingClient((s) => (s.table === "family_units" ? ok(null) : ok([])));
    expect(await readAdminHousehold(client, viewer, "h9")).toBeNull();
  });

  it("throws when the people listed without an account can't be read", async () => {
    const { client } = recordingClient((s) => (s.table === "family_members" ? failed() : s.table === "family_units" ? ok(row("h1", "Lee")) : ok([])));
    await expect(readAdminHousehold(client, viewer, "h1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("saveAdminHousehold", () => {
  it("adds a household in the church and returns its id", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "h3" }]));
    expect(await saveAdminHousehold(client, viewer, null, payload)).toEqual({ ok: true, id: "h3" });
    expect(statements[0]).toEqual(expect.objectContaining({ table: "family_units", op: "insert", values: { ...payload, org_id: "o1" }, columns: "id" }));
  });

  it("saves an existing household and checks it landed", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "h1" }]));
    expect(await saveAdminHousehold(client, viewer, "h1", payload)).toEqual({ ok: true, id: "h1" });
    expect(statements[0].op).toBe("update");
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "id", "h1")).toBe(true);
  });

  it("fails a save that touched no row, as the web says it", async () => {
    const { client } = recordingClient(() => ok([]));
    expect(await saveAdminHousehold(client, viewer, "h1", payload)).toEqual({ ok: false, message: "Couldn't save the household. Try again." });
  });
});

describe("deleteAdminHousehold", () => {
  it("deletes the household in the church", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "h1" }]));
    expect(await deleteAdminHousehold(client, viewer, "h1")).toEqual({ ok: true });
    expect(statements[0]).toEqual(expect.objectContaining({ table: "family_units", op: "delete", columns: "id" }));
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("never reads a delete that matched nothing as success", async () => {
    const { client } = recordingClient(() => ok([]));
    expect(await deleteAdminHousehold(client, viewer, "h1")).toEqual({ ok: false, message: "Couldn't delete the household. Try again." });
  });
});

describe("people listed without an account", () => {
  it("adds through the web's route", async () => {
    const fetchMock = respond(201, { data: { id: "f1" } });
    expect(await addListedPerson(webClient("t"), "h1", person)).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/family-members");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ family_id: "h1", ...person });
  });

  it("saves through the web's route", async () => {
    const fetchMock = respond(200, { data: { id: "f1" } });
    expect(await saveListedPerson(webClient("t"), "f1", person)).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("https://two42.io/api/admin/family-members/f1");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("PATCH");
  });

  it("puts a refused name on its field", async () => {
    respond(400, { fieldErrors: { first_name: "Enter a first name." } });
    expect(await addListedPerson(webClient("t"), "h1", person)).toEqual({ ok: false, message: "Enter a first name.", field: "first_name" });
  });

  it("says why a save failed, and a sign-in page is not success", async () => {
    respond(404, { error: "Not found" });
    expect(await saveListedPerson(webClient("t"), "f1", person)).toEqual({ ok: false, message: "Couldn't save Ruth. Try again." });
    respond(200, {});
    expect(await saveListedPerson(webClient("t"), "f1", person)).toEqual({ ok: false, message: "Couldn't save Ruth. Sign in again, then try again." });
    expect(await addListedPerson(webClient(null), "h1", person)).toEqual({ ok: false, message: "Couldn't add Ruth. Sign in again, then try again." });
  });

  it("removes through the web's route", async () => {
    const fetchMock = respond(200, { success: true });
    expect(await removeListedPerson(webClient("t"), { id: "f1", first_name: "Ruth" })).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("never reads a removal that matched no one as success, and asks for a reread", async () => {
    respond(404, { error: "Not found" });
    expect(await removeListedPerson(webClient("t"), { id: "f1", first_name: "Ruth" })).toEqual({
      ok: false,
      message: "Couldn't remove Ruth. Try again.",
      changed: true,
    });
  });

  it("asks for a reread when no answer came, since the removal may have landed", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    expect(await removeListedPerson(webClient("t"), { id: "f1", first_name: "Ruth" })).toEqual({
      ok: false,
      message: "Couldn't remove Ruth. Check your connection and try again.",
      changed: true,
    });
  });
});
