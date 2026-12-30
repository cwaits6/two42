import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import {
  approveAccessRequest,
  approveGroupRequest,
  createSupabaseChurchAdmin,
  invitePerson,
  readChurchHouseholds,
  readChurchMember,
  readChurchPeople,
  readChurchRequests,
  readHouseholdsWithPrimary,
  readRequestsWaiting,
  saveChurchMember,
  setChurchRole,
} from "./churchAdminSupabase";
import { failed, has, ok, pagingClient, type Result, type Statement } from "./recordingClient";
import type { Viewer } from "./types";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));

const viewer = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const counted = (count: number | null, error: Result["error"] = null) => ({ data: null, error, count }) as Result;

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status, headers: { "Content-Type": contentType } }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("readRequestsWaiting", () => {
  it("counts each kind waiting in the viewer's church, without reading rows", async () => {
    const counts: Record<string, number> = { access_requests: 2, group_requests: 1, group_join_requests: 3 };
    const { client, statements } = pagingClient((s) => (s.op === "rpc" ? ok(4) : counted(counts[s.table])));
    expect(await readRequestsWaiting(client, viewer)).toBe(10);
    expect(statements.map((s) => s.table).sort()).toEqual([
      "access_requests",
      "admin_family_requests_count",
      "group_join_requests",
      "group_requests",
    ]);
    for (const s of statements.filter((s) => s.op !== "rpc")) {
      expect(s.columns).toBe("id");
      expect(has(s, "eq", "org_id", "o1")).toBe(true);
      expect(has(s, "eq", "status", "pending")).toBe(true);
    }
  });

  it("is null when any count fails or comes back without a number, never a short total", async () => {
    const one = pagingClient((s) => (s.op === "rpc" ? ok(0) : s.table === "group_requests" ? counted(null, { code: "XX000" }) : counted(1)));
    expect(await readRequestsWaiting(one.client, viewer)).toBeNull();
    const none = pagingClient((s) => (s.op === "rpc" ? ok(0) : s.table === "access_requests" ? counted(null) : counted(1)));
    expect(await readRequestsWaiting(none.client, viewer)).toBeNull();
    const family = pagingClient((s) => (s.op === "rpc" ? failed() : counted(1)));
    expect(await readRequestsWaiting(family.client, viewer)).toBeNull();
  });
});

