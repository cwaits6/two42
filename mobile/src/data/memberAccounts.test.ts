import { logError, logWarn } from "@/log";
import { INVITE_HAS_ACCOUNT, INVITE_IN_USE, INVITE_NOT_SENT } from "@/shared/memberAccountResponse";
import { REFUSALS } from "@/shared/memberInvite";

import { ReadError } from "./backend";
import { createSupabaseMemberAccounts } from "./memberAccounts";
import { ok, recordingClient, refused, respond, SIGN_IN_PAGE, type Answer } from "./testing/recordingClient";
import type { Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1"), logWarn: jest.fn(() => "ref-2") }));

const viewer = { userId: "me", orgId: "o1" } as Viewer;
const ADDRESS = "ann.private@example.test";
const NETWORK = "Couldn't send the invite. Check your connection and try again.";

const make = (tables: Record<string, Answer | Answer[]> = {}, options: Parameters<typeof recordingClient>[1] = {}) => {
  const { client, queries, rpcs } = recordingClient(tables, options);
  return { accounts: createSupabaseMemberAccounts(client), queries, rpcs };
};

beforeEach(() => jest.clearAllMocks());
const logs = () => JSON.stringify([jest.mocked(logError).mock.calls, jest.mocked(logWarn).mock.calls]);
const noAnswer = () => {
  global.fetch = jest.fn(async () => Promise.reject(new TypeError(`failed for ${ADDRESS}`))) as unknown as typeof fetch;
};

describe("inviting", () => {
  it("asks the web app's route as the member, with the address alone", async () => {
    const fetchMock = respond(200, { sent: true });
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/groups\/g1\/members\/p1\/invite$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({ email: ADDRESS });
    expect(logs()).toBe("[[],[]]");
  });

  it.each([...REFUSALS])("shows the route's refusal as sent: %s", async (error) => {
    respond(409, { error });
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: false, error });
  });

  it("keeps a refusal beside the email field when the route puts it there", async () => {
    respond(409, { field: "email", error: INVITE_HAS_ACCOUNT });
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: false, error: INVITE_HAS_ACCOUNT, field: "email" });
    respond(500, { error: INVITE_NOT_SENT });
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: false, error: INVITE_NOT_SENT });
  });

  it.each([
    ["a permission refusal", 403, { error: "Forbidden" }, "Couldn't send the invite. You don't have permission to do that."],
    ["an answer it doesn't know", 500, { error: "relation does not exist" }, "Couldn't send the invite. Try again."],
    ["the sign-in page", 200, SIGN_IN_PAGE, "Couldn't send the invite. Try again."],
  ])("replaces %s with the app's words", async (_what, status, body, error) => {
    respond(status, body);
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: false, error });
  });

  it("says to sign in again when the session is gone, and to check the connection when no answer comes", async () => {
    expect(await make({}, { token: null }).accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({
      sent: false,
      error: "Couldn't send the invite. Sign in again, then try again.",
    });
    noAnswer();
    expect(await make().accounts.inviteMember("g1", "p1", ADDRESS)).toEqual({ sent: false, error: NETWORK });
  });

  it("never logs the address or what the route said", async () => {
    respond(409, { field: "email", error: INVITE_IN_USE });
    await make().accounts.inviteMember("g1", "p1", ADDRESS);
    respond(500, { error: `boom for ${ADDRESS}` });
    await make().accounts.inviteMember("g1", "p1", ADDRESS);
    noAnswer();
    await make().accounts.inviteMember("g1", "p1", ADDRESS);
    expect(logs()).toContain("/api/groups/[groupId]/members/[profileId]/invite");
    expect(logs()).not.toContain(ADDRESS);
    expect(logs()).not.toContain(INVITE_IN_USE);
    expect(logs()).not.toContain("boom");
  });
});

describe("asking to link", () => {
  it("sends the account chosen to the web app's route", async () => {
    const fetchMock = respond(200, { sent: true });
    expect(await make().accounts.requestLink("g1", "p1", "a1")).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/groups\/g1\/members\/p1\/link$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({ accountId: "a1" });
  });

  it.each([
    [400, "Choose an account in this church."],
    [403, "Couldn't send the request. You don't have permission to do that."],
    [500, "Couldn't send the request. Try again."],
  ])("answers a %s with the web's words", async (status, message) => {
    respond(status, { error: "server text" });
    expect(await make().accounts.requestLink("g1", "p1", "a1")).toEqual({ ok: false, message });
  });

  it("says to check the connection when no answer comes", async () => {
    noAnswer();
    expect(await make().accounts.requestLink("g1", "p1", "a1")).toEqual({
      ok: false,
      message: "Couldn't send the request. Check your connection and try again.",
    });
  });
});

describe("reading", () => {
  it("asks the database whom the viewer may invite or link, and throws when it couldn't", async () => {
    const step = "member_without_account_convertible";
    const { accounts, rpcs } = make({}, { rpc: { [step]: ok(["p1"]) } });
    expect(await accounts.convertibleMembers("g1")).toEqual(["p1"]);
    expect(rpcs).toEqual([[step, { _group_id: "g1" }]]);
    await expect(make({}, { rpc: { [step]: refused } }).accounts.convertibleMembers("g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("reads a member's groups by name, in the viewer's church", async () => {
    const { accounts, queries } = make({ group_members: ok([{ group: { id: "g2", name: "Young adults" } }, { group: { id: "g1", name: "Group A" } }]) });
    expect(await accounts.memberGroups(viewer, "p1")).toEqual([
      { id: "g1", name: "Group A" },
      { id: "g2", name: "Young adults" },
    ]);
    expect(queries.group_members[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "profile_id", "p1"]]));
    await expect(make({ group_members: refused }).accounts.memberGroups(viewer, "p1")).rejects.toBeInstanceOf(ReadError);
  });

  it("reads every approved account a page at a time, without an address", async () => {
    const { accounts, queries } = make({
      profiles: [
        ok([{ id: "a1", first_name: "Daniel", last_name: "Lee", preferred_name: "Danny" }]),
        ok([{ id: "a2", first_name: "Eve", last_name: "Moss", preferred_name: null }]),
        ok([]),
      ],
    });
    expect(await accounts.churchAccounts(viewer)).toEqual([
      { id: "a1", name: "Danny Lee" },
      { id: "a2", name: "Eve Moss" },
    ]);
    const calls = queries.profiles[0];
    expect(calls).toEqual(
      expect.arrayContaining([
        ["select", "id, first_name, last_name, preferred_name"],
        ["eq", "org_id", "o1"],
        ["eq", "has_login", true],
      ]),
    );
    expect(calls.find(([method]) => method === "in")?.[2]).not.toContain("pending");
    await expect(make({ profiles: refused }).accounts.churchAccounts(viewer)).rejects.toBeInstanceOf(ReadError);
  });
});
