import type { Backend } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { upcomingServiceDates } from "@/shared/servingDates";

import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";
import { DEMO_SERVING_TEAM } from "./serving";
import { DEMO_SUPPER } from "./supperClub";

const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((g) => g.id);
const OPEN_GROUP = "c0000000-0000-0000-0000-00000000000d";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";
const POTLUCK = "e0000000-0000-0000-0000-000000000003";
const ZOE_REQUEST = "b1000000-0000-0000-0000-000000000001";
const HENRY_LESSON = "1e000000-0000-0000-0000-000000000007";
const COFFEE_FUND = "91000000-0000-0000-0000-000000000003";
const SCHOLARSHIP_FUND = "91000000-0000-0000-0000-000000000004";
const EMAIL = {
  admin: "admin@local.dev",
  henry: "henry.mockingham@example.test",
  chloe: "chloe.mockingham@example.test",
  zoe: "zoe.dummyfield@example.test",
};

const group = (groupId: string, isLeader = false): GroupMembership => ({ groupId, name: "", isLeader, permissions: [], color: "" });

async function as(backend: Backend, email: string): Promise<Viewer> {
  await backend.auth.signOut();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return (await backend.viewer())!;
}

/** Henry with something of every kind deletionCopy names: Group A, B and the open group, and Mockingham with Chloe. */
async function henryWithData() {
  const backend = createDemoBackend();
  const admin = await as(backend, EMAIL.admin);
  expect(
    await backend.saveAbout(admin, GROUP_A, { leaders: { added: [{ profile_id: HENRY, title: "Host", bio: "" }], edited: [], removed: [] } }),
  ).toEqual({ ok: true });

  const henry = await as(backend, EMAIL.henry);
  const potluck = (await backend.event(henry, GROUP_A, POTLUCK, null))!.event;
  expect(await backend.setReply(henry, potluck, "yes")).toEqual({ ok: true });

  expect(await backend.addPrayerRequest(GROUP_B, "Henry asks by name", false)).toEqual({ ok: true });
  expect(await backend.addPrayerRequest(GROUP_B, "Henry asks anonymously", true)).toEqual({ ok: true });
  const zoes = (await backend.prayerWall(henry, GROUP_B)).find((r) => r.id === ZOE_REQUEST)!;
  expect(await backend.setPraying(henry, zoes, true)).toEqual({ ok: true });
  await backend.addPrayerComment(GROUP_B, ZOE_REQUEST, { body: "Henry comments", only_asker: false, hide_name: false });
  await backend.addPrayerComment(GROUP_B, ZOE_REQUEST, { body: "Henry comments unnamed", only_asker: false, hide_name: true });

  expect(await backend.joinGroup(OPEN_GROUP)).toEqual({ ok: true, outcome: "joined" });
  expect((await backend.requestGroup(henry, { name: "Young adults", description: null })).ok).toBe(true);

  const team = (await backend.servingTeam(henry, group(GROUP_A), DEMO_SERVING_TEAM))!;
  const open = upcomingServiceDates(8, team.today).find((d) => !team.signups.some((s) => s.service_date === d))!;
  const booked = await backend.servingSignUp({ teamId: DEMO_SERVING_TEAM, attendeeIds: [HENRY], today: team.today, date: open, extraDates: [] });
  expect(booked.ok).toBe(true);

  expect(await backend.supperReply(henry, DEMO_SUPPER.nextSupper, HENRY, "going")).toEqual({ ok: true });
  expect(await backend.supperJoinWaitlist(henry, DEMO_SUPPER.rotationB, null)).toEqual({ ok: true });

  // Someone else's comment on Henry's request goes with the request.
  const zoe = await as(backend, EMAIL.zoe);
  const asked = (await backend.prayerWall(zoe, GROUP_B)).find((r) => r.body === "Henry asks by name")!;
  await backend.addPrayerComment(GROUP_B, asked.id, { body: "Zoe answers Henry", only_asker: false, hide_name: false });

  return { backend, open };
}

