import * as log from "@/log";

import {
  groupInvite,
  householdInvite,
  joinGroupInvite,
  joinHousehold,
  requestGroupInvite,
  requestHouseholdAccess,
  setUpAccount,
  teamGroup,
  verifySetupLink,
} from "./links";
import { ok, recordingClient, respond } from "./testing/recordingClient";

const TOKEN = "6d4ee000-0000-4000-8000-000000000003";
const SETUP_TOKEN = "f3a9c1d2e4b5a6978877665544332211";
const GROUP = "c0000000-0000-4000-8000-00000000000a";

const signedIn = () => recordingClient({}, { token: "session-token" }).client;
const signedOut = () => recordingClient({}, { token: null }).client;

const logs = () => {
  const error = jest.spyOn(log, "logError");
  const warn = jest.spyOn(log, "logWarn");
  return () => JSON.stringify([...error.mock.calls, ...warn.mock.calls]);
};

const bodyOf = (fetchMock: jest.Mock) => JSON.parse(fetchMock.mock.calls[0][1].body as string);
const headersOf = (fetchMock: jest.Mock) => fetchMock.mock.calls[0][1].headers as Record<string, string>;

afterEach(() => jest.restoreAllMocks());

describe("groupInvite", () => {
  it("reads the preview as the member and returns the step they see", async () => {
    const fetchMock = respond(200, { groupId: GROUP, groupName: "Group A", orgName: "Sample Organization", viewer: "can_join" });
    await expect(groupInvite(signedIn(), TOKEN)).resolves.toEqual({
      kind: "live",
      groupId: GROUP,
      groupName: "Group A",
      orgName: "Sample Organization",
      asksFirst: false,
      viewer: "can_join",
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(new RegExp(`/api/join/${TOKEN}$`));
    expect(headersOf(fetchMock).Authorization).toBe("Bearer session-token");
  });

  it("reads whether the link asks before letting people in", async () => {
    respond(200, { groupId: GROUP, groupName: "Group A", orgName: "Sample Organization", asksFirst: true, viewer: "signed_out" });
    await expect(groupInvite(signedOut(), TOKEN)).resolves.toMatchObject({ asksFirst: true });
  });

  it("reads it anonymously when signed out", async () => {
    const fetchMock = respond(200, { groupId: GROUP, groupName: "Group A", orgName: "Sample Organization", viewer: "signed_out" });
    await groupInvite(signedOut(), TOKEN);
    expect(headersOf(fetchMock).Authorization).toBeUndefined();
  });

  it("reads every dead link alike", async () => {
    respond(404, { error: "This link isn't valid anymore. Ask a leader of the group for a new one." });
    await expect(groupInvite(signedOut(), TOKEN)).resolves.toEqual({ kind: "invalid" });
  });

  it("passes on the web's too-many-tries sentence", async () => {
    respond(429, { error: "Wait." });
    await expect(groupInvite(signedOut(), TOKEN)).resolves.toEqual({ kind: "refused", message: "Wait." });
  });

  it.each([
    ["a server failure", 500, { error: "Couldn't load this invite." }],
    ["an answer it can't read", 200, { groupName: "Group A" }],
    ["a step it doesn't know", 200, { groupId: GROUP, groupName: "Group A", orgName: "Org", viewer: "owner" }],
  ])("fails with a reference on %s, never logging the token", async (_name, status, body) => {
    const logged = logs();
    respond(status, body);
    const read = await groupInvite(signedOut(), TOKEN);
    expect(read.kind).toBe("failed");
    expect(logged()).not.toContain(TOKEN);
  });

  it("fails when the request never gets an answer", async () => {
    const logged = logs();
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(groupInvite(signedOut(), TOKEN)).resolves.toMatchObject({ kind: "failed" });
    expect(logged()).not.toContain(TOKEN);
  });
});

describe("requestGroupInvite", () => {
  it("posts the name and email anonymously and says whether the email went", async () => {
    const fetchMock = respond(200, { success: true, emailSent: true });
    await expect(requestGroupInvite(signedIn(), TOKEN, "Riley", "riley@example.test")).resolves.toEqual({ ok: true, emailSent: true });
    expect(bodyOf(fetchMock)).toEqual({ name: "Riley", email: "riley@example.test" });
    expect(headersOf(fetchMock).Authorization).toBeUndefined();
  });

  it("passes on the group the setup link is for, or that it is for none", async () => {
    respond(200, { success: true, emailSent: true, groupName: "Tuesday Table" });
    await expect(requestGroupInvite(signedOut(), TOKEN, "Riley", "r@example.test")).resolves.toEqual({
      ok: true,
      emailSent: true,
      groupName: "Tuesday Table",
    });
    respond(200, { success: true, emailSent: true, groupName: null });
    await expect(requestGroupInvite(signedOut(), TOKEN, "Riley", "r@example.test")).resolves.toEqual({
      ok: true,
      emailSent: true,
      groupName: null,
    });
  });

  it("says the email is held when the church's limit is used up", async () => {
    respond(200, { success: true, emailSent: false });
    await expect(requestGroupInvite(signedOut(), TOKEN, "Riley", "r@example.test")).resolves.toEqual({ ok: true, emailSent: false });
  });

  it("reads a pending reply as a request that waits for a church admin", async () => {
    respond(200, { success: true, emailSent: false, pending: true });
    await expect(requestGroupInvite(signedOut(), TOKEN, "Riley", "r@example.test")).resolves.toEqual({
      ok: true,
      emailSent: false,
      pending: true,
    });
  });

  it.each([
    [400, "Enter your name and a valid email address."],
    [404, "This link isn't valid anymore. Ask a leader of the group for a new one."],
    [
      409,
      "We can't set up an account for that email address. If you already have an account, sign in and open this link again.",
    ],
    [429, "This link has been tried too many times from your network. Wait 10 minutes, then try again."],
    [500, "Couldn't send the email. Try again in a few minutes."],
  ])("shows the web form's words for a %i", async (status, message) => {
    const logged = logs();
    respond(status, { error: "server words" });
    await expect(requestGroupInvite(signedOut(), TOKEN, "Riley", "riley@example.test")).resolves.toEqual({ ok: false, message });
    expect(logged()).not.toContain(TOKEN);
    expect(logged()).not.toContain("riley@example.test");
  });
});

describe("joinGroupInvite", () => {
  it("joins through the invite as the member", async () => {
    const { client, rpcs } = recordingClient({}, { rpc: { group_invite_join: ok("joined") } });
    await expect(joinGroupInvite(client, TOKEN)).resolves.toEqual({ ok: true, outcome: "joined" });
    expect(rpcs).toEqual([["group_invite_join", { _token: TOKEN }]]);
  });

  it("files a request for a group that asks for approval", async () => {
    const { client } = recordingClient({}, { rpc: { group_invite_join: ok("requested") } });
    await expect(joinGroupInvite(client, TOKEN)).resolves.toEqual({ ok: true, outcome: "requested" });
  });

  it.each([
    ["GI001", "This link isn't valid anymore. Ask a leader of the group for a new one."],
    ["GI006", "This invite link is for a different account."],
    ["XX000", "Couldn't join the group. Try again."],
  ])("shows the web's words for %s", async (code, message) => {
    const logged = logs();
    const { client } = recordingClient({}, { rpc: { group_invite_join: { data: null, error: { code } } } });
    await expect(joinGroupInvite(client, TOKEN)).resolves.toEqual({ ok: false, message });
    expect(logged()).not.toContain(TOKEN);
  });
});

describe("householdInvite", () => {
  it("posts the token in the body, never the address, and reads who was invited", async () => {
    const fetchMock = respond(200, {
      memberName: "Riley Sampleton",
      familyName: "Sampleton",
      inviteEmail: "riley@example.test",
      viewer: "signed_out",
    });
    await expect(householdInvite(signedOut(), TOKEN)).resolves.toEqual({
      kind: "live",
      memberName: "Riley Sampleton",
      familyName: "Sampleton",
      inviteEmail: "riley@example.test",
      viewer: "signed_out",
    });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/family-invites\/preview$/);
    expect(bodyOf(fetchMock)).toEqual({ token: TOKEN });
  });

  it("reads a dead link as invalid", async () => {
    respond(404, { error: "This link isn't valid anymore. Ask a church admin for a new one." });
    await expect(householdInvite(signedIn(), TOKEN)).resolves.toEqual({ kind: "invalid" });
  });
});

describe("requestHouseholdAccess", () => {
  it("files the request anonymously", async () => {
    const fetchMock = respond(200, { success: true });
    await expect(requestHouseholdAccess(signedIn(), TOKEN, "Riley", "Hi")).resolves.toEqual({ ok: true });
    expect(bodyOf(fetchMock)).toEqual({ token: TOKEN, name: "Riley", message: "Hi" });
    expect(headersOf(fetchMock).Authorization).toBeUndefined();
  });

  it.each<[number, unknown, object]>([
    [400, { error: "Use 120 characters or fewer." }, { ok: false, field: "name", message: "Use 120 characters or fewer." }],
    [404, { error: "Invite not found" }, { ok: false, message: "This link isn't valid anymore. Ask a church admin for a new one." }],
    [
      409,
      { error: "A request for this email is already in." },
      {
        ok: false,
        message:
          "A request for this email is already in. A church admin emails you a link to set up your account once it's approved. Check your email, or ask a church admin.",
      },
    ],
    [500, { error: "Failed" }, { ok: false, message: "Couldn't send your request. Try again." }],
  ])("shows the web form's words for a %i", async (status, body, expected) => {
    respond(status, body);
    await expect(requestHouseholdAccess(signedOut(), TOKEN, "Riley", "")).resolves.toEqual(expected);
  });
});

describe("joinHousehold", () => {
  it("joins as the member", async () => {
    const fetchMock = respond(200, { joined: true });
    await expect(joinHousehold(signedIn(), TOKEN)).resolves.toEqual({ ok: true });
    expect(headersOf(fetchMock).Authorization).toBe("Bearer session-token");
  });

  it.each([
    [403, "This invite was sent to a different email address. Sign out, then open the link again with the account it was sent to."],
    [404, "This link isn't valid anymore. Ask a church admin for a new one."],
    [409, "You're already in a household. Ask a church admin to move you."],
    [401, "Couldn't join this household. Sign in again, then try again."],
  ])("shows the web button's words for a %i", async (status, message) => {
    respond(status, { error: "x" });
    await expect(joinHousehold(signedIn(), TOKEN)).resolves.toEqual({ ok: false, message });
  });
});

describe("verifySetupLink", () => {
  it("reads the link's name, email and the church to share with", async () => {
    const fetchMock = respond(200, { name: "Riley", email: "riley@example.test", shareWith: "Sample Organization" });
    await expect(verifySetupLink(signedOut(), SETUP_TOKEN)).resolves.toEqual({
      kind: "live",
      name: "Riley",
      email: "riley@example.test",
      shareWith: "Sample Organization",
    });
    expect(bodyOf(fetchMock)).toEqual({ token: SETUP_TOKEN });
  });

  it.each<[number, object]>([
    [404, { kind: "invalid" }],
    [410, { kind: "invalid" }],
    [409, { kind: "set_up" }],
  ])("reads a %i as the web does", async (status, expected) => {
    respond(status, { error: "Invalid or expired token" });
    await expect(verifySetupLink(signedOut(), SETUP_TOKEN)).resolves.toEqual(expected);
  });

  it("fails with a reference on a server failure, never logging the token", async () => {
    const logged = logs();
    respond(500, {});
    await expect(verifySetupLink(signedOut(), SETUP_TOKEN)).resolves.toMatchObject({ kind: "failed" });
    expect(logged()).not.toContain(SETUP_TOKEN);
  });
});

describe("setUpAccount", () => {
  it("sends share only when the link offered it", async () => {
    let fetchMock = respond(200, { redirect: "/dashboard" });
    await expect(setUpAccount(signedOut(), SETUP_TOKEN, "a long password", null)).resolves.toEqual({ ok: true });
    expect(bodyOf(fetchMock)).toEqual({ token: SETUP_TOKEN, password: "a long password" });
    fetchMock = respond(200, { redirect: "/dashboard" });
    await setUpAccount(signedOut(), SETUP_TOKEN, "a long password", true);
    expect(bodyOf(fetchMock)).toEqual({ token: SETUP_TOKEN, password: "a long password", share: true });
  });

  it.each<[number, unknown, object]>([
    [400, { field: "password", error: "Choose a stronger password." }, { ok: false, kind: "password", message: "Choose a stronger password." }],
    [409, { status: "set_up" }, { ok: false, kind: "set_up" }],
    [409, { status: "account_exists" }, { ok: false, kind: "account_exists" }],
    [404, { error: "Invalid or expired token" }, { ok: false, kind: "invalid" }],
    [410, { error: "Token has expired" }, { ok: false, kind: "invalid" }],
    [500, { error: "x" }, { ok: false, kind: "message", message: "Couldn't create your account. Try again." }],
  ])("reads a %i as the web form does", async (status, body, expected) => {
    const logged = logs();
    respond(status, body);
    await expect(setUpAccount(signedOut(), SETUP_TOKEN, "a long password", null)).resolves.toEqual(expected);
    expect(logged()).not.toContain(SETUP_TOKEN);
    expect(logged()).not.toContain("a long password");
  });
});

describe("teamGroup", () => {
  it("reads the team's group as the member", async () => {
    const { client, queries } = recordingClient({ teams: ok({ group_id: GROUP }) });
    await expect(teamGroup(client, "b0000000-0000-4000-8000-000000000001")).resolves.toBe(GROUP);
    expect(queries.teams[0]).toEqual([
      ["select", "group_id"],
      ["eq", "id", "b0000000-0000-4000-8000-000000000001"],
      ["maybeSingle"],
    ]);
  });

  it("is null for a team the member can't read, or a failed read", async () => {
    await expect(teamGroup(recordingClient({ teams: ok(null) }).client, "t")).resolves.toBeNull();
    await expect(teamGroup(recordingClient({ teams: { data: null, error: { code: "500" } } }).client, "t")).resolves.toBeNull();
  });
});