describe("readChurchRequests", () => {
  const answer = (overrides: Partial<Record<string, Result>> = {}) => (s: Statement): Result => {
    if (s.table in overrides) return overrides[s.table]!;
    if (s.op === "select" && s.columns === "id") return counted(0);
    if (s.table === "access_requests") return ok([{ id: "a1", name: "Nora Testwell", email: "nora@example.test", message: null, created_at: "2026-12-01T00:00:00Z" }]);
    if (s.table === "group_requests") {
      return ok([{ id: "r1", name: "Young adults", description: null, created_at: "2026-12-01T00:00:00Z", requester: [{ first_name: "Ann", last_name: "Lee" }] }]);
    }
    if (s.table === "groups") return ok([{ id: "g1", name: "Group A" }, { id: "g2", name: "Group B" }]);
    if (s.table === "pending_group_join_requests") {
      const groupId = (s.values as { _group_id: string })._group_id;
      return ok(groupId === "g1" ? [{ id: "j1", first_name: "Sam", last_name: "Rivers", created_at: "2026-12-01T00:00:00Z", email: null }] : []);
    }
    if (s.table === "admin_family_requests_waiting") {
      return ok([
        {
          id: "f1",
          created_at: "2026-12-01T00:00:00Z",
          asked_is: "parent",
          asker_first_name: "Mia",
          asker_last_name: "Lee",
          asker_preferred_name: null,
          asker_suffix: null,
          asked_first_name: "Rowan",
          asked_last_name: "Nologin",
          asked_preferred_name: null,
          asked_suffix: null,
        },
      ]);
    }
    return ok([]);
  };

  it("reads each kind in the viewer's church, never a signup token, and tags each join request with its group", async () => {
    const { client, statements } = pagingClient(answer());
    const read = await readChurchRequests(client, viewer);
    expect(read.access).toHaveLength(1);
    expect(read.group?.[0].requester).toEqual({ first_name: "Ann", last_name: "Lee" });
    expect(read.join).toEqual([expect.objectContaining({ id: "j1", group: { id: "g1", name: "Group A" } })]);
    expect(read.family).toEqual([
      {
        id: "f1",
        created_at: "2026-12-01T00:00:00Z",
        asked_is: "parent",
        asker: { first_name: "Mia", last_name: "Lee", preferred_name: null, suffix: null },
        asked: { first_name: "Rowan", last_name: "Nologin", preferred_name: null, suffix: null },
      },
    ]);
    expect(read.failed).toEqual({});
    const access = statements.find((s) => s.table === "access_requests" && s.columns !== "id")!;
    expect(access.columns).toBe("id, name, email, message, created_at, group_id");
    expect(has(access, "eq", "org_id", "o1")).toBe(true);
    expect(has(access, "eq", "status", "pending")).toBe(true);
    for (const s of statements.filter((s) => s.op !== "rpc")) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("marks only the kind that failed, with its reference, so the others still show", async () => {
    const { client } = pagingClient(answer({ group_requests: failed() }));
    const read = await readChurchRequests(client, viewer);
    expect(read.group).toBeNull();
    expect(read.access).toHaveLength(1);
    expect(read.failed.group).toEqual(expect.any(String));
  });

  it("marks the family requests alone when only they fail", async () => {
    const { client } = pagingClient(answer({ admin_family_requests_waiting: failed() }));
    const read = await readChurchRequests(client, viewer);
    expect(read.family).toBeNull();
    expect(read.group).toHaveLength(1);
    expect(read.failed).toEqual({ family: expect.any(String) });
  });

  it("fails the join requests whole when one group's read fails", async () => {
    const { client } = pagingClient(answer({ pending_group_join_requests: failed() }));
    const read = await readChurchRequests(client, viewer);
    expect(read.join).toBeNull();
    expect(read.failed.join).toEqual(expect.any(String));
  });
});

describe("approveAccessRequest", () => {
  const request = { id: "a1", name: "Nora Testwell", email: "nora@example.test", message: null, created_at: "" };

  it("approves through the web route with the member's token, which sends the invite", async () => {
    const fetchMock = respond(200, JSON.stringify({ success: true }));
    expect(await approveAccessRequest(webClient("token"), request)).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/approve");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ email: "nora@example.test", name: "Nora Testwell", id: "a1", groupId: null });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
  });

  it("takes a request already reviewed out of the list", async () => {
    respond(404, JSON.stringify({ error: "No pending request found for this email" }));
    expect(await approveAccessRequest(webClient("token"), request)).toEqual({ ok: false, message: "This request was already reviewed.", gone: true });
  });

  it("keeps a request that moved to another group, and has the list read again", async () => {
    const fetchMock = respond(409, JSON.stringify({ error: "changed" }));
    expect(await approveAccessRequest(webClient("token"), { ...request, group_id: "g1" })).toEqual({
      ok: false,
      message: "This request changed since the list loaded. Check it again, then approve.",
      gone: false,
      changed: true,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual(expect.objectContaining({ id: "a1", groupId: "g1" }));
  });

  it("fails on the sign-in page a refused request is redirected to, and on a refusal", async () => {
    respond(200, "<!doctype html>", "text/html");
    expect(await approveAccessRequest(webClient("token"), request)).toEqual(expect.objectContaining({ ok: false, gone: false }));
    respond(403, JSON.stringify({ error: "Forbidden" }));
    expect(await approveAccessRequest(webClient("token"), request)).toEqual({
      ok: false,
      message: "Couldn't approve the request. You don't have permission to do that.",
      gone: false,
    });
  });

  it("fails without a session and on a network failure", async () => {
    expect((await approveAccessRequest(webClient(null), request)).ok).toBe(false);
    global.fetch = jest.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await approveAccessRequest(webClient("token"), request)).toEqual(expect.objectContaining({ ok: false, gone: false }));
  });
});

describe("declining a request", () => {
  it.each([
    ["declineAccessRequest", "access_requests", "denied"],
    ["declineGroupRequest", "group_requests", "declined"],
  ] as const)("%s marks only a pending request in the church as reviewed by the viewer", async (method, table, status) => {
    const { client, statements } = pagingClient(() => ok([{ id: "r1" }]));
    expect(await createSupabaseChurchAdmin(client)[method](viewer, "r1")).toEqual({ ok: true });
    const [s] = statements;
    expect(s.table).toBe(table);
    expect(s.op).toBe("update");
    expect(s.values).toEqual({ status, reviewed_by: "me", reviewed_at: expect.any(String) });
    expect(has(s, "eq", "org_id", "o1")).toBe(true);
    expect(has(s, "eq", "id", "r1")).toBe(true);
    expect(has(s, "eq", "status", "pending")).toBe(true);
    expect(s.columns).toBe("id");
  });

  it("treats a decline that changed no row as already reviewed, a failure", async () => {
    const { client } = pagingClient(() => ok([]));
    expect(await createSupabaseChurchAdmin(client).declineAccessRequest(viewer, "r1")).toEqual({
      ok: false,
      message: "This request was already reviewed.",
      gone: true,
    });
  });

  it("says so when the write fails", async () => {
    const { client } = pagingClient(() => failed());
    expect(await createSupabaseChurchAdmin(client).declineGroupRequest(viewer, "r1")).toEqual({
      ok: false,
      message: "Couldn't decline the request. Try again.",
      gone: false,
    });
  });
});

describe("approveGroupRequest", () => {
  it("approves through the web's RPC", async () => {
    const { client, statements } = pagingClient(() => ok(null));
    expect(await approveGroupRequest(client, "r1")).toEqual({ ok: true });
    expect(statements[0]).toEqual(expect.objectContaining({ table: "group_request_approve", op: "rpc", values: { _request_id: "r1" } }));
  });

  it("takes a request decided elsewhere out of the list with the web's words", async () => {
    const { client } = pagingClient(() => failed("GC004"));
    expect(await approveGroupRequest(client, "r1")).toEqual({ ok: false, message: "That request is no longer waiting for approval.", gone: true });
  });
});

describe("readChurchPeople", () => {
  it("reads named profile columns and the addresses a church admin may read, never profiles.email", async () => {
    const { client, statements } = pagingClient((s) => {
      if (s.table === "profiles") return ok([{ id: "p1", first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null, role: "content_editor", has_login: true }]);
      if (s.table === "admin_member_emails") return ok([{ profile_id: "p1", email: "Ann@Example.test" }]);
      return ok([
        { id: "i1", name: "Quinn Invitedson", email: "quinn@example.test" },
        { id: "i2", name: "Ann Lee", email: "ann@example.test" },
      ]);
    });
    const read = await readChurchPeople(client, viewer);
    expect(read.members).toEqual([expect.objectContaining({ id: "p1", email: "Ann@Example.test", role: "member", has_login: true })]);
    // An invite to an address a member already holds is no longer waiting.
    expect(read.invited.map((i) => i.id)).toEqual(["i1"]);
    const profiles = statements.find((s) => s.table === "profiles")!;
    expect(profiles.columns?.split(", ")).not.toContain("email");
    expect(has(profiles, "eq", "org_id", "o1")).toBe(true);
    const invites = statements.find((s) => s.table === "access_requests")!;
    expect(invites.columns).toBe("id, name, email");
    expect(has(invites, "eq", "status", "approved")).toBe(true);
    expect(has(invites, "or", "signup_token.not.is.null,token_expires_at.is.null")).toBe(true);
  });

  it("reads every page of members, addresses and households", async () => {
    const { client, statements } = pagingClient((s) => {
      const rows = (make: (i: number) => object) => ok(Array.from({ length: 1001 }, (_, i) => make(i)));
      if (s.table === "profiles") return rows((i) => ({ id: `p${i}`, first_name: "A", last_name: "B", role: "member", has_login: true }));
      if (s.table === "admin_member_emails") return rows((i) => ({ profile_id: `p${i}`, email: `p${i}@example.test` }));
      if (s.table === "family_units") return rows((i) => ({ id: `f${i}`, family_name: "A" }));
      return ok([]);
    });
    const read = await readChurchPeople(client, viewer);
    expect(read.members).toHaveLength(1001);
    expect(read.members[1000].email).toBe("p1000@example.test");
    expect(await readChurchHouseholds(client, viewer)).toHaveLength(1001);
    // Two pages of rows, then the empty page that ends the read.
    expect(statements.filter((s) => s.table === "profiles")).toHaveLength(3);
  });

  it("fails whole when any of its reads fails", async () => {
    const { client } = pagingClient((s) => (s.table === "admin_member_emails" ? failed() : ok([])));
    await expect(readChurchPeople(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readChurchMember", () => {
  const person = { id: "p1", first_name: "Ann", last_name: "Lee", role: "pending", has_login: true, family_id: "f1" };

  it("reads the person, their address, the church admin count and their household's address", async () => {
    const { client, statements } = pagingClient((s) => {
      if (s.table === "profiles" && s.columns === "id") return counted(2);
      if (s.table === "profiles") return ok(person);
      if (s.table === "admin_member_emails") return ok({ email: "ann@example.test" });
      return ok({ address_line1: "1 Main St", city: "Springfield" });
    });
    const read = await readChurchMember(client, viewer, "p1");
    expect(read).toEqual(
      expect.objectContaining({ role: "pending", email: "ann@example.test", hasLogin: true, adminCount: 2, household: { address_line1: "1 Main St", city: "Springfield" } }),
    );
    expect(read?.profile).not.toHaveProperty("role");
    expect(statements.find((s) => s.table === "profiles" && s.columns !== "id")?.columns).toMatch(/, has_login$/);
    expect(has(statements.find((s) => s.table === "admin_member_emails")!, "eq", "profile_id", "p1")).toBe(true);
  });

  it("reads an unknown church admin count as one, the stricter lock", async () => {
    const { client } = pagingClient((s) => {
      if (s.table === "profiles" && s.columns === "id") return counted(null);
      if (s.table === "profiles") return ok({ ...person, family_id: null });
      return ok(null);
    });
    expect((await readChurchMember(client, viewer, "p1"))?.adminCount).toBe(1);
  });

  it("is null for someone not in the church, and fails when the person can't be read", async () => {
    expect(await readChurchMember(pagingClient((s) => (s.columns === "id" ? counted(1) : ok(null))).client, viewer, "p9")).toBeNull();
    await expect(readChurchMember(pagingClient(() => failed()).client, viewer, "p1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readChurchHouseholds", () => {
  it("lists the church's households by name", async () => {
    const { client, statements } = pagingClient(() => ok([{ id: "f1", family_name: "Sampleton" }]));
    expect(await readChurchHouseholds(client, viewer)).toEqual([{ id: "f1", family_name: "Sampleton" }]);
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });
});

describe("readHouseholdsWithPrimary", () => {
  it("reads the church's other people with an account who are Primary", async () => {
    const { client, statements } = pagingClient((s) => ok(s === statements[0] ? [{ family_id: "f1" }] : []));
    expect(await readHouseholdsWithPrimary(client, viewer, "p1")).toEqual(["f1"]);
    for (const [method, ...args] of [["eq", "org_id", "o1"], ["eq", "relationship", "primary"], ["eq", "has_login", true], ["neq", "id", "p1"]] as const) {
      expect(has(statements[0], method, ...args)).toBe(true);
    }
  });

  it("fails when the read fails", async () => {
    const { client } = pagingClient(() => failed());
    await expect(readHouseholdsWithPrimary(client, viewer, "p1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("setChurchRole", () => {
  it("writes the role in the church and checks it landed", async () => {
    const { client, statements } = pagingClient(() => ok([{ id: "p1" }]));
    expect(await setChurchRole(client, viewer, "p1", "admin")).toEqual({ ok: true });
    expect(statements[0]).toEqual(expect.objectContaining({ table: "profiles", op: "update", values: { role: "admin" }, columns: "id" }));
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("fails a change that touched no row", async () => {
    const { client } = pagingClient(() => ok([]));
    expect(await setChurchRole(client, viewer, "p1", "member")).toEqual({ ok: false, message: "Couldn't change this role. Try again." });
  });

  it("explains the last church admin and asks for a reread", async () => {
    const { client } = pagingClient(() => failed("CA001"));
    expect(await setChurchRole(client, viewer, "p1", "member")).toEqual({
      ok: false,
      message: "Couldn't change this role. A church needs at least one church admin.",
      changed: true,
    });
  });
});

describe("saveChurchMember", () => {
  it("writes the changes, email and household included, and checks they landed", async () => {
    const { client, statements } = pagingClient(() => ok([{ id: "p1" }]));
    expect(await saveChurchMember(client, viewer, "p1", { first_name: "Ann", email: "ann@example.test", family_id: null })).toEqual({ ok: true });
    expect(statements[0].values).toEqual({ first_name: "Ann", email: "ann@example.test", family_id: null });
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("puts an address someone else uses under the Email field", async () => {
    const { client } = pagingClient(() => failed("NA003"));
    expect(await saveChurchMember(client, viewer, "p1", { email: "x@example.test" })).toEqual({
      ok: false,
      message: "Someone in this church already uses that email.",
      field: "email",
    });
  });

  it("fails a save that touched no row", async () => {
    const { client } = pagingClient(() => ok([]));
    expect(await saveChurchMember(client, viewer, "p1", { first_name: "Ann" })).toEqual({ ok: false, message: "Couldn't save the profile. Try again." });
  });

  describe("as someone the household lists", () => {
    const same = { listingId: "f1", householdId: "h1", relationship: "child" as const };
    const withRpc = (reply: Parameters<typeof pagingClient>[0], error: unknown = null) => {
      const paging = pagingClient(reply);
      const rpc = jest.fn(async () => ({ data: null, error }));
      return { statements: paging.statements, rpc, client: { from: paging.client.from.bind(paging.client), rpc } as unknown as typeof paging.client };
    };

    it("saves the details, then puts them in the household in one call", async () => {
      const { client, statements, rpc } = withRpc(() => ok([{ id: "p1" }]));
      expect(await saveChurchMember(client, viewer, "p1", { first_name: "Eli" }, same)).toEqual({ ok: true });
      expect(statements[0].values).toEqual({ first_name: "Eli" });
      expect(rpc).toHaveBeenCalledWith("place_member_as_listing", { _member_id: "p1", _listing_id: "f1", _household_id: "h1", _relationship: "child" });
    });

    it("writes no details when only the household changed", async () => {
      const { client, statements, rpc } = withRpc(() => ok([{ id: "p1" }]));
      expect(await saveChurchMember(client, viewer, "p1", {}, same)).toEqual({ ok: true });
      expect(statements).toHaveLength(0);
      expect(rpc).toHaveBeenCalledTimes(1);
    });

    it("leaves the household alone when the details are refused", async () => {
      const { client, rpc } = withRpc(() => failed("NA003"));
      expect(await saveChurchMember(client, viewer, "p1", { email: "x@example.test" }, same)).toMatchObject({ ok: false, field: "email" });
      expect(rpc).not.toHaveBeenCalled();
    });

    it("fails when the listing is already someone's", async () => {
      const { client } = withRpc(() => ok([{ id: "p1" }]), { code: "HP004" });
      expect(await saveChurchMember(client, viewer, "p1", {}, same)).toEqual({ ok: false, message: "Couldn't save the profile. Try again." });
    });
  });
});

describe("invitePerson", () => {
  const input = { email: "nora@example.test", firstName: "Nora", lastName: "Testwell", householdId: null, relationship: null };

  it("sends the invite through the web route, which emails it", async () => {
    const fetchMock = respond(200, JSON.stringify({ sent: true }));
    expect(await invitePerson(webClient("token"), input)).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/members/invite");
    expect(JSON.parse(init?.body as string)).toEqual(input);
  });

  it("puts the route's field messages under their fields, keeping only text for known fields", async () => {
    respond(409, JSON.stringify({ fieldErrors: { email: "This email already has an account. No invite was sent.", other: "x", firstName: 3 } }));
    expect(await invitePerson(webClient("token"), input)).toEqual({
      ok: false,
      message: null,
      fieldErrors: { email: "This email already has an account. No invite was sent." },
    });
  });

  it("fails on the sign-in page and on any other answer", async () => {
    respond(200, "<!doctype html>", "text/html");
    expect(await invitePerson(webClient("token"), input)).toEqual({ ok: false, message: "Couldn't send the invite. Try again." });
    respond(500, JSON.stringify({ error: "Couldn't send the invite. Try again." }));
    expect(await invitePerson(webClient("token"), input)).toEqual({ ok: false, message: "Couldn't send the invite. Try again." });
  });
});
