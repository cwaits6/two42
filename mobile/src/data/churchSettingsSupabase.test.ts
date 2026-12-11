import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";

import { ReadError } from "./backend";
import {
  exportFileName,
  exportMembers,
  inviteBulk,
  readChurchMemberEmails,
  readChurchSettings,
  readChurchUsage,
  saveDirectoryVisibility,
  saveGroupCreationPolicy,
  saveGroupDiscovery,
  saveMessages,
  savePrayerRetention,
  saveStewardsCanManage,
  saveTimeZone,
} from "./churchSettingsSupabase";
import { failed, has, ok, pagingClient, type Statement } from "./recordingClient";
import type { Viewer } from "./types";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));

const viewer = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;

const ORG_ROW = {
  directory_visibility: "org",
  group_discovery: true,
  group_creation_policy: "admins",
  timezone: "America/Chicago",
  prayer_request_retention_months: 12,
  messages_enabled: true,
};

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, headers: Record<string, string> = { "Content-Type": "application/json" }) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status, headers }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => jest.clearAllMocks());

describe("readChurchSettings", () => {
  it("reads the church's own row and its giving setting, as the web's page shows them", async () => {
    const { client, statements } = pagingClient((s) => (s.table === "organizations" ? ok(ORG_ROW) : ok({ value: "admins" })));
    await expect(readChurchSettings(client, viewer)).resolves.toEqual({
      directoryOrgWide: true,
      groups: { discoveryOn: true, policy: "admins" },
      stewardsCanManage: false,
      timeZone: "America/Chicago",
      prayerRetention: 12,
      messagesOn: true,
      failed: {},
    });
    const [org, giving] = statements;
    expect(org.columns).toContain("messages_enabled");
    expect(has(org, "eq", "id", "o1")).toBe(true);
    expect(has(giving, "eq", "org_id", "o1")).toBe(true);
    expect(has(giving, "eq", "key", "giving_manage_mode")).toBe(true);
  });

  it("reads no period as keeping prayer requests, and no giving row as members managing funds", async () => {
    const { client } = pagingClient((s) =>
      s.table === "organizations" ? ok({ ...ORG_ROW, directory_visibility: "shared_groups", prayer_request_retention_months: null }) : ok(null),
    );
    const read = await readChurchSettings(client, viewer);
    expect(read.directoryOrgWide).toBe(false);
    expect(read.prayerRetention).toBe("off");
    expect(read.stewardsCanManage).toBe(true);
  });

  it.each([false, null])("reads Messages as off when the church's row says %s", async (stored) => {
    const { client } = pagingClient((s) => (s.table === "organizations" ? ok({ ...ORG_ROW, messages_enabled: stored }) : ok(null)));
    await expect(readChurchSettings(client, viewer)).resolves.toMatchObject({ messagesOn: false, failed: {} });
  });

  it("fails each section on its own read, never guessing a value", async () => {
    const { client } = pagingClient((s) => (s.table === "organizations" ? failed() : ok({ value: "stewards" })));
    const read = await readChurchSettings(client, viewer);
    expect(read).toMatchObject({ directoryOrgWide: null, groups: null, timeZone: null, prayerRetention: null, messagesOn: null, stewardsCanManage: true });
    expect(Object.keys(read.failed).sort()).toEqual(["directory", "groups", "messages", "prayer", "timeZone"]);

    const giving = pagingClient((s) => (s.table === "organizations" ? ok(ORG_ROW) : failed()));
    const second = await readChurchSettings(giving.client, viewer);
    expect(second.stewardsCanManage).toBeNull();
    expect(Object.keys(second.failed)).toEqual(["giving"]);
  });

  it("shows an unknown prayer period as a failure rather than as off", async () => {
    const { client } = pagingClient((s) => (s.table === "organizations" ? ok({ ...ORG_ROW, prayer_request_retention_months: 3 }) : ok(null)));
    const read = await readChurchSettings(client, viewer);
    expect(read.prayerRetention).toBeNull();
    expect(read.failed.prayer).toBeDefined();
    expect(read.timeZone).toBe("America/Chicago");
  });
});