/** Everything Henry's account holds, read the way each screen reads it. */
async function reads(backend: Backend, open: string) {
  const zoe = await as(backend, EMAIL.zoe);
  const board = await backend.prayerBoard(zoe, GROUP_B);
  const zoeReq = board.requests.find((r) => r.id === ZOE_REQUEST)!;
  const coffee = (await backend.fundForm(zoe, GROUP_B, COFFEE_FUND)).fund!;
  const scholarship = (await backend.fundForm(zoe, GROUP_B, SCHOLARSHIP_FUND)).fund!;
  const lesson = (await backend.lessonForm(zoe, GROUP_B, HENRY_LESSON)).lesson;
  const groupB = (await backend.groupPermissions(zoe, GROUP_B)).map((p) => p.id);
  const rotationB = (await backend.supperClub(zoe, group(GROUP_B, true))).data!;

  const admin = await as(backend, EMAIL.admin);
  const event = (await backend.event(admin, GROUP_A, POTLUCK, null))!.replies;
  if (!event || event === "unavailable") throw new Error("no replies");
  const team = (await backend.servingTeam(admin, group(GROUP_A, true), DEMO_SERVING_TEAM))!;
  const roster = await backend.servingTeamRoster(admin, group(GROUP_A, true), DEMO_SERVING_TEAM);
  const teams = (await backend.groupRoster(admin, GROUP_A)).index.teamsByProfile;
  const about = (await backend.groupAbout(admin, GROUP_A)).leaders.map((l) => l.profile_id);
  const requests = (await backend.churchRequests(admin)).group!.map((r) => r.name);
  const openGroup = (await backend.people(admin, OPEN_GROUP)).map((p) => p.id);
  const mockingham = (await backend.adminHouseholds(admin)).find((h) => h.family_name === "Mockingham");

  const chloe = await as(backend, EMAIL.chloe);
  const rotationA = (await backend.supperClub(chloe, group(GROUP_A))).data!;

  return {
    goingNames: event.goingNames.map((p) => p.id),
    going: event.going,
    prayer: board.requests.map((r) => r.body),
    comments: Object.values(board.comments ?? {}).flat().map((c) => c.body),
    praying: zoeReq.praying_count,
    groupBMembers: groupB,
    openGroup,
    churchGroupRequests: requests,
    about,
    servingRoster: roster.members.map((m) => m.id),
    servingCandidates: roster.candidates.map((m) => m.id),
    servingTeams: teams.has(HENRY),
    servingDates: [...team.signups, ...team.past].map((s) => ({ date: s.service_date, by: s.created_by, who: s.attendees.map((a) => a.id) })),
    openDate: team.signups.find((s) => s.service_date === open),
    supperRepliesA: rotationA.replies.map((r) => r.profile_id),
    supperMembersA: rotationA.members.map((m) => m.profile_id),
    supperMembersB: rotationB.members.map((m) => m.profile_id),
    funds: [coffee, scholarship].map((f) => ({ steward: f.steward_id, review: f.needs_review })),
    lesson,
    mockingham,
  };
}

