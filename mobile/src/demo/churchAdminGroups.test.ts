import { leaderCandidates, leadersOf } from "@/shared/groupLeaders";

import { createDemoBackend } from "./backend";
import { DEMO_PENDING_PERSON } from "./churchAdmin";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const ADMIN = "admin@local.dev";
const MEMBER = "henry.mockingham@example.test";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const CALEB = "a0000000-0000-0000-0000-000000000117";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo church admin groups", () => {
  it("lists every group with its leaders and count, and nothing for a member", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const groups = await backend.churchGroups(viewer);
    expect(groups.map((g) => g.id)).toEqual(expect.arrayContaining(DEMO_GROUPS.map((g) => g.id)));
    const first = groups.find((g) => g.id === DEMO_GROUPS[0].id)!;
    expect(first.memberCount).toBe((await backend.churchGroup(viewer, first.id))!.people.length);
    const { backend: other, viewer: henry } = await signIn(MEMBER);
    expect(await other.churchGroups(henry)).toEqual([]);
  });

  it("names a leader from outside the group, then steps them down, but never the last one", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const groupId = DEMO_GROUPS[0].id;
    const roster = await backend.groupLeaderRoster(viewer, groupId);
    const outsider = leaderCandidates(roster, "").find((c) => !c.inGroup)!;
    expect(await backend.addGroupLeader(viewer, groupId, outsider.person.id, false)).toEqual({ ok: true });
    const after = await backend.groupLeaderRoster(viewer, groupId);
    expect(leadersOf(after).map((p) => p.id)).toContain(outsider.person.id);
    expect(await backend.removeGroupLeader(viewer, groupId, outsider.person.id)).toEqual({ ok: true });
    const leaders = leadersOf(await backend.groupLeaderRoster(viewer, groupId));
    for (const leader of leaders.slice(1)) await backend.removeGroupLeader(viewer, groupId, leader.id);
    expect(await backend.removeGroupLeader(viewer, groupId, leaders[0].id)).toEqual({ ok: false, message: "A group needs at least one leader." });
  });

  it("offers an approved account the demo holds itself as a leader, and adds them", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const groupId = DEMO_GROUPS[0].id;
    const piper = async () => leaderCandidates(await backend.groupLeaderRoster(viewer, groupId), "piper");
    expect(await piper()).toEqual([]);
    expect(await backend.setChurchRole(viewer, DEMO_PENDING_PERSON, "member")).toEqual({ ok: true });
    const [candidate] = await piper();
    expect(candidate).toMatchObject({ person: { id: DEMO_PENDING_PERSON, first_name: "Piper" }, inGroup: false });
    expect(await backend.addGroupLeader(viewer, groupId, DEMO_PENDING_PERSON, false)).toEqual({ ok: true });
    expect(leadersOf(await backend.groupLeaderRoster(viewer, groupId)).map((p) => p.id)).toContain(DEMO_PENDING_PERSON);
    const group = await backend.churchGroup(viewer, groupId);
    expect(group?.people).toContainEqual({ id: DEMO_PENDING_PERSON, leader: true, name: "Piper Pendingly" });
  });

  it("shows an edit to a promoted account's name in the group's people as well as its church admin page", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const groupId = DEMO_GROUPS[0].id;
    expect(await backend.setChurchRole(viewer, DEMO_PENDING_PERSON, "member")).toEqual({ ok: true });
    expect(await backend.addGroupLeader(viewer, groupId, DEMO_PENDING_PERSON, false)).toEqual({ ok: true });
    expect((await backend.saveChurchMember(viewer, DEMO_PENDING_PERSON, { last_name: "Promoted" })).ok).toBe(true);
    expect((await backend.churchGroup(viewer, groupId))?.people).toContainEqual({ id: DEMO_PENDING_PERSON, leader: true, name: "Piper Promoted" });
    expect((await backend.people(viewer, groupId)).find((p) => p.id === DEMO_PENDING_PERSON)).toMatchObject({ first_name: "Piper", last_name: "Promoted" });
  });

  it("leaves a deleted account out of the new-group leader choices", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect((await backend.leaderChoices(viewer)).some((c) => c.id === HENRY)).toBe(true);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    const choices = await backend.leaderChoices(viewer);
    expect(choices.some((c) => c.id === HENRY)).toBe(false);
    expect(choices.some((c) => c.id === ZOE)).toBe(true);
  });

  it("reviews a deletion from the account's own groups and household", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const zoe = await backend.memberDeletionReview(ZOE);
    expect(zoe.kind === "review" && zoe.copy.stays).toEqual(
      expect.arrayContaining([
        "The Dummyfield household, and everyone else's details in it",
        "1 group with no leader until a church admin adds one",
      ]),
    );
    expect(await backend.addGroupLeader(viewer, DEMO_GROUPS[1].id, CALEB, true)).toEqual({ ok: true });
    const coLed = await backend.memberDeletionReview(ZOE);
    expect(coLed.kind === "review" && coLed.copy.stays.some((s) => s.includes("with no leader"))).toBe(false);
    const piper = await backend.memberDeletionReview(DEMO_PENDING_PERSON);
    expect(piper.kind === "review" && piper.copy.stays.some((s) => s.includes("household") || s.includes("with no leader"))).toBe(false);
    expect(piper.kind === "review" && piper.copy.goes.some((s) => s.includes("household"))).toBe(false);
  });

  it("leaves someone moved to pending out of the leader choices, unless they already lead", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const [groupId, ledId] = DEMO_GROUPS.slice(0, 2).map((g) => g.id);
    const listed = async (id: string) => (await backend.groupLeaderRoster(viewer, id)).people.some((p) => p.id === HENRY);
    expect(await listed(groupId)).toBe(true);
    expect(await backend.addGroupLeader(viewer, ledId, HENRY, true)).toEqual({ ok: true });
    expect(await backend.setChurchRole(viewer, HENRY, "pending")).toEqual({ ok: true });
    expect(await listed(groupId)).toBe(false);
    expect(await listed(ledId)).toBe(true);
  });

  it("reviews and deletes an account once; it is gone from Members, groups and households afterwards", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const review = await backend.memberDeletionReview(HENRY);
    expect(review.kind).toBe("review");
    const inGroups = async () =>
      (await Promise.all(DEMO_GROUPS.map((g) => backend.churchGroup(viewer, g.id)))).some((g) => g?.people.some((p) => p.id === HENRY));
    const inHouseholds = async () => (await backend.adminHouseholds(viewer)).some((h) => h.members.some((m) => m.id === HENRY));
    expect(await inGroups()).toBe(true);
    expect(await inHouseholds()).toBe(true);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    expect((await backend.churchPeople(viewer)).members.some((m) => m.id === HENRY)).toBe(false);
    expect(await inGroups()).toBe(false);
    expect(await inHouseholds()).toBe(false);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "gone", message: "That account is already deleted." });
  });

  it("leaves a deleted account out of their household's page and its edit route", async () => {
    const { backend } = await signIn(ADMIN);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: "chloe.mockingham@example.test", password: SEED_PASSWORD });
    const chloe = (await backend.viewer())!;
    const { profile } = (await backend.ownProfile(chloe))!;
    const household = (await backend.ownHousehold(chloe, profile))!;
    expect(household.people.some((p) => p.id === HENRY)).toBe(false);
    expect(household.people.length).toBeGreaterThan(0);
    expect(await backend.householdMemberProfile(chloe, household.id, HENRY)).toBeNull();
  });
});