describe("saving a setting", () => {
  const saves: [string, (client: SupabaseClient) => Promise<unknown>, string, Record<string, unknown>, string][] = [
    ["directory", (c) => saveDirectoryVisibility(c, viewer, true), "organizations", { directory_visibility: "org" }, "Couldn't change who can see the directory. Try again."],
    ["directory off", (c) => saveDirectoryVisibility(c, viewer, false), "organizations", { directory_visibility: "shared_groups" }, "Couldn't change who can see the directory. Try again."],
    ["discovery", (c) => saveGroupDiscovery(c, viewer, false), "organizations", { group_discovery: false }, "Couldn't update the setting. Try again."],
    ["who adds groups", (c) => saveGroupCreationPolicy(c, viewer, "open"), "organizations", { group_creation_policy: "open" }, "Couldn't save who can add groups. Try again."],
    ["time zone", (c) => saveTimeZone(c, viewer, "Europe/London"), "organizations", { timezone: "Europe/London" }, "Couldn't save the time zone. Try again."],
    ["prayer period", (c) => savePrayerRetention(c, viewer, 6), "organizations", { prayer_request_retention_months: 6 }, "Couldn't save the prayer request setting. Try again."],
    ["messages on", (c) => saveMessages(c, viewer, true), "organizations", { messages_enabled: true }, "Couldn't update the setting. Try again."],
    ["messages off", (c) => saveMessages(c, viewer, false), "organizations", { messages_enabled: false }, "Couldn't update the setting. Try again."],
    ["prayer kept", (c) => savePrayerRetention(c, viewer, "off"), "organizations", { prayer_request_retention_months: null }, "Couldn't save the prayer request setting. Try again."],
  ];

  it.each(saves)("writes the web's column for %s on the church's own row, and reads it back", async (_name, save, table, values) => {
    const { client, statements } = pagingClient(() => ok([{ id: "o1" }]));
    await expect(save(client)).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    const [s] = statements as [Statement];
    expect([s.table, s.op, s.values]).toEqual([table, "update", values]);
    expect(has(s, "eq", "id", "o1")).toBe(true);
    expect(s.columns).toBe(Object.keys(values)[0]);
  });

  it.each(saves)("treats a %s write that matched no row as refused, in the web's words", async (_name, save, _table, _values, message) => {
    const { client } = pagingClient(() => ok([]));
    await expect(save(client)).resolves.toEqual({ ok: false, message });
  });

  it.each(saves)("treats a %s write the database refused as refused", async (_name, save, _table, _values, message) => {
    const { client } = pagingClient(() => failed("42501"));
    await expect(save(client)).resolves.toEqual({ ok: false, message });
  });

  it("updates the giving row, never inserting one, and reads it back", async () => {
    const { client, statements } = pagingClient(() => ok([{ key: "giving_manage_mode" }]));
    await expect(saveStewardsCanManage(client, viewer, false)).resolves.toEqual({ ok: true });
    const [s] = statements as [Statement];
    expect([s.table, s.op, (s.values as { value: string }).value, s.columns]).toEqual(["site_settings", "update", "admins", "key"]);
    expect(typeof (s.values as { updated_at: string }).updated_at).toBe("string");
    expect(has(s, "eq", "org_id", "o1")).toBe(true);
    expect(has(s, "eq", "key", "giving_manage_mode")).toBe(true);

    const none = pagingClient(() => ok([]));
    await expect(saveStewardsCanManage(none.client, viewer, true)).resolves.toEqual({ ok: false, message: "Couldn't update the setting. Try again." });
  });
});

