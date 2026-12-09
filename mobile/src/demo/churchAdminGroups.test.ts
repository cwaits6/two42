import { leaderCandidates, leadersOf } from "@/shared/groupLeaders";

import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const ADMIN = "admin@local.dev";
const MEMBER = "henry.mockingham@example.test";
const HENRY = "a0000000-0000-0000-0000-000000000111";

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
});