describe("deleting a demo account", () => {
  it("holds Henry's data before the delete", async () => {
    const { backend, open } = await henryWithData();
    const before = await reads(backend, open);
    expect(before.goingNames).toContain(HENRY);
    expect(before.prayer).toEqual(expect.arrayContaining(["Henry asks by name", "Henry asks anonymously"]));
    expect(before.comments).toEqual(expect.arrayContaining(["Henry comments", "Henry comments unnamed", "Zoe answers Henry"]));
    expect(before.praying).toBe(1);
    expect(before.groupBMembers).toContain(HENRY);
    expect(before.openGroup).toContain(HENRY);
    expect(before.churchGroupRequests).toEqual(["Young adults"]);
    expect(before.about).toContain(HENRY);
    expect(before.servingRoster).toContain(HENRY);
    expect(before.servingTeams).toBe(true);
    expect(before.openDate?.attendees.map((a) => a.id)).toEqual([HENRY]);
    expect(before.supperRepliesA).toContain(HENRY);
    expect(before.supperMembersA).toContain(HENRY);
    expect(before.supperMembersB).toContain(HENRY);
    expect(before.funds).toEqual([
      { steward: HENRY, review: false },
      { steward: HENRY, review: true },
    ]);
    expect(before.lesson?.created_by).toBe(HENRY);
  });

  it("names every fund Henry receives in both reviews", async () => {
    const { backend } = await henryWithData();
    const admin = await as(backend, EMAIL.admin);
    const review = await backend.memberDeletionReview(HENRY);
    if (review.kind !== "review") throw new Error(review.kind);
    expect(review.copy.stays).toContain(
      "2 funds they receive, and their payment methods, off Give until a leader chooses who receives them and confirms them",
    );
    expect(review.copy.stays).toContain("The Mockingham household, and everyone else's details in it");
    expect(admin.role).toBe("admin");

    await as(backend, EMAIL.henry);
    const own = await backend.deletionReview();
    if (own.kind !== "review") throw new Error(own.kind);
    expect(own.copy.stays).toContain(
      "The Class Coffee Fund fund in Group B, and its payment methods, off Give until a leader chooses who receives it and confirms it",
    );
  });

  async function expectGone(backend: Backend, open: string) {
    const after = await reads(backend, open);
    // RSVPs
    expect(after.goingNames).not.toContain(HENRY);
    expect(after.going).toBe(after.goingNames.length);
    // Prayer requests and comments, anonymous ones included, and the comments on his requests
    expect(after.prayer).not.toEqual(expect.arrayContaining(["Henry asks by name"]));
    expect(after.prayer).not.toEqual(expect.arrayContaining(["Henry asks anonymously"]));
    expect(after.comments).toEqual([]);
    expect(after.praying).toBe(0);
    // Group and team memberships, and what hangs off them
    expect(after.groupBMembers).not.toContain(HENRY);
    expect(after.openGroup).not.toContain(HENRY);
    expect(after.churchGroupRequests).toEqual([]);
    expect(after.about).not.toContain(HENRY);
    expect(after.servingRoster).not.toContain(HENRY);
    expect(after.servingCandidates).not.toContain(HENRY);
    expect(after.servingTeams).toBe(false);
    // Serving turns: his own goes; one shared with Chloe stays with her
    expect(after.openDate).toBeUndefined();
    expect(after.servingDates.some((s) => s.who.includes(HENRY) || s.by === HENRY)).toBe(false);
    expect(after.servingDates).toEqual(expect.arrayContaining([expect.objectContaining({ by: CHLOE, who: [CHLOE] })]));
    // Supper club: replies go; the sign-up shared with Chloe stays with her; his own goes
    expect(after.supperRepliesA).not.toContain(HENRY);
    expect(after.supperMembersA).not.toContain(HENRY);
    expect(after.supperMembersA).toContain(CHLOE);
    expect(after.supperMembersB).not.toContain(HENRY);
    // Funds stay, with nobody to receive them, off Give until a leader confirms them
    expect(after.funds).toEqual([
      { steward: null, review: true },
      { steward: null, review: true },
    ]);
    // Lessons stay, without the author
    expect(after.lesson).toMatchObject({ title: expect.any(String), created_by: null });
    // A shared household stays, with Chloe in it
    expect(after.mockingham).toBeDefined();
    // Sign-in
    await backend.auth.signOut();
    expect(await backend.auth.signInWithPassword({ email: EMAIL.henry, password: SEED_PASSWORD })).toMatchObject({
      error: { code: "invalid_credentials" },
    });
  }

  it("removes or keeps each kind of data as deletionCopy says when a church admin deletes him", async () => {
    const { backend, open } = await henryWithData();
    await as(backend, EMAIL.admin);
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    await expectGone(backend, open);
  });

  it("does the same when he deletes his own account", async () => {
    const { backend, open } = await henryWithData();
    await as(backend, EMAIL.henry);
    expect(await backend.deleteOwnAccount()).toEqual({ kind: "deleted", notice: null });
    await expectGone(backend, open);
  });

  it("refuses the church's only church admin", async () => {
    const backend = createDemoBackend();
    await as(backend, EMAIL.admin);
    expect(await backend.deleteOwnAccount()).toMatchObject({ kind: "failed" });
    expect(await backend.viewer()).toMatchObject({ role: "admin" });
  });
});
