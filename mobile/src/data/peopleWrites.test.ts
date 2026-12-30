import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";

import { createSupabasePeople } from "./peopleSupabase";
import {
  addGroupMember,
  addInviteLink,
  addLabel,
  addMemberWithoutAccount,
  inviteMemberWithoutAccount,
  deleteLabel,
  labelMembers,
  removeGroupMember,
  reviewJoinRequest,
  revokeInviteLink,
  saveLabel,
  saveMemberSince,
  saveMemberWithoutAccount,
  setMemberLabels,
  setMemberRole,
} from "./peopleWrites";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;
const TOKEN_SECRET = "tok-secret-123";

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: unknown) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => jest.clearAllMocks());

describe("reviewJoinRequest", () => {
  it("calls the RPC the web calls, with the request and the answer", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(reviewJoinRequest(client, "r1", true)).resolves.toEqual({ ok: true });
    expect(statements).toEqual([expect.objectContaining({ op: "rpc", table: "review_group_join_request", values: { _request_id: "r1", _approve: true } })]);
  });

  it.each([
    ["GJ004", "That request is no longer pending.", true],
    ["GJ002", "That person's account isn't active, so they can't be added.", false],
    ["XX000", "Couldn't update the request. Try again.", false],
  ])("words a %s refusal as the web does", async (code, message, gone) => {
    const { client } = recordingClient(() => failed(code));
    await expect(reviewJoinRequest(client, "r1", false)).resolves.toEqual({ ok: false, message, gone });
  });
});