describe("readChurchUsage", () => {
  it("reads the church's totals for the chosen period", async () => {
    const { client, statements } = pagingClient(() => ok([{ kind: "view", pattern: "/directory", total: "12" }]));
    await expect(readChurchUsage(client, viewer, 7)).resolves.toEqual([{ kind: "view", pattern: "/directory", total: 12 }]);
    expect(statements[0]).toMatchObject({ table: "usage_count_totals", op: "rpc", values: { _org_id: "o1", _days: 7 } });
  });

  it("fails rather than show no usage", async () => {
    const { client } = pagingClient(() => failed());
    await expect(readChurchUsage(client, viewer, 30)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readChurchMemberEmails", () => {
  it("reads every account's address, lowercased", async () => {
    const { client, statements } = pagingClient(() => ok([{ profile_id: "p1", email: "Ana@Example.com" }, { profile_id: "p2", email: null }]));
    await expect(readChurchMemberEmails(client)).resolves.toEqual(new Set(["ana@example.com"]));
    expect(statements[0].table).toBe("admin_member_emails");
  });

  it("fails rather than mark nobody as joined", async () => {
    const { client } = pagingClient(() => failed());
    await expect(readChurchMemberEmails(client)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("inviteBulk", () => {
  it("posts the addresses to the web's Import members route as the signed-in member", async () => {
    const fetchMock = respond(200, JSON.stringify({ sent: 2, skipped: 1, errors: [] }));
    await expect(inviteBulk(webClient("tok"), ["a@example.com", "b@example.com", "c@example.com"])).resolves.toEqual({
      ok: true,
      sent: 2,
      skipped: 1,
      errors: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/invite-bulk");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ emails: ["a@example.com", "b@example.com", "c@example.com"] });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("says too many in the web's words", async () => {
    respond(413, JSON.stringify({ error: "x" }));
    await expect(inviteBulk(webClient("tok"), ["a@example.com"])).resolves.toEqual({
      ok: false,
      message: "Choose 100 people or fewer at a time. No invites were sent.",
    });
  });

  it.each([
    [403, "Couldn't send the invites. You don't have permission to do that."],
    [500, "Couldn't send the invites. Try again."],
  ])("refuses a %s in the web's words", async (status, message) => {
    respond(status, JSON.stringify({ error: "Forbidden" }));
    await expect(inviteBulk(webClient("tok"), ["a@example.com"])).resolves.toEqual({ ok: false, message });
  });

  it("reads a sign-in page as signed out, never as sent", async () => {
    respond(200, "<html>Sign in</html>", { "Content-Type": "text/html" });
    await expect(inviteBulk(webClient("tok"), ["a@example.com"])).resolves.toEqual({
      ok: false,
      message: "Couldn't send the invites. Sign in again, then try again.",
    });
  });

  it("sends nothing without a session, and says a network failure plainly", async () => {
    const fetchMock = respond(200, "{}");
    await expect(inviteBulk(webClient(null), ["a@example.com"])).resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(inviteBulk(webClient("tok"), ["a@example.com"])).resolves.toEqual({
      ok: false,
      message: "Couldn't reach the server. Check your connection and try again.",
    });
  });

  it("never logs an address", async () => {
    respond(500, JSON.stringify({ error: "x" }));
    await inviteBulk(webClient("tok"), ["secret.person@example.com"]);
    const logged = JSON.stringify([...jest.mocked(logWarn).mock.calls, ...jest.mocked(logError).mock.calls]);
    expect(logged).not.toContain("secret.person");
  });
});

describe("exportMembers", () => {
  const CSV = "First name,Email\r\nAvery,avery@example.com";
  const csvHeaders = { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="members-hillside-church-2026-12-08.csv"' };

  it("reads the web's export as the signed-in member, with its file name", async () => {
    const fetchMock = respond(200, CSV, csvHeaders);
    await expect(exportMembers(webClient("tok"))).resolves.toEqual({ ok: true, fileName: "members-hillside-church-2026-12-08.csv", csv: CSV });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/members/export");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it.each([
    [403, "Couldn't export the members. You don't have permission to do that."],
    [500, "Couldn't export the members. Try again."],
  ])("refuses a %s in the web's words", async (status, message) => {
    respond(status, "Forbidden", { "Content-Type": "text/plain" });
    await expect(exportMembers(webClient("tok"))).resolves.toEqual({ ok: false, message });
  });

  it("reads a sign-in page as signed out, never as the file", async () => {
    respond(200, "<html>Sign in</html>", { "Content-Type": "text/html" });
    await expect(exportMembers(webClient("tok"))).resolves.toEqual({
      ok: false,
      message: "Couldn't export the members. Sign in again, then try again.",
    });
  });

  it("never logs the file", async () => {
    respond(500, CSV, { "Content-Type": "text/plain" });
    await exportMembers(webClient("tok"));
    const logged = JSON.stringify([...jest.mocked(logWarn).mock.calls, ...jest.mocked(logError).mock.calls]);
    expect(logged).not.toContain("avery");
  });

  it("keeps the file name to letters, digits and dashes, or uses the web's fallback", () => {
    const today = new Date("2026-12-08T12:00:00Z");
    expect(exportFileName('attachment; filename="members-st-mark-2026-12-08.csv"', today)).toBe("members-st-mark-2026-12-08.csv");
    expect(exportFileName('attachment; filename="../../etc/x.csv"', today)).toBe("etcx.csv");
    expect(exportFileName(null, today)).toBe("members-2026-12-08.csv");
    expect(exportFileName('attachment; filename="///.csv"', today)).toBe("members-2026-12-08.csv");
  });
});
