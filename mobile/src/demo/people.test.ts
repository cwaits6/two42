import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const GROUP_B = DEMO_GROUPS[1].id;
const LEADER = "zoe.dummyfield@example.test";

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
    ).resolves.toEqual({ added: true, errors: null });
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
