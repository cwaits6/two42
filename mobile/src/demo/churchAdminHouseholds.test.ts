import type { HouseholdPayload } from "@/data/churchHouseholdsBackend";

import { createDemoBackend } from "./backend";
import { DEMO_NO_ACCOUNT_PERSON, DEMO_PENDING_PERSON } from "./churchAdmin";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const ADMIN = "admin@local.dev";
const MEMBER = "henry.mockingham@example.test";
const SAMPLETON = "f0000000-0000-0000-0000-000000000001";
const LILY = "d0000000-0000-0000-0000-000000000003";
const MOCKINGHAM = "f0000000-0000-0000-0000-000000000005";
const FAKEWORTH = "f0000000-0000-0000-0000-000000000002";
const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";
const MIA = "a0000000-0000-0000-0000-000000000105";
const AVA = "ava.sampleton@example.test";
const ZOE = "zoe.dummyfield@example.test";
// The profile the demo gives Silas Mockford when Group B's leader approves his request; he has no email.
const SILAS = "9b000000-0000-0000-0001-000000000003";

async function signIn(email: string) {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

const payload = (family_name: string): HouseholdPayload => ({
  family_name,
  address_line1: "1 Demo Road",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62701",
  phone_home: null,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
});

describe("demo church admin households", () => {
  it("lists every household with its members, for a church admin only", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const households = await backend.adminHouseholds(viewer);
    const sampleton = households.find((h) => h.id === SAMPLETON)!;
    expect(sampleton.members.length).toBeGreaterThan(0);
    expect(households.map((h) => h.family_name)).toEqual([...households.map((h) => h.family_name)].sort());
    const detail = await backend.adminHousehold(viewer, SAMPLETON);
    expect(detail?.people.map((p) => p.first_name)).toContain("Lily");

    const member = await signIn(MEMBER);
    expect(await member.backend.adminHouseholds(member.viewer)).toEqual([]);
    expect(await member.backend.adminHousehold(member.viewer, SAMPLETON)).toBeNull();
  });

  it("adds, saves and deletes a household, and the Members household choice follows", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const added = await backend.saveAdminHousehold(viewer, null, payload("Newcombe"));
    expect(added.ok).toBe(true);
    const id = added.ok ? added.id : "";
    expect((await backend.churchHouseholds(viewer)).map((h) => h.family_name)).toContain("Newcombe");
    expect(await backend.saveAdminHousehold(viewer, id, payload("Newcomb"))).toEqual({ ok: true, id });
    expect((await backend.adminHousehold(viewer, id))?.household.family_name).toBe("Newcomb");
    expect(await backend.deleteAdminHousehold(viewer, id)).toEqual({ ok: true });
    expect(await backend.adminHousehold(viewer, id)).toBeNull();
    expect(await backend.deleteAdminHousehold(viewer, id)).toEqual({ ok: false, message: "Couldn't delete the household. Try again." });
  });

  it("leaves a deleted household's members without one and deletes the people listed in it", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const before = (await backend.adminHousehold(viewer, SAMPLETON))!;
    expect(await backend.deleteAdminHousehold(viewer, SAMPLETON)).toEqual({ ok: true });
    for (const m of before.household.members) {
      expect((await backend.churchMember(viewer, m.id))?.profile.family_id).toBeNull();
    }
    expect(await backend.removeListedPerson({ id: LILY, first_name: "Lily" })).toEqual(
      expect.objectContaining({ ok: false, changed: true }),
    );
  });

  it("adds, edits and removes someone listed without an account", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const person = { first_name: "Ruth", last_name: "Sampleton", relationship: "child" as const, birth_month: 3, birth_day: 14, birth_year: null };
    expect(await backend.addListedPerson(SAMPLETON, person)).toEqual({ ok: true });
    const ruth = (await backend.adminHousehold(viewer, SAMPLETON))!.people.find((p) => p.first_name === "Ruth")!;
    expect(await backend.saveListedPerson(ruth.id, { ...person, relationship: "other" })).toEqual({ ok: true });
    expect((await backend.adminHousehold(viewer, SAMPLETON))!.people.find((p) => p.id === ruth.id)?.relationship).toBe("other");
    expect(await backend.addListedPerson(SAMPLETON, { ...person, first_name: " " })).toEqual({
      ok: false,
      message: "Enter a first name.",
      field: "first_name",
    });
    expect(await backend.removeListedPerson({ id: ruth.id, first_name: "Ruth" })).toEqual({ ok: true });
    expect((await backend.adminHousehold(viewer, SAMPLETON))!.people.some((p) => p.id === ruth.id)).toBe(false);
  });

  it("detaches an approved account the demo holds itself when its household is deleted", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect(await backend.setChurchRole(viewer, DEMO_PENDING_PERSON, "member")).toEqual({ ok: true });
    expect(await backend.addGroupLeader(viewer, DEMO_GROUPS[0].id, DEMO_PENDING_PERSON, false)).toEqual({ ok: true });
    const added = await backend.saveAdminHousehold(viewer, null, payload("Pendingly"));
    const id = added.ok ? added.id : "";
    expect(await backend.saveChurchMember(viewer, DEMO_PENDING_PERSON, { family_id: id })).toEqual({ ok: true });
    expect((await backend.adminHousehold(viewer, id))?.household.members.map((m) => m.id)).toEqual([DEMO_PENDING_PERSON]);
    expect(await backend.deleteAdminHousehold(viewer, id)).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, DEMO_PENDING_PERSON))?.profile.family_id).toBeNull();
    const review = await backend.memberDeletionReview(DEMO_PENDING_PERSON);
    expect(review.kind === "review" && [...review.copy.goes, ...review.copy.stays].some((s) => s.includes("Pendingly household"))).toBe(false);
    // A later Edit member change still wins.
    expect(await backend.saveChurchMember(viewer, DEMO_PENDING_PERSON, { family_id: SAMPLETON })).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, DEMO_PENDING_PERSON))?.profile.family_id).toBe(SAMPLETON);
  });

  it("reviews a deletion from the household's accounts as they are now", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect(await backend.saveChurchMember(viewer, HENRY, { family_id: null })).toEqual({ ok: true });
    const review = await backend.memberDeletionReview(CHLOE);
    expect(review.kind === "review" && review.copy.goes).toContain(
      "The Mockingham household, and the people listed in it: Jack Mockingham, Sophie Mockingham, Ben Mockingham",
    );
    expect(review.kind === "review" && review.copy.stays.some((s) => s.includes("Mockingham household"))).toBe(false);
    expect((await backend.adminHousehold(viewer, MOCKINGHAM))?.household.members.map((m) => m.id)).toEqual([CHLOE]);
  });

  it("deletes an account's household and its listed people with its last account", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const review = await backend.memberDeletionReview(MIA);
    expect(review.kind === "review" && review.copy.goes).toContain(
      "The Fakeworth household, and the people listed in it: Liam Fakeworth, Ella Fakeworth",
    );
    expect(await backend.deleteMember(MIA)).toEqual({ kind: "deleted", notice: null });
    expect(await backend.adminHousehold(viewer, FAKEWORTH)).toBeNull();
    expect((await backend.churchHouseholds(viewer)).some((h) => h.id === FAKEWORTH)).toBe(false);

    // A household another account is still in stays, with its listed people.
    expect(await backend.deleteMember(HENRY)).toEqual({ kind: "deleted", notice: null });
    const mockingham = await backend.adminHousehold(viewer, MOCKINGHAM);
    expect(mockingham?.household.members.map((m) => m.id)).toEqual([CHLOE]);
    expect(mockingham?.people.map((p) => p.first_name)).toEqual(["Jack", "Sophie", "Ben"]);
  });

  it("puts a member without an account in a household, which then outlives its last account", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect(await backend.saveChurchMember(viewer, DEMO_NO_ACCOUNT_PERSON, { family_id: FAKEWORTH, relationship: "parent" })).toEqual({ ok: true });
    expect((await backend.churchMember(viewer, DEMO_NO_ACCOUNT_PERSON))?.profile).toMatchObject({ family_id: FAKEWORTH, relationship: "parent" });
    expect(await backend.deleteMember(MIA)).toEqual({ kind: "deleted", notice: null });
    expect((await backend.adminHousehold(viewer, FAKEWORTH))?.household.members.map((m) => m.id)).toEqual([DEMO_NO_ACCOUNT_PERSON]);
  });

  it("keeps a tied member in their household's directory entry", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const same = { listingId: LILY, householdId: SAMPLETON, relationship: "child" as const };
    expect(await backend.saveChurchMember(viewer, DEMO_NO_ACCOUNT_PERSON, {}, same)).toEqual({ ok: true });
    const entry = (await backend.directory(viewer, [])).households.find((h) => h.id === SAMPLETON)!;
    expect(entry.members.map((m) => m.id)).toContain(DEMO_NO_ACCOUNT_PERSON);
    expect(entry.people.filter((p) => p.id === DEMO_NO_ACCOUNT_PERSON)).toHaveLength(1);
    expect(entry.people.some((p) => p.id === LILY)).toBe(false);
  });

  it("shows a member tied to a listing once, and deletes the listing with them", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    const lily = { first_name: "Lily", last_name: "Sampleton" };
    expect(await backend.saveChurchMember(viewer, DEMO_NO_ACCOUNT_PERSON, lily, { listingId: LILY, householdId: SAMPLETON, relationship: "child" })).toEqual({ ok: true });
    const detail = (await backend.adminHousehold(viewer, SAMPLETON))!;
    expect(detail.people.find((p) => p.id === LILY)).toMatchObject({ claimed_profile_id: DEMO_NO_ACCOUNT_PERSON, isMemberWithoutAccount: true });
    expect(await backend.saveChurchMember(viewer, DEMO_PENDING_PERSON, {}, { listingId: LILY, householdId: SAMPLETON, relationship: "child" })).toMatchObject({ ok: false });
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: AVA, password: SEED_PASSWORD });
    const ava = (await backend.viewer())!;
    const own = (await backend.ownProfile(ava))!;
    const shown = (await backend.ownHousehold(ava, own.profile))!.people.filter((p) => p.first_name === "Lily");
    expect(shown).toEqual([expect.objectContaining({ id: DEMO_NO_ACCOUNT_PERSON, noAccount: true, isMember: true, relationship: "child" })]);
    expect(await backend.setMemberRelationship(ava, DEMO_NO_ACCOUNT_PERSON, "sibling")).toEqual({ ok: true });
    expect((await backend.householdMemberProfile(ava, SAMPLETON, DEMO_NO_ACCOUNT_PERSON))?.relationship).toBe("sibling");
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    expect(await backend.deleteMember(DEMO_NO_ACCOUNT_PERSON)).toEqual({ kind: "deleted", notice: null });
    expect((await backend.adminHousehold(viewer, SAMPLETON))?.people.some((p) => p.id === LILY)).toBe(false);
  });

  it("opens the profile of an approved account the demo holds itself from its household", async () => {
    const { backend, viewer } = await signIn(ADMIN);
    expect(await backend.setChurchRole(viewer, DEMO_PENDING_PERSON, "member")).toEqual({ ok: true });
    expect(await backend.saveChurchMember(viewer, DEMO_PENDING_PERSON, { family_id: SAMPLETON })).toEqual({ ok: true });
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: AVA, password: SEED_PASSWORD });
    const ava = (await backend.viewer())!;
    const own = (await backend.ownProfile(ava))!;
    const household = (await backend.ownHousehold(ava, own.profile))!;
    expect(household.people.some((p) => p.id === DEMO_PENDING_PERSON && !p.noAccount)).toBe(true);
    expect((await backend.householdMemberProfile(ava, SAMPLETON, DEMO_PENDING_PERSON))?.id).toBe(DEMO_PENDING_PERSON);
    expect(await backend.householdMemberProfile(ava, FAKEWORTH, DEMO_PENDING_PERSON)).toBeNull();
    expect(await backend.householdMemberProfile(ava, SAMPLETON, MIA)).toBeNull();
  });

  it("keeps a household an approved account without an email is still in", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: ZOE, password: SEED_PASSWORD });
    const leader = (await backend.viewer())!;
    const silas = (await backend.joinRequests(leader, DEMO_GROUPS[1].id)).requests.find((r) => r.first_name === "Silas")!;
    expect(await backend.reviewJoinRequest(silas.id, true)).toEqual({ ok: true });
    await backend.auth.signOut();
    await backend.auth.signInWithPassword({ email: ADMIN, password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    expect(await backend.saveChurchMember(viewer, SILAS, { family_id: FAKEWORTH })).toEqual({ ok: true });
    expect(await backend.deleteMember(MIA)).toEqual({ kind: "deleted", notice: null });
    const fakeworth = await backend.adminHousehold(viewer, FAKEWORTH);
    expect(fakeworth?.household.members.map((m) => m.id)).toEqual([SILAS]);
    expect(fakeworth?.people.map((p) => p.first_name)).toEqual(["Liam", "Ella"]);
  });
});
