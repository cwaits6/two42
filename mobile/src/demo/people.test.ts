import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";
import { DEMO_WELCOME_TEAM } from "./serving";

const GROUP_B = DEMO_GROUPS[1].id;
const LEADER = "zoe.dummyfield@example.test";
const TEAM_ROW = "2 people asked to join Welcome Team";
const GROUP_A = DEMO_GROUPS[0].id;

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const group = (await backend.memberships(viewer)).find((g) => g.groupId === GROUP_B)!;
  return { backend, viewer, group };
}

describe("demo people pages", () => {
  it("gives the leader requests to approve, which leave the list and To do", async () => {
    const { backend, viewer, group } = await signIn(LEADER);
    expect((await backend.groupToDo(viewer, group)).map((r) => r.title)).toEqual(["3 people asked to join"]);
    const { requests } = await backend.joinRequests(viewer, GROUP_B);
    expect(requests.map((r) => r.first_name)).toEqual(["Rhea", "Silas"]);
    await expect(backend.reviewJoinRequest(requests[0].id, true)).resolves.toEqual({ ok: true });
    await expect(backend.reviewJoinRequest(requests[0].id, false)).resolves.toMatchObject({ ok: false, gone: true });
    expect((await backend.groupToDo(viewer, group)).map((r) => r.title)).toEqual(["2 people asked to join"]);
    const { newPeople } = await backend.joinRequests(viewer, GROUP_B);
    await expect(backend.reviewNewPersonRequest(GROUP_B, newPeople[0].id, true)).resolves.toEqual({ ok: true, outcome: "signup_sent" });
    await expect(backend.reviewNewPersonRequest(GROUP_B, newPeople[0].id, true)).resolves.toMatchObject({ ok: false, gone: true });
    expect((await backend.groupToDo(viewer, group)).map((r) => r.title)).toEqual(["1 person asked to join"]);
  });

  it("gives whoever leads the group a To do for the requests to join a team, which opens the team and goes with the last answer", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "admin@local.dev", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = (await backend.memberships(viewer)).find((g) => g.groupId === GROUP_A)!;
    const row = (await backend.groupToDo(viewer, group)).find((r) => r.kind === "team-request")!;
    expect(row).toMatchObject({ title: TEAM_ROW, detail: "Approve or decline", href: `/g/${GROUP_A}/serving/${DEMO_WELCOME_TEAM}` });
    const [first, second] = await backend.servingTeamRequests(viewer, group, DEMO_WELCOME_TEAM);
    await backend.servingAnswerRequest(first, true);
    expect((await backend.groupToDo(viewer, group)).map((r) => r.title)).toContain("1 person asked to join Welcome Team");
    await backend.servingAnswerRequest(second, false);
    expect((await backend.groupToDo(viewer, group)).some((r) => r.kind === "team-request")).toBe(false);
  });

  it("gives the team's lead, who does not lead the group, the same To do, and a member of the group none", async () => {
    const lead = createDemoBackend();
    await lead.auth.signInWithPassword({ email: "grace.testwell@example.test", password: SEED_PASSWORD });
    const grace = (await lead.viewer())!;
    const hers = (await lead.memberships(grace)).find((g) => g.groupId === GROUP_A)!;
    expect((await lead.groupToDo(grace, hers)).map((r) => r.title)).toEqual([TEAM_ROW]);
    const member = createDemoBackend();
    await member.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const henry = (await member.viewer())!;
    const his = (await member.memberships(henry)).find((g) => g.groupId === GROUP_A)!;
    await expect(member.groupToDo(henry, his)).resolves.toEqual([]);
  });

  it("gives a leader the drafts to publish, naming the draft while there is only one", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "admin@local.dev", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = (await backend.memberships(viewer)).find((g) => g.groupId === GROUP_A)!;
    const row = async () => (await backend.groupToDo(viewer, group)).find((r) => r.kind === "announcement");
    const [draft] = await backend.unpublishedAnnouncements(viewer, GROUP_A);
    expect(await row()).toMatchObject({ title: "1 announcement to publish", detail: "Christmas party plans", draftId: draft.id });
    await backend.addAnnouncement(viewer, GROUP_A, { title: "Picnic", content: "", is_published: false, published_at: null });
    expect(await row()).toMatchObject({ title: "2 announcements to publish" });
    expect(await row()).not.toHaveProperty("draftId");
    for (const { id, title, content } of await backend.unpublishedAnnouncements(viewer, GROUP_A)) {
      await backend.saveAnnouncement(viewer, GROUP_A, id, { title, content, is_published: true, published_at: new Date().toISOString() });
    }
    expect(await row()).toBeUndefined();
  });

  it("adds and revokes invite links", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const added = await backend.addInviteLink(viewer, GROUP_B, "7d", "1", false);
    if (!added.ok) throw new Error("not added");
    expect(added.invite.max_uses).toBe(1);
    expect((await backend.inviteLinks(viewer, GROUP_B))[0].id).toBe(added.invite.id);
    await expect(backend.revokeInviteLink(added.invite.id)).resolves.toMatchObject({ ok: true });
    expect((await backend.inviteLinks(viewer, GROUP_B))[0].revoked_at).not.toBeNull();
  });

  it("adds, renames and deletes labels, refusing a duplicate name", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await expect(backend.addLabel(viewer, GROUP_B, "Men", null)).resolves.toEqual({ ok: true });
    await expect(backend.addLabel(viewer, GROUP_B, "men", null)).resolves.toMatchObject({ ok: false, field: "name" });
    const men = (await backend.groupLabels(viewer, GROUP_B)).find((l) => l.name === "Men")!;
    await expect(backend.saveLabel(viewer, GROUP_B, men.id, "Brothers", "#7c9885")).resolves.toEqual({ ok: true });
    await expect(backend.deleteLabel(viewer, GROUP_B, men.id)).resolves.toEqual({ ok: true });
    expect((await backend.groupLabels(viewer, GROUP_B)).map((l) => l.name)).toEqual(["Tuesday table"]);
  });

  it("adds a member without an account, labels them and removes them, keeping the last leader", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await expect(
      backend.addMemberWithoutAccount(GROUP_B, { firstName: "Ann", lastName: "Lee", email: "", phone: "" }),
    ).resolves.toEqual({ added: true, id: expect.any(String), errors: null });
    let admin = await backend.memberAdmin(viewer, GROUP_B);
    const ann = admin.memberships.find((m) => admin.noAccount.includes(m.profileId))!;
    await expect(backend.setMemberLabels(viewer, GROUP_B, ann.id, [admin.labels[0].id], [])).resolves.toEqual({ ok: true });
    admin = await backend.memberAdmin(viewer, GROUP_B);
    expect(admin.applied[ann.profileId]).toEqual([admin.labels[0].id]);
    await expect(backend.removeGroupMember(viewer, GROUP_B, ann.id)).resolves.toEqual({ ok: true });
    const self = admin.memberships.find((m) => m.profileId === viewer.userId)!;
    await expect(backend.setMemberRole(viewer, GROUP_B, self.id, "member")).resolves.toEqual({
      ok: false,
      message: "A group needs at least one leader.",
    });
  });

  it("labels several members at once where the Directory reads it, and takes the label off again", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const admin = await backend.memberAdmin(viewer, GROUP_B);
    const [first, second] = admin.memberships;
    const label = admin.labels[0].id;
    await expect(backend.labelMembers(viewer, GROUP_B, [first.id, second.id], label, true)).resolves.toEqual({ ok: true });
    const { labelsByProfile } = (await backend.groupRoster(viewer, GROUP_B)).index;
    for (const { profileId } of [first, second]) expect(labelsByProfile.get(profileId)?.has(label)).toBe(true);
    await expect(backend.labelMembers(viewer, GROUP_B, [first.id, second.id], label, false)).resolves.toEqual({ ok: true });
    await expect(backend.labelMembers(viewer, GROUP_B, [first.id], label, false)).resolves.toEqual({ ok: false, message: "Could not remove the label." });
    await expect(backend.labelMembers(viewer, GROUP_B, [first.id, "gone"], label, true)).resolves.toEqual({ ok: false, message: "Could not apply the label." });
    expect((await backend.memberAdmin(viewer, GROUP_B)).applied[first.profileId]).toBeUndefined();
  });

  it("refuses to label members for someone who does not manage them", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const admin = await backend.memberAdmin(viewer, GROUP_B);
    await expect(backend.labelMembers(viewer, GROUP_B, [admin.memberships[0].id], admin.labels[0].id, true)).resolves.toEqual({
      ok: false,
      message: "Could not apply the label.",
    });
  });

  it("invites only someone added without an account", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const added = await backend.addMemberWithoutAccount(GROUP_B, { firstName: "Ann", lastName: "Lee", email: "ann@example.test", phone: "" });
    await expect(backend.inviteMemberWithoutAccount(GROUP_B, added.id!, "ann@example.test")).resolves.toEqual({ ok: true });
    await expect(backend.inviteMemberWithoutAccount(GROUP_B, viewer.userId, "x@example.test")).resolves.toMatchObject({ ok: false });
  });

  it("shows the Directory what the people pages wrote", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const { requests } = await backend.joinRequests(viewer, GROUP_B);
    await backend.reviewJoinRequest(requests[0].id, true);
    await backend.addMemberWithoutAccount(GROUP_B, { firstName: "Ann", lastName: "Lee", email: "", phone: "(217) 555-0199" });
    await backend.addLabel(viewer, GROUP_B, "Prayer partners", null);
    let directory = await backend.directory(viewer, [GROUP_B]);
    const rhea = directory.people.find((p) => p.first_name === "Rhea")!;
    const ann = directory.people.find((p) => p.first_name === "Ann")!;
    expect(ann).toMatchObject({ last_name: "Lee", phone_mobile: "+12175550199" });
    expect(directory.rosters[GROUP_B].has(rhea.id)).toBe(true);
    expect((await backend.groupRoster(viewer, GROUP_B)).labels.map((l) => l.name)).toContain("Prayer partners");

    const admin = await backend.memberAdmin(viewer, GROUP_B);
    await backend.saveMemberWithoutAccount(GROUP_B, ann.id, { firstName: "Anne", lastName: "Lee", email: "", phone: "" }, false);
    await backend.removeGroupMember(viewer, GROUP_B, admin.memberships.find((m) => m.profileId === rhea.id)!.id);
    directory = await backend.directory(viewer, [GROUP_B]);
    expect(directory.people.find((p) => p.id === ann.id)?.first_name).toBe("Anne");
    expect(directory.rosters[GROUP_B].has(rhea.id)).toBe(false);
  });

  it("gives a member no To do", async () => {
    const { backend, viewer, group } = await signIn("caleb.dummyfield@example.test");
    await expect(backend.groupToDo(viewer, group)).resolves.toEqual([]);
  });
});