describe("invite links", () => {
  it("adds a link with the presets' expiry and uses, as the viewer", async () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const row = { id: "i1", token: "t", created_at: now.toISOString(), expires_at: "x", max_uses: 1, revoked_at: null, requires_approval: true };
    const { client, statements } = recordingClient(() => ok(row));
    await expect(addInviteLink(client, viewer, "g1", "7d", "1", true, now)).resolves.toEqual({
      ok: true,
      invite: { ...row, uses: 0, creator: null },
    });
    expect(statements[0]).toMatchObject({
      table: "group_invites",
      op: "insert",
      values: { group_id: "g1", created_by: "u1", expires_at: "2026-12-08T12:00:00.000Z", max_uses: 1, requires_approval: true },
    });
  });

  it("says so when the link isn't added", async () => {
    const { client } = recordingClient(() => failed());
    await expect(addInviteLink(client, viewer, "g1", "never", "unlimited", false)).resolves.toEqual({
      ok: false,
      message: "Couldn't add the link. Try again.",
    });
  });

  it("revokes through the web's route with the member's token, and never logs the link", async () => {
    const fetchMock = respond(200, { revoked_at: "2026-12-01T00:00:00Z" });
    await expect(revokeInviteLink(webClient(TOKEN_SECRET), "i1")).resolves.toEqual({ ok: true, revokedAt: "2026-12-01T00:00:00Z" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/group-invites\/i1\/revoke$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN_SECRET}`);
  });

  it.each([404, 500])("says the link wasn't revoked on a %s", async (status) => {
    respond(status, { error: "nope" });
    await expect(revokeInviteLink(webClient("t"), "i1")).resolves.toEqual({ ok: false, message: "Couldn't revoke the link. Try again." });
    const logged = JSON.stringify([jest.mocked(logWarn).mock.calls, jest.mocked(logError).mock.calls]);
    expect(logged).not.toContain("i1");
  });
});

describe("labels", () => {
  it("adds a label by its trimmed name", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(addLabel(client, "g1", "  Tuesday table ", "#b85c38")).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "group_labels", op: "insert", values: { group_id: "g1", name: "Tuesday table", color: "#b85c38" } });
  });

  it("refuses an empty name or a color that isn't one before writing", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(addLabel(client, "g1", " ", null)).resolves.toEqual({ ok: false, field: "name", message: "Enter a label name." });
    await expect(addLabel(client, "g1", "Men", "red")).resolves.toEqual({ ok: false, message: "Choose a color." });
    expect(statements).toEqual([]);
  });

  it("puts the web's duplicate sentence under the name", async () => {
    const { client } = recordingClient(() => failed("23505"));
    await expect(saveLabel(client, viewer, "g1", "l1", "Men", null)).resolves.toEqual({
      ok: false,
      field: "name",
      message: "A label with that name already exists. Enter a different name.",
    });
  });

  it("saves within the church and the group, and counts a save that touched nothing as refused", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(saveLabel(client, viewer, "g1", "l1", "Men", null)).resolves.toEqual({ ok: false, message: "Couldn't save the label. Try again." });
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "group_id", "g1")).toBe(true);
    expect(statements[0].columns).toBe("id");
  });

  it("deletes a label", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "l1" }]));
    await expect(deleteLabel(client, viewer, "g1", "l1")).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "group_labels", op: "delete" });
    expect(has(statements[0], "eq", "id", "l1")).toBe(true);
  });
});

describe("members", () => {
  it("adds someone with an account as a member, added by the viewer", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(addGroupMember(client, viewer, "g1", "p1")).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({
      table: "group_members",
      op: "insert",
      values: { group_id: "g1", profile_id: "p1", role: "member", added_by: "u1" },
    });
  });

  it("says when they're already in the group", async () => {
    const { client } = recordingClient(() => failed("23505"));
    await expect(addGroupMember(client, viewer, "g1", "p1")).resolves.toEqual({ ok: false, message: "Already in this group." });
  });

  it("adds a member without an account through the web's route", async () => {
    const fetchMock = respond(200, { id: "p9" });
    const draft = { firstName: "Ann", lastName: "Lee", email: "", phone: "" };
    await expect(addMemberWithoutAccount(webClient("t"), "g1", draft)).resolves.toEqual({ added: true, id: "p9", errors: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/groups\/g1\/members\/without-account$/);
    expect(JSON.parse(init?.body as string)).toEqual(draft);
  });

  it("keeps a refused contact detail beside an added member", async () => {
    respond(200, { id: "p9", field: "email", error: "Someone in this church already uses that email." });
    await expect(
      addMemberWithoutAccount(webClient("t"), "g1", { firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: "" }),
    ).resolves.toEqual({ added: true, id: "p9", errors: { email: "Someone in this church already uses that email." } });
  });

  it("puts a refused field's message under it, and a failure under the first name", async () => {
    respond(400, { field: "phone", error: "Enter a valid phone number." });
    await expect(addMemberWithoutAccount(webClient("t"), "g1", { firstName: "A", lastName: "B", email: "", phone: "1" })).resolves.toEqual({
      added: false,
      errors: { phone: "Enter a valid phone number." },
    });
    respond(500, { error: "Could not add this member." });
    await expect(addMemberWithoutAccount(webClient("t"), "g1", { firstName: "A", lastName: "B", email: "", phone: "" })).resolves.toEqual({
      added: false,
      errors: { firstName: "Could not add this member." },
    });
  });

  it("calls an add with no answer unknown, since it may have landed", async () => {
    const draft = { firstName: "A", lastName: "B", email: "", phone: "" };
    respond(502, null);
    await expect(addMemberWithoutAccount(webClient("t"), "g1", draft)).resolves.toEqual({ added: false, unknown: true, errors: null });
    jest.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("timed out"));
    await expect(addMemberWithoutAccount(webClient("t"), "g1", draft)).resolves.toEqual({ added: false, unknown: true, errors: null });
  });

  it("sends the invite through the web's route, and takes only its own answer as sent", async () => {
    const fetchMock = respond(200, { sent: true });
    await expect(inviteMemberWithoutAccount(webClient("t"), "g1", "p9", "ann@example.test")).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/groups\/g1\/members\/p9\/invite$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ email: "ann@example.test" });
    respond(200, null);
    await expect(inviteMemberWithoutAccount(webClient("t"), "g1", "p9", "ann@example.test")).resolves.toEqual({
      ok: false,
      message: "Couldn't send the invite. Try again.",
    });
  });

  it("sends the app's invite to the person, in the group", async () => {
    const fetchMock = respond(200, { sent: true });
    await expect(createSupabasePeople(webClient("t")).inviteMemberWithoutAccount("g1", "p9", "ann@example.test")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/groups\/g1\/members\/p9\/invite$/);
  });

  it("shows the invite route's known refusals, never other server text, and logs no address", async () => {
    const send = (token: string | null = "t") => inviteMemberWithoutAccount(webClient(token), "g1", "p9", "ann@example.test");
    respond(409, { field: "email", error: "Someone in this church already uses that email, or has an invite waiting at it." });
    await expect(send()).resolves.toEqual({
      ok: false,
      message: "Someone in this church already uses that email, or has an invite waiting at it.",
    });
    respond(403, { error: "ann@example.test is not allowed" });
    await expect(send()).resolves.toEqual({ ok: false, message: "Couldn't send the invite. You don't have permission to do that." });
    await expect(send(null)).resolves.toEqual({ ok: false, message: "Couldn't send the invite. Sign in again, then try again." });
    jest.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("timed out"));
    await expect(send()).resolves.toEqual({ ok: false, message: "Couldn't send the invite. Check your connection and try again." });
    expect(JSON.stringify([jest.mocked(logWarn).mock.calls, jest.mocked(logError).mock.calls])).not.toContain("ann@example.test");
  });

  it("saves a member without an account's details through the web's RPC", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(
      saveMemberWithoutAccount(client, "g1", "p1", { firstName: " Ann ", lastName: "Lee", email: "a@b.co ", phone: "(217) 555-0199" }, false),
    ).resolves.toBeNull();
    expect(statements[0]).toMatchObject({
      op: "rpc",
      table: "group_member_without_account_update",
      values: { _group_id: "g1", _profile_id: "p1", _first_name: "Ann", _last_name: "Lee", _email: "a@b.co", _phone: "+12175550199" },
    });
  });

  it.each([
    ["NA003", { email: "Someone in this church already uses that email." }],
    ["NA004", { firstName: "Check the name and email, then try again." }],
    ["MA007", { email: "They're setting up their account right now. Try again in a few minutes." }],
    ["XX000", { firstName: "Could not save this member." }],
  ])("words a %s refusal of the details as the web does", async (code, errors) => {
    const { client } = recordingClient(() => failed(code));
    await expect(saveMemberWithoutAccount(client, "g1", "p1", { firstName: "A", lastName: "B", email: "", phone: "" }, false)).resolves.toEqual(errors);
  });

  it("sends the name alone from a form that didn't show the email and phone", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(saveMemberWithoutAccount(client, "g1", "p1", { firstName: " Ann ", lastName: "Lee", email: "", phone: "" }, true)).resolves.toBeNull();
    expect(statements).toHaveLength(1);
    expect(statements[0].table).toBe("group_member_without_account_rename");
    expect(statements[0].values).toEqual({ _group_id: "g1", _profile_id: "p1", _first_name: "Ann", _last_name: "Lee" });
  });

  it("changes a role, and says a group needs a leader", async () => {
    const changed = recordingClient(() => ok([{ id: "m1" }]));
    await expect(setMemberRole(changed.client, viewer, "g1", "m1", "leader")).resolves.toEqual({ ok: true });
    expect(changed.statements[0]).toMatchObject({ table: "group_members", op: "update", values: { role: "leader" } });
    const last = recordingClient(() => failed("GL001"));
    await expect(setMemberRole(last.client, viewer, "g1", "m1", "member")).resolves.toEqual({
      ok: false,
      message: "A group needs at least one leader.",
    });
  });

  it("removes a member, and counts a removal that touched nothing as refused", async () => {
    const removed = recordingClient(() => ok([{ id: "m1" }]));
    await expect(removeGroupMember(removed.client, viewer, "g1", "m1")).resolves.toEqual({ ok: true });
    expect(has(removed.statements[0], "eq", "org_id", "o1")).toBe(true);
    const none = recordingClient(() => ok([]));
    await expect(removeGroupMember(none.client, viewer, "g1", "m1")).resolves.toEqual({ ok: false, message: "Could not remove this member." });
  });

  it("applies and removes labels on one member", async () => {
    const { client, statements } = recordingClient(() => ok([{ group_member_id: "m1" }]));
    await expect(setMemberLabels(client, viewer, "g1", "m1", ["l1"], ["l2"])).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({
      table: "group_member_labels",
      op: "upsert",
      values: { group_id: "g1", group_member_id: "m1", label_id: "l1", applied_by: "u1" },
    });
    expect(statements[1]).toMatchObject({ table: "group_member_labels", op: "delete" });
    expect(has(statements[1], "eq", "label_id", "l2")).toBe(true);
  });

  it("names the label changes that landed when another was refused", async () => {
    const { client } = recordingClient((s) => (s.op === "upsert" ? ok(null) : ok([])));
    await expect(setMemberLabels(client, viewer, "g1", "m1", ["l1"], ["l2"])).resolves.toEqual({
      ok: false,
      message: "Could not remove the label.",
      added: ["l1"],
      removed: [],
    });
  });
});

describe("saveMemberSince", () => {
  it("sends the date, and nulls to clear it", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(saveMemberSince(client, "g1", "p1", { year: 2015, month: 9, day: null })).resolves.toEqual({ ok: true });
    await expect(saveMemberSince(client, "g1", "p1", null)).resolves.toEqual({ ok: true });
    expect(statements.map((s) => s.values)).toEqual([
      { _group_id: "g1", _profile_id: "p1", _year: 2015, _month: 9, _day: null },
      { _group_id: "g1", _profile_id: "p1", _year: null, _month: null, _day: null },
    ]);
    expect(statements[0]).toMatchObject({ op: "rpc", table: "member_since_save" });
  });

  it("sends the day when one was given", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(saveMemberSince(client, "g1", "p1", { year: 2014, month: 2, day: 28 })).resolves.toEqual({ ok: true });
    expect(statements[0].values).toEqual({ _group_id: "g1", _profile_id: "p1", _year: 2014, _month: 2, _day: 28 });
  });

  it.each([
    ["MS002", { month: "Choose a month and enter a year." }],
    ["MS003", { day: "Enter a day that is in that month." }],
    ["MS004", { year: "Enter a date that isn't in the future." }],
  ])("puts a %s refusal on the part to correct", async (code, errors) => {
    const { client } = recordingClient(() => failed(code));
    await expect(saveMemberSince(client, "g1", "p1", { year: 2015, month: 9, day: 31 })).resolves.toEqual({
      ok: false,
      message: Object.values(errors)[0],
      errors,
    });
    expect(logError).not.toHaveBeenCalled();
  });

  it("does not log a save the viewer may not make", async () => {
    const { client } = recordingClient(() => failed("42501"));
    await expect(saveMemberSince(client, "g1", "p1", null)).resolves.toEqual({ ok: false, message: "Couldn't save Member since. Try again." });
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs any other failure", async () => {
    const { client } = recordingClient(() => failed("XX000"));
    await expect(saveMemberSince(client, "g1", "p1", null)).resolves.toEqual({ ok: false, message: "Couldn't save Member since. Try again." });
    expect(logError).toHaveBeenCalled();
  });
});

describe("labelMembers", () => {
  it("reaches the group, label and member the screen named, through the backend", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(createSupabasePeople(client).labelMembers(viewer, "g1", ["m1"], "l1", true)).resolves.toEqual({ ok: true });
    expect(statements).toEqual([
      expect.objectContaining({
        table: "group_member_labels",
        values: [{ group_id: "g1", group_member_id: "m1", label_id: "l1", applied_by: "u1" }],
      }),
    ]);
  });

  it("applies the label to every member in one statement, leaving one who already has it alone", async () => {
    const { client, statements } = recordingClient(() => ok(null));
    await expect(labelMembers(client, viewer, "g1", ["m1", "m2"], "l1", true)).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({
      table: "group_member_labels",
      op: "upsert",
      values: [
        { group_id: "g1", group_member_id: "m1", label_id: "l1", applied_by: "u1" },
        { group_id: "g1", group_member_id: "m2", label_id: "l1", applied_by: "u1" },
      ],
      // No one may update a label's row, so without this one person who has it would refuse the whole write.
      options: { onConflict: "group_member_id,label_id", ignoreDuplicates: true },
    });
  });

  it("removes the label within the church, the group and the members chosen", async () => {
    const { client, statements } = recordingClient(() => ok([{ group_member_id: "m1" }]));
    await expect(labelMembers(client, viewer, "g1", ["m1", "m2"], "l1", false)).resolves.toEqual({ ok: true });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ table: "group_member_labels", op: "delete", columns: "group_member_id" });
    for (const filter of [["org_id", "o1"], ["group_id", "g1"], ["label_id", "l1"]]) expect(has(statements[0], "eq", ...filter)).toBe(true);
    expect(has(statements[0], "in", "group_member_id", ["m1", "m2"])).toBe(true);
  });

  it("removes from a large group in turns, and is refused only when none of them touched a row", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `m${i}`);
    const some = recordingClient((s) => (has(s, "in", "group_member_id", ids.slice(100)) ? ok([{}]) : ok([])));
    await expect(labelMembers(some.client, viewer, "g1", ids, "l1", false)).resolves.toEqual({ ok: true });
    expect(some.statements).toHaveLength(2);
    const none = recordingClient(() => ok([]));
    await expect(labelMembers(none.client, viewer, "g1", ids, "l1", false)).resolves.toEqual({ ok: false, message: "Could not remove the label." });
  });

  it("says part of it landed when a later turn fails", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `m${i}`);
    const { client } = recordingClient((s) => (has(s, "in", "group_member_id", ids.slice(0, 100)) ? ok([{}]) : failed()));
    await expect(labelMembers(client, viewer, "g1", ids, "l1", false)).resolves.toEqual({
      ok: false,
      message: "Could not remove the label.",
      changed: true,
    });
  });

  it("says so when the label isn't applied, and writes nothing for no one", async () => {
    await expect(labelMembers(recordingClient(() => failed("42501")).client, viewer, "g1", ["m1"], "l1", true)).resolves.toEqual({
      ok: false,
      message: "Could not apply the label.",
    });
    const { client, statements } = recordingClient(() => ok(null));
    await expect(labelMembers(client, viewer, "g1", [], "l1", true)).resolves.toEqual({ ok: true });
    expect(statements).toEqual([]);
  });
});
