import { creationActionFor } from "@/shared/groupCreation";

import { createDemoBackend } from "./backend";
import { DEMO_NO_ACCOUNT_PERSON, DEMO_PENDING_PERSON } from "./churchAdmin";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const ADMIN = "admin@local.dev";
const MEMBER = "henry.mockingham@example.test";
const HENRY = "a0000000-0000-0000-0000-000000000111";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo church admin", () => {
  it("counts and lists the church's requests, join requests from every group included", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const read = await backend.churchRequests(viewer);
    expect(read.access?.map((r) => r.name)).toEqual(["Nora Testwell", "Owen Fauxley"]);
    expect(new Set(read.join?.map((r) => r.group.id))).toEqual(new Set(DEMO_GROUPS.slice(0, 2).map((g) => g.id)));
    expect(await backend.churchRequestsWaiting(viewer)).toBe(read.waiting);
    expect(read.waiting).toBe(read.access!.length + read.group!.length + read.join!.length + read.family!.length);
  });

  it("approves and declines once; a second decision is already reviewed", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const [nora, owen] = (await backend.churchRequests(viewer)).access!;
    expect(await backend.approveAccessRequest(nora)).toEqual({ ok: true });
    expect(await backend.declineAccessRequest(viewer, owen.id)).toEqual({ ok: true });
    expect(await backend.declineAccessRequest(viewer, nora.id)).toEqual({ ok: false, message: "This request was already reviewed.", gone: true });
    expect((await backend.churchRequests(viewer)).access).toEqual([]);
    // An approved request is an invite until that person signs up.
    expect((await backend.churchPeople(viewer)).invited.map((i) => i.name)).toContain("Nora Testwell");
  });

  it("approves a member's group request into a group they lead", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    const requested = await backend.requestGroup(viewer, { name: "Young adults", description: null });
    expect(requested.ok).toBe(true);
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    const admin = (await backend.viewer())!;
    const [request] = (await backend.churchRequests(admin)).group!;
    expect(request.requester).toMatchObject({ first_name: "Henry" });
    expect(await backend.approveGroupRequest(request.id)).toEqual({ ok: true });
    expect((await backend.churchRequests(admin)).group).toEqual([]);
    expect((await backend.approveGroupRequest(request.id)).ok).toBe(false);
    // A decided request's id is never handed out again, so no two approved groups share one.
    const again = await backend.requestGroup(admin, { name: "Another group", description: null });
    expect(again.ok && again.request.id).not.toBe(request.id);
  });

  it("drops a deleted account's group request, so a stale approval fails", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    expect((await backend.requestGroup(viewer, { name: "Young adults", description: null })).ok).toBe(true);
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    const admin = (await backend.viewer())!;
    const [request] = (await backend.churchRequests(admin)).group!;
    const waiting = await backend.churchRequestsWaiting(admin);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    expect((await backend.churchRequests(admin)).group).toEqual([]);
    expect(await backend.churchRequestsWaiting(admin)).toBe(waiting! - 1);
    expect((await backend.approveGroupRequest(request.id)).ok).toBe(false);
    expect((await backend.churchGroups(admin)).some((g) => g.name === "Young adults")).toBe(false);
  });

  it("lists everyone with their standing, and changes a role but never the last church admin's", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const people = await backend.churchPeople(viewer);
    expect(people.members.find((m) => m.id === DEMO_PENDING_PERSON)).toMatchObject({ role: "pending", has_login: true });
    expect(people.members.find((m) => m.id === DEMO_NO_ACCOUNT_PERSON)).toMatchObject({ has_login: false });
    expect(people.invited.map((i) => i.name)).toEqual(["Quinn Invitedson"]);
    expect(await backend.setChurchRole(viewer, DEMO_PENDING_PERSON, "member")).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, DEMO_PENDING_PERSON))?.role).toBe("member");
    expect(await backend.setChurchRole(viewer, viewer.userId, "member")).toMatchObject({ ok: false, changed: true });
  });

  it("saves a member's profile, email and household, and refuses an address someone else uses", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const [household] = await backend.churchHouseholds(viewer);
    expect(await backend.saveChurchMember(viewer, HENRY, { occupation: "Teacher", family_id: household.id })).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, HENRY))?.profile).toMatchObject({ occupation: "Teacher", family_id: household.id });
    expect(await backend.saveChurchMember(viewer, HENRY, { email: "admin@local.dev" })).toMatchObject({ ok: false, field: "email" });
    expect(await backend.saveChurchMember(viewer, HENRY, { email: "henry.new@example.test" })).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, HENRY))?.email).toBe("henry.new@example.test");
    expect(await backend.saveChurchMember(viewer, viewer.userId, { email: "admin.new@example.test" })).toEqual({ ok: true });
    expect((await backend.ownProfile(viewer))?.email).toBe("admin.new@example.test");
  });

  it("invites someone new and refuses an address with an account or an invite", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const invite = { email: "new.person@example.test", firstName: "new", lastName: "person", householdId: null, relationship: null };
    expect(await backend.invitePerson(invite)).toEqual({ ok: true });
    expect((await backend.churchPeople(viewer)).invited.map((i) => i.name)).toContain("New Person");
    expect((await backend.invitePerson(invite)).ok).toBe(false);
    expect(await backend.invitePerson({ ...invite, email: MEMBER })).toMatchObject({ fieldErrors: { email: expect.stringContaining("already has an account") } });
    expect(await backend.invitePerson({ ...invite, email: "" })).toMatchObject({ fieldErrors: { email: "Enter an email address." } });
  });

  it("needs a relationship for an invite into a household", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const [household] = await backend.churchHouseholds(viewer);
    const invite = { email: "sky.newcomb@example.test", firstName: "Sky", lastName: "Newcomb", householdId: household.id, relationship: null };
    expect(await backend.invitePerson(invite)).toMatchObject({ fieldErrors: { relationship: "Choose their relationship." } });
    expect(await backend.invitePerson({ ...invite, relationship: "child" as const })).toEqual({ ok: true });
  });

  it("names the households where someone else is Primary, never counting the person asked about", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const { profile } = (await backend.churchMember(viewer, HENRY))!;
    expect(profile.relationship).toBe("primary");
    expect(await backend.householdsWithPrimary(viewer, viewer.userId)).toContain(profile.family_id);
    expect(await backend.householdsWithPrimary(viewer, HENRY)).not.toContain(profile.family_id);
  });

  it("counts only people with an account as joined, with a church admin's address edits", async () => {
    const { backend } = await signIn("zoe.dummyfield@example.test");
    const added = await backend.addMemberWithoutAccount(DEMO_GROUPS[1].id, { firstName: "Nia", lastName: "Noaccount", email: "nia@example.test", phone: "" });
    expect(added.added).toBe(true);
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    const admin = (await backend.viewer())!;
    expect(await backend.saveChurchMember(admin, HENRY, { email: "henry.new@example.test" })).toEqual({ ok: true });
    const joined = await backend.churchMemberEmails();
    expect(joined.has("nia@example.test")).toBe(false);
    expect(joined.has("henry.new@example.test")).toBe(true);
    expect(joined.has(MEMBER)).toBe(false);
    expect(joined.has(ADMIN)).toBe(true);
  });

  it("reads the church settings a church admin saves in the directory and Find a group", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const groupIds = DEMO_GROUPS.map((g) => g.id);
    const before = await backend.directory(viewer, groupIds);
    expect(before).toMatchObject({ orgVisible: false, discoveryOn: true });
    expect((await backend.findAGroup(viewer)).groups.length).toBeGreaterThan(0);

    await backend.saveDirectoryVisibility(viewer, true);
    await backend.saveGroupDiscovery(viewer, false);
    await backend.saveGroupCreationPolicy(viewer, "open");
    const after = await backend.directory(viewer, groupIds);
    expect(after).toMatchObject({ orgVisible: true, discoveryOn: false });
    expect(after.people.length).toBeGreaterThan(before.people.length);
    expect(await backend.discoveryOn(viewer)).toBe(false);
    const finding = await backend.findAGroup(viewer);
    expect(finding).toMatchObject({ discoveryOn: false, groups: [] });
    expect(finding.creation).toEqual(creationActionFor("open", true));
  });

  it("lets a member add a group once a church admin opens group creation", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    expect((await backend.addGroup(viewer, { name: "Runners", description: null }, null)).ok).toBe(false);
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    await backend.saveGroupCreationPolicy((await backend.viewer())!, "open");
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: MEMBER, password: SEED_PASSWORD });
    const member = (await backend.viewer())!;
    expect((await backend.findAGroup(member)).creation).toEqual(creationActionFor("open", false));
    expect(await backend.addGroup(member, { name: "Runners", description: null }, null)).toMatchObject({ ok: true, viewerIsLeader: true });
  });

  it("gives a member nothing and refuses their writes", async () => {
    const { backend, viewer } = await signIn(MEMBER);
    expect(await backend.churchRequestsWaiting(viewer)).toBe(0);
    expect(await backend.churchPeople(viewer)).toEqual({ members: [], invited: [] });
    expect(await backend.churchMember(viewer, HENRY)).toBeNull();
    expect((await backend.setChurchRole(viewer, HENRY, "admin")).ok).toBe(false);
    expect((await backend.declineAccessRequest(viewer, "9a000000-0000-0000-0000-000000000001")).ok).toBe(false);
  });
});