describe("demo Member since", () => {
  const HENRY = "a0000000-0000-0000-0000-000000000111";
  const HANNAH = "a0000000-0000-0000-0000-000000000122";
  const RUTH = "a0000000-0000-0000-0000-000000000120";
  const ZOE = "a0000000-0000-0000-0000-000000000116";
  const GROUP_C = DEMO_GROUPS[2].id;

  it("gives a member the dates alone, and nothing about someone hidden", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const dates = await backend.groupDates(viewer, GROUP_B);
    expect(dates[HANNAH]).toEqual({ since: { year: 2019, month: 3, day: null }, origin: null, changedBy: null, joined: null });
    expect(dates[RUTH]).toBeUndefined();
    expect(await backend.groupDates(viewer, GROUP_C)).toEqual({});
  });

  it("gives the leader who set each date and when the account was made", async () => {
    const { backend, viewer } = await signIn(LEADER);
    const dates = await backend.groupDates(viewer, GROUP_B);
    expect(dates[HANNAH]).toEqual({ since: { year: 2019, month: 3, day: null }, origin: "set", changedBy: ZOE, joined: { year: 2026, month: 10 } });
    expect(dates[RUTH]).toBeUndefined();
  });

  it("lets a member set, change and clear their own date in each group, and nobody else's", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    expect(await backend.ownMemberSince(viewer)).toEqual({
      [DEMO_GROUPS[0].id]: { year: 2015, month: 9, day: null },
      [GROUP_B]: { year: 2021, month: 1, day: 12 },
    });
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, { year: 2020, month: 2, day: null })).resolves.toEqual({ ok: true });
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, null)).resolves.toEqual({ ok: true });
    expect((await backend.ownMemberSince(viewer))[GROUP_B]).toBeNull();
    await expect(backend.saveMemberSince(viewer, GROUP_B, HANNAH, null)).resolves.toMatchObject({ ok: false });
    await expect(backend.saveMemberSince(viewer, GROUP_C, HENRY, null)).resolves.toMatchObject({ ok: false });
  });

  it("refuses a date in the future and a day that is not in the month", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, { year: 2099, month: 1, day: null })).resolves.toMatchObject({
      ok: false,
      errors: { year: "Enter a date that isn't in the future." },
    });
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, { year: 2019, month: 2, day: 30 })).resolves.toMatchObject({
      ok: false,
      errors: { day: "Enter a day that is in that month." },
    });
  });

  it("lets the leader set and clear anyone's but a hidden person's, and names the leader on it", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, { year: 2018, month: 5, day: null })).resolves.toEqual({ ok: true });
    expect((await backend.groupDates(viewer, GROUP_B))[HENRY]).toMatchObject({ since: { year: 2018, month: 5, day: null }, origin: "set", changedBy: ZOE });
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, null)).resolves.toEqual({ ok: true });
    expect((await backend.groupDates(viewer, GROUP_B))[HENRY]).toMatchObject({ since: null, origin: "cleared", changedBy: ZOE });
    await expect(backend.saveMemberSince(viewer, GROUP_B, RUTH, { year: 2018, month: 5, day: null })).resolves.toMatchObject({ ok: false });
  });

  it("keeps who set a date when the same date is saved again", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await expect(backend.saveMemberSince(viewer, GROUP_B, HENRY, { year: 2021, month: 1, day: 12 })).resolves.toEqual({ ok: true });
    expect((await backend.groupDates(viewer, GROUP_B))[HENRY]).toMatchObject({ changedBy: HENRY });
  });

  it("fills in today for someone a leader adds, and drops the date when they are removed", async () => {
    const { backend, viewer } = await signIn(LEADER);
    await backend.addMemberWithoutAccount(GROUP_B, { firstName: "Ann", lastName: "Lee", email: "", phone: "" });
    const admin = await backend.memberAdmin(viewer, GROUP_B);
    const ann = admin.memberships.find((m) => admin.noAccount.includes(m.profileId))!;
    const held = (await backend.groupDates(viewer, GROUP_B))[ann.profileId];
    expect(held).toMatchObject({ origin: "filled", changedBy: null, joined: null });
    const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" })
      .format(new Date())
      .split("-")
      .map(Number);
    expect(held.since).toEqual({ year, month, day });
    await backend.removeGroupMember(viewer, GROUP_B, ann.id);
    expect((await backend.groupDates(viewer, GROUP_B))[ann.profileId]).toBeUndefined();
  });
});
