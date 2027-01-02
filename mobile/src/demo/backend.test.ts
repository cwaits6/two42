import { Image } from "react-native";

import { buildGroupHome } from "@/screens/home/groupHome";
import { readFileSync } from "node:fs";

import { lessonPage, library, recording } from "@/screens/lessonLibrary";
import { replyKey } from "@/shared/replies";

import { createDemoBackend } from "./backend";
import { DEMO_HIDDEN_PERSON, DEMO_UNAVAILABLE_GRADE } from "./directoryExtras";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";
import { DEMO_SETUP_MEMBER } from "./setupMember";

describe("demo household phone owner", () => {
  it("names whose mobile is the household phone once a member picks it", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "ava.sampleton@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const { profile } = (await backend.ownProfile(viewer))!;
    const household = (await backend.ownHousehold(viewer, profile))!;
    expect(household.phoneOwner).toBeNull();

    await backend.saveHousehold(viewer, household.id, { phone_profile_id: viewer.userId });
    expect((await backend.ownHousehold(viewer, profile))!.phoneOwner).toEqual({ label: "Your mobile", phone_mobile: null });

    await backend.saveHousehold(viewer, household.id, { phone_profile_id: null });
    expect((await backend.ownHousehold(viewer, profile))!.phoneOwner).toBeNull();
  });

  it("carries the gender of a person who has a profile, and none for someone listed without an account", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "ava.sampleton@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const { profile } = (await backend.ownProfile(viewer))!;
    const { people } = (await backend.ownHousehold(viewer, profile))!;
    expect(people.find((p) => p.first_name === "Noah")!.gender).toBe("male");
    expect(people.filter((p) => p.noAccount && !p.isMember).length).toBeGreaterThan(0);
    expect(people.filter((p) => p.noAccount && !p.isMember).every((p) => p.gender === undefined)).toBe(true);
  });

  it("reads a spouse's saved mobile when theirs is the household phone", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "ava.sampleton@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const { profile } = (await backend.ownProfile(viewer))!;
    const household = (await backend.ownHousehold(viewer, profile))!;
    const spouse = household.people.find((p) => !p.noAccount)!;

    await backend.saveHouseholdMemberProfile(viewer, spouse.id, { phone_mobile: "555-0199" });
    await backend.saveHousehold(viewer, household.id, { phone_profile_id: spouse.id });
    expect((await backend.ownHousehold(viewer, profile))!.phoneOwner).toEqual({ label: "Noah’s mobile", phone_mobile: "555-0199" });
  });
});

describe("the demo directory's extras", () => {
  const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
const GROUP_B = "c0000000-0000-0000-0000-00000000000b";
  const HOUSEHOLD = "f0000000-0000-0000-0000-000000000005";

  async function signedIn(email = "henry.mockingham@example.test") {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  }

  it("gives a group teams and labels to filter by, and each person their gender and teams", async () => {
    const { backend, viewer } = await signedIn();
    const roster = await backend.groupRoster(viewer, GROUP_A);
    expect(roster.teams.map((team) => team.name)).toEqual(["Serving Team", "Hospitality"]);
    expect(roster.labels.map((label) => label.name)).toEqual(["Greeter", "New here"]);
    expect(roster.index.teamsByProfile.get(viewer.userId)?.size).toBe(2);

    const directory = await backend.directory(viewer, [GROUP_A]);
    const henry = directory.people.find((person) => person.id === viewer.userId)!;
    expect(henry.gender).toBe("male");
    expect(henry.groups.map((team) => team.name)).toEqual(["Serving Team", "Hospitality"]);
    expect(directory.viewerFamilyId).toBe(HOUSEHOLD);
  });

  it("shows a live anniversary the member can hide and show again", async () => {
    const { backend, viewer } = await signedIn();
    const state = async () => {
      const live = await backend.liveDirectory(viewer);
      return live.mode === "live" ? live.households[HOUSEHOLD]?.anniversary?.state : null;
    };
    expect(await state()).toBe("shown");
    await expect(backend.setLiveHidden("anniversary", true)).resolves.toEqual({ ok: true });
    expect(await state()).toBe("hidden");
    await backend.setLiveHidden("anniversary", false);
    expect(await state()).toBe("shown");
  });

  it("keeps a live anniversary the household cleared from coming back", async () => {
    const { backend, viewer } = await signedIn();
    await backend.saveHousehold(viewer, HOUSEHOLD, { anniversary_month: 5, anniversary_day: 2, anniversary_year: null });
    await backend.saveHousehold(viewer, HOUSEHOLD, { anniversary_month: null, anniversary_day: null, anniversary_year: null });
    const live = await backend.liveDirectory(viewer);
    expect(live.mode === "live" ? live.households[HOUSEHOLD]?.anniversary : null).toBeUndefined();
  });

  it("reads back a birth year saved on a household member's profile", async () => {
    const { backend, viewer } = await signedIn();
    const { profile } = (await backend.ownProfile(viewer))!;
    const other = (await backend.ownHousehold(viewer, profile))!.people.find((p) => !p.noAccount)!;
    await backend.saveHouseholdMemberProfile(viewer, other.id, { birth_year: 1988 });
    const reread = (await backend.ownHousehold(viewer, profile))!.people.find((p) => p.id === other.id)!;
    expect(reread.birth_year).toBe(1988);
  });

  it("owes the records notice until it is dismissed, and suggests a child until one is added", async () => {
    const { backend, viewer } = await signedIn();
    expect((await backend.ownProfileRecords(viewer)).noticeDue).toBe(true);
    await backend.dismissRecordsNotice(viewer);
    expect((await backend.ownProfileRecords(viewer)).noticeDue).toBe(false);

    const [child] = await backend.suggestedChildren(viewer, HOUSEHOLD);
    expect(child).toMatchObject({ first_name: "Emma", last_name: "Mockingham" });
    await expect(backend.addSuggestedChild(child)).resolves.toEqual({ ok: true });
    expect(await backend.suggestedChildren(viewer, HOUSEHOLD)).toEqual([]);
  });

  it("previews the member's own entry, and edits someone listed without an account", async () => {
    const { backend, viewer } = await signedIn();
    const entry = await backend.ownDirectoryEntry(viewer);
    expect(entry).toMatchObject({ unlisted: false, person: { id: viewer.userId }, household: { id: HOUSEHOLD } });

    const { profile } = (await backend.ownProfile(viewer))!;
    const household = (await backend.ownHousehold(viewer, profile))!;
    const ben = household.people.find((person) => person.first_name === "Ben")!;
    const stored = (await backend.householdPersonForEdit(viewer, HOUSEHOLD, ben.id))!;
    await expect(
      backend.saveHouseholdPerson(ben.id, {
        first_name: "Benjamin",
        last_name: stored.last_name,
        preferred_name: null,
        relationship: "child",
        birth_month: stored.birth_month,
        birth_day: stored.birth_day,
        birth_year: null,
        graduation_year: stored.graduation_year,
        is_class_member: stored.is_class_member,
      }),
    ).resolves.toEqual({ ok: true });
    expect((await backend.householdPersonForEdit(viewer, HOUSEHOLD, ben.id))!.first_name).toBe("Benjamin");
  });

  it("keeps a grade the church could not give unset through an edit that does not set one", async () => {
    const { backend, viewer } = await signedIn();
    const grade = async () =>
      (await backend.directory(viewer, [])).households
        .find((h) => h.id === HOUSEHOLD)!
        .family_members_list.find((child) => child.id === DEMO_UNAVAILABLE_GRADE)!.graduation_year;
    const stored = (await backend.householdPersonForEdit(viewer, HOUSEHOLD, DEMO_UNAVAILABLE_GRADE))!;
    expect(stored.graduation_year).toBeNull();
    const { id: _id, claimed_profile_id: _claimed, avatar_url: _photo, ...kept } = stored;
    const fields = { ...kept, relationship: "child" as const };

    await backend.saveHouseholdPerson(DEMO_UNAVAILABLE_GRADE, { ...fields, preferred_name: "Benny" });
    expect(await grade()).toBeNull();

    await backend.saveHouseholdPerson(DEMO_UNAVAILABLE_GRADE, { ...fields, graduation_year: 2036 });
    expect(await grade()).toBe(2036);
  });

  it("stops calling a birthday the church's once the member changes it", async () => {
    const { backend, viewer } = await signedIn();
    const birthday = async () => (await backend.ownProfileRecords(viewer)).values.birthday!;
    const church = (await birthday()).churchValue;
    expect((await birthday()).state).toBe("records");

    const changed = { birth_month: church.birth_month === 1 ? 2 : 1, birth_day: 1 };
    await backend.saveProfile(viewer, changed);
    expect(await birthday()).toEqual({ state: "changed", churchValue: church });

    await backend.saveProfile(viewer, { birth_month: null, birth_day: null });
    expect((await birthday()).state).toBe("cleared");
  });

  it("lists a hidden person by name and photo, only to the groups they are in", async () => {
    const { backend, viewer } = await signedIn();
    const row = (await backend.directory(viewer, [GROUP_A, GROUP_B])).people.find((p) => p.id === DEMO_HIDDEN_PERSON)!;
    expect(row).toMatchObject({ first_name: "Ruth", hidden: true, email: null, phone_mobile: null, family_id: null });
    expect(row.avatar_url).toBeTruthy();

    const ava = await signedIn("ava.sampleton@example.test");
    expect((await ava.backend.directory(ava.viewer, [GROUP_A])).people.some((p) => p.id === DEMO_HIDDEN_PERSON)).toBe(false);
  });

  it("keeps only the name and photo of a member who hid themselves, and no household", async () => {
    const { backend, viewer } = await signedIn();
    await backend.saveProfile(viewer, { is_unlisted: true });
    const directory = await backend.directory(viewer, [GROUP_A]);
    expect(directory.people.filter((person) => person.id === viewer.userId)).toEqual([
      expect.objectContaining({ hidden: true, email: null, phone_mobile: null, birth_month: null, family_id: null }),
    ]);
    expect(directory.households.flatMap((h) => h.members).some((member) => member.id === viewer.userId)).toBe(false);
    expect(directory.viewerFamilyId).toBe(HOUSEHOLD);
    expect(await backend.ownDirectoryEntry(viewer)).toEqual({ unlisted: true });
  });

  it("shows a household member's saved birthday and mobile phone in the household", async () => {
    const { backend, viewer } = await signedIn();
    const before = (await backend.directory(viewer, [])).households.find((h) => h.id === HOUSEHOLD)!;
    const other = before.members.find((member) => member.id !== viewer.userId)!;
    await backend.saveHouseholdMemberProfile(viewer, other.id, { phone_mobile: "555-0199", birth_month: 2, birth_day: 9 });
    const after = (await backend.directory(viewer, [])).households.find((h) => h.id === HOUSEHOLD)!;
    expect(after.members.find((member) => member.id === other.id)).toMatchObject({ phone_mobile: "555-0199", birth_month: 2, birth_day: 9 });
    expect(after.people.find((person) => person.id === other.id)).toMatchObject({ birth_month: 2, birth_day: 9 });
  });
});

describe("demo Home", () => {
  // The fixtures are dated relative to now, and the daylight-saving change can fall into Home's
  // seven-day windows; a fixed clock keeps the expected rows the same every day.
  beforeEach(() => jest.useFakeTimers({ now: new Date("2026-06-17T16:00:00Z"), advanceTimers: true }));
  afterEach(() => jest.useRealTimers());

  it("has something for every section of Group A's Home, and counts for the All groups cards", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const [groupA, groupB] = (await backend.memberships(viewer)).map((g) => g.groupId);
    const reads = await backend.groupHome(viewer, groupA);
    const home = buildGroupHome(reads, { groupId: groupA, userId: viewer.userId, timeZone: viewer.timeZone, now: new Date() });

    expect(home.startingNow).toMatchObject({ title: "Midweek Check-in", recordings: { app: `/g/${groupA}/lessons` } });
    expect(home.notices.map((n) => n.kind).sort()).toEqual(["cancelled", "moved", "skipped"]);
    expect(home.notices.find((n) => n.kind === "moved")?.detail).toBe("It's in Fellowship Hall, not The Sampleton home.");
    expect(home.weekRows?.some((row) => row.reply)).toBe(true);
    expect(home.weekRows?.filter((row) => row.serving).map((row) => row.title)).toEqual(["Weekly Group Meeting"]);
    expect(home.celebrations?.map((row) => [row.title, row.names])).toEqual([
      ["Birthday this week", "Ava Sampleton"],
      ["Anniversary this week", "Grace & Owen Testwell"],
    ]);
    expect(home.newTiles?.map((tile) => tile.kind)).toEqual(["joined", "prayer", "lesson"]);
    expect(home.prayer?.body).toMatch(/^Grateful/);
    expect(home.prayerFailed).toBe(false);

    // The leader's simulator flow opens on Group B and scrolls to this row.
    const other = buildGroupHome(await backend.groupHome(viewer, groupB), {
      groupId: groupB,
      userId: viewer.userId,
      timeZone: viewer.timeZone,
      now: new Date(),
    });
    expect(other.celebrations?.[0]).toMatchObject({ title: "Birthday this week", names: "Caleb Dummyfield" });
    expect(other.weekRows?.filter((row) => row.serving).map((row) => row.title)).toEqual(["Sunday Class"]);

    expect(await backend.announcementCounts(viewer, [groupA, groupB])).toEqual({ [groupA]: 1, [groupB]: 1 });
    expect(await backend.discoveryOn(viewer)).toBe(true);
  });

  it.each([
    ["the church admin in Group A", "admin@local.dev"],
    ["the leader in Group B", "zoe.dummyfield@example.test"],
  ])("opens a real lesson from Home for %s, with more in its series", async (_who, email) => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = (await backend.memberships(viewer)).find((g) => g.isLeader)!;
    const [shown] = (await backend.groupHome(viewer, group.groupId)).lessons!;
    const read = (await backend.lesson(viewer, group.groupId, shown.id))!;
    expect(read.lesson.title).toBe(shown.title);
    expect(read.inSeries.length).toBeGreaterThan(1);
  });

  it("shows only this week's own birthday and anniversary, whichever seeded dates are near", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "admin@local.dev", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const groupA = DEMO_GROUPS[0].id;
    for (let week = 0; week < 53; week++) {
      jest.setSystemTime(new Date(Date.UTC(2026, 0, 1 + week * 7, 17)));
      const reads = await backend.groupHome(viewer, groupA);
      const home = buildGroupHome(reads, { groupId: groupA, userId: viewer.userId, timeZone: viewer.timeZone, now: new Date() });
      expect(home.celebrations?.map((row) => row.names)).toEqual(["Ava Sampleton", "Grace & Owen Testwell"]);
    }
  });

  it.each([
    ["in June", "2026-06-17T16:00:00Z"],
    ["in the week of the church admin's seeded birthday", "2026-12-29T16:00:00Z"],
  ])("starts a group added in the app %s with an empty Home its leader can add to", async (_when, now) => {
    jest.setSystemTime(new Date(now));
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "admin@local.dev", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const added = await backend.addGroup(viewer, { name: "Sample group", description: null }, null);
    if (!added.ok) throw new Error("not added");
    expect(added.viewerIsLeader).toBe(true);
    const home = async () =>
      buildGroupHome(await backend.groupHome(viewer, added.groupId), { groupId: added.groupId, userId: viewer.userId, timeZone: viewer.timeZone, now: new Date() });
    expect((await home()).nothingAtAll).toBe(true);
    await backend.addAnnouncement(viewer, added.groupId, { title: "Snack list", content: "", is_published: true, published_at: new Date().toISOString() });
    expect((await home()).newTiles).toEqual([expect.objectContaining({ kind: "announcement", title: "Snack list" })]);
  });

  it("keeps a reply made on Home for the event's page", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const [groupA] = (await backend.memberships(viewer)).map((g) => g.groupId);
    const rows = () =>
      backend
        .groupHome(viewer, groupA)
        .then((reads) => buildGroupHome(reads, { groupId: groupA, userId: viewer.userId, timeZone: viewer.timeZone, now: new Date() }).weekRows ?? []);
    const asked = (await rows()).find((row) => row.reply)!.reply!;
    await backend.setReply(viewer, asked.event, "yes");
    expect((await rows()).find((row) => row.reply)?.reply?.status).toBe("yes");
    expect((await backend.event(viewer, groupA, asked.event.id, asked.event.start_time))?.replies).toMatchObject({ mine: "yes" });
    const other = { ...viewer, userId: "someone-else" };
    expect((await backend.event(other, groupA, asked.event.id, asked.event.start_time))?.replies).toMatchObject({ mine: null });
    expect((await backend.groupHome(other, groupA)).rsvps).toEqual([]);
  });
});

describe("demo first-time setup", () => {
  const signIn = async (email: string) => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };
  const profileOf = (familyId: string) => ({
    first_name: "Riley",
    last_name: "Sampleton",
    preferred_name: null,
    birth_month: 3,
    birth_day: 14,
    birth_year: null,
    phone_mobile: null,
    phone_home: null,
    phone_work: null,
    hide_email: false,
    gender: null,
    family_id: familyId,
    occupation: "Teacher",
    employer: null,
  });

  it("has one member with setup still to do, and every seeded member past it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    expect(viewer.setupCompleted).toBe(false);
    expect(viewer.role).toBe("member");
    const own = (await backend.ownProfile(viewer))!;
    expect(own.profile.family_id).toBeNull();
    expect(own.email).toBe(DEMO_SETUP_MEMBER.email);
    expect((await backend.auth.getUser()).data.user?.email).toBe(DEMO_SETUP_MEMBER.email);
    expect(await backend.ownHousehold(viewer, own.profile)).toBeNull();
    expect((await signIn("henry.mockingham@example.test")).viewer.setupCompleted).toBe(true);
  });

  it("finds the household under the member's last name and finishes setup in it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    const search = await backend.findHouseholds(DEMO_SETUP_MEMBER.last_name);
    if (!search.ok) throw new Error("search failed");
    expect(search.matches).toEqual([
      {
        id: "f0000000-0000-0000-0000-000000000001",
        family_name: "Sampleton",
        members: [
          { name: "Ava Sampleton", relationship: "primary" },
          { name: "Noah Sampleton", relationship: "spouse" },
        ],
      },
    ]);
    await expect(backend.joinMayBeStored(viewer, search.matches[0].id)).resolves.toBe(false);
    const finished = await backend.finishSetup(viewer, {
      profile: profileOf(search.matches[0].id),
      removesBirthday: false,
      anniversary: null,
      people: [],
    });
    expect(finished).toEqual({ ok: true, birthdayKept: false });
    await expect(backend.joinMayBeStored(viewer, search.matches[0].id)).resolves.toBe(true);
    const after = (await backend.viewer())!;
    expect(after.setupCompleted).toBe(true);
    const own = (await backend.ownProfile(after))!;
    expect(own.profile).toMatchObject({ family_id: search.matches[0].id, birth_month: 3, occupation: "Teacher" });
    expect((await backend.ownHousehold(after, own.profile))?.family_name).toBe("Sampleton");
    expect((await backend.memberships(after)).map((group) => group.name)).toEqual(["Group A"]);
  });

  it("adds each listed person once when setup is saved twice with the same list", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    const householdId = "f0000000-0000-0000-0000-000000000001";
    const listed = (key: string, first_name: string) => ({
      key,
      first_name,
      last_name: null,
      birth_month: null,
      birth_day: null,
      birth_year: null,
      relationship: "child" as const,
    });
    const save = {
      profile: profileOf(householdId),
      removesBirthday: false,
      anniversary: null,
      people: [listed("k1", "Mia"), listed("k2", "Leo")],
    };
    await backend.finishSetup(viewer, save);
    await backend.finishSetup(viewer, { ...save, people: [...save.people, listed("k3", "Zoe")] });
    const after = (await backend.viewer())!;
    const own = (await backend.ownProfile(after))!;
    const names = (await backend.ownHousehold(after, own.profile))!.people.map((person) => person.first_name);
    expect(names.filter((name) => name !== null && ["Mia", "Leo", "Zoe"].includes(name)).sort()).toEqual(["Leo", "Mia", "Zoe"]);
  });

  it("shows the anniversary setup stored on the household", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    const householdId = "f0000000-0000-0000-0000-000000000001";
    await backend.finishSetup(viewer, {
      profile: profileOf(householdId),
      removesBirthday: false,
      anniversary: { anniversary_month: 6, anniversary_day: 14, anniversary_year: null },
      people: [],
    });
    const after = (await backend.viewer())!;
    const directory = await backend.directory(after, [DEMO_SETUP_MEMBER.groups[0].id]);
    expect(directory.households.find((h) => h.id === householdId)).toMatchObject({
      anniversary_month: 6,
      anniversary_day: 14,
      anniversary_year: null,
    });
  });

  it("finds nothing under a last name no household has, and adds a household with the member in it", async () => {
    const { backend, viewer } = await signIn(DEMO_SETUP_MEMBER.email);
    expect(await backend.findHouseholds("Nobody")).toEqual({ ok: true, matches: [] });
    const added = await backend.addOwnHousehold("Nobody Family");
    if (!added.ok) throw new Error("add failed");
    const own = (await backend.ownProfile(viewer))!;
    expect(own.profile.family_id).toBe(added.id);
    expect(await backend.ownHousehold(viewer, own.profile)).toMatchObject({ family_name: "Nobody Family", people: [] });
    // Not finished until Finish setup: leaving here comes back to setup.
    expect((await backend.viewer())!.setupCompleted).toBe(false);
  });

  it("holds the account the setup flow signs in with", () => {
    const read = (name: string) => readFileSync(new URL(`../../.maestro/${name}`, `file://${__filename}`), "utf8");
    const email = read("setup.yaml").match(/^\s*EMAIL: (\S+)$/m)?.[1];
    // The flow types the password in parts: its first character, then the rest.
    const password = [...read("sign-in.yaml").matchAll(/inputText: "([^"]*)"/g)].map((m) => m[1]).join("");
    expect(email).toBe(DEMO_SETUP_MEMBER.email);
    expect(password).toBe(SEED_PASSWORD);
  });
});

describe("demo calendar", () => {
  const signIn = async (email: string) => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };
  const POTLUCK = "e0000000-0000-0000-0000-000000000003";
  const PICNIC = "e0000000-0000-0000-0000-00000000000a";

  it("has a member of two groups with events in both, for the calendar for all groups", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const groups = await backend.memberships(viewer);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    for (const group of groups.slice(0, 2)) {
      expect((await backend.upcomingEvents(viewer, group.groupId)).length).toBeGreaterThan(0);
    }
  });

  it("names who is going and who answered Maybe, matching its counts and never the member", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const detail = (await backend.event(viewer, group.groupId, POTLUCK, null))!;
    if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
    expect(detail.replies.goingNames).toHaveLength(detail.replies.going);
    expect(detail.replies.maybeNames).toHaveLength(detail.replies.maybe);
    expect(detail.replies.maybe).toBe(2);
    const named = [...detail.replies.goingNames, ...(detail.replies.maybeNames ?? [])];
    expect(new Set(named.map((p) => p.id)).size).toBe(named.length);
    expect(named.map((p) => p.id)).not.toContain(viewer.userId);
  });

  it("opens a date saved on its own at its new time, with the answer given before it moved", async () => {
    const { backend, viewer } = await signIn("zoe.dummyfield@example.test");
    const group = (await backend.memberships(viewer)).find((g) => g.isLeader)!;
    const date = (await backend.upcomingEvents(viewer, group.groupId)).filter((e) => e.title === "Sunday Class")[1];
    const MEETING = date.id;
    await backend.setReply(viewer, date, "maybe");
    const [start, end] = [24, 25].map((hours) => new Date(Date.parse(date.start_time) + hours * 60 * 60 * 1000).toISOString());
    const day = replyKey(date, viewer.timeZone).date;
    // The second save changes the date's row, and leaves what it doesn't name.
    expect(await backend.saveEventDate(viewer, MEETING, day, { start_time: start, end_time: end })).toEqual({ ok: true });
    expect(await backend.saveEventDate(viewer, MEETING, day, { location: "Library" })).toEqual({ ok: true });
    expect((await backend.upcomingEvents(viewer, group.groupId)).filter((e) => e.series_id === MEETING)).toHaveLength(1);

    const detail = await backend.event(viewer, group.groupId, MEETING, date.start_time);
    expect(detail).toMatchObject({ event: { start_time: start, end_time: end, series_id: MEETING }, replies: { mine: "maybe" } });
  });

  it("gives a reply from the List back on the event's page and in the member's replies, and clears it", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const [first] = (await backend.upcomingEvents(viewer, group.groupId)).filter((e) => e.title === "Weekly Group Meeting");
    expect(await backend.ownReplies(viewer)).toEqual([]);

    await backend.setReply(viewer, first, "maybe");
    const detail = (await backend.event(viewer, group.groupId, first.id, first.start_time))!;
    expect(detail.replies).toMatchObject({ mine: "maybe" });
    const rows = await backend.ownReplies(viewer);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event_id: first.series_id ?? first.id, user_id: viewer.userId, status: "maybe" });
    expect(rows[0].occurrence_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await backend.setReply(viewer, first, null);
    expect(await backend.ownReplies(viewer)).toEqual([]);
  });

  it("keeps one member's reply out of the next member's on the same phone", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const [first] = (await backend.upcomingEvents(viewer, group.groupId)).filter((e) => e.title === "Weekly Group Meeting");
    await backend.setReply(viewer, first, "yes");

    await backend.auth.signInWithPassword({ email: "chloe.mockingham@example.test", password: SEED_PASSWORD });
    const next = (await backend.viewer())!;
    expect(next.userId).not.toBe(viewer.userId);
    expect(await backend.ownReplies(next)).toEqual([]);
    expect((await backend.event(next, group.groupId, first.id, first.start_time))!.replies).toMatchObject({ mine: null });
    expect(await backend.ownReplies(viewer)).toHaveLength(1);
  });

  it("answers for the household, keeping the counts, names and held answers in step", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const read = async () => {
      const detail = (await backend.event(viewer, group.groupId, POTLUCK, null))!;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { event: detail.event, replies: detail.replies };
    };
    const before = await read();
    const held = (replies: typeof before.replies) => replies.household.map((p) => [p.first_name, p.status]);
    expect(held(before.replies)).toEqual(expect.arrayContaining([["Henry", null], ["Chloe", null]]));
    expect(before.replies.household).toHaveLength(2);
    const ids = before.replies.household.map((p) => p.id);

    expect(await backend.setHouseholdReply(viewer, before.event, ids, "yes")).toEqual({ ok: true });
    const both = (await read()).replies;
    expect(both.going).toBe(before.replies.going + 2);
    expect(both.goingNames.map((p) => p.first_name)).toContain("Chloe");
    expect(both.household.every((p) => p.status === "yes")).toBe(true);

    await backend.setHouseholdReply(viewer, before.event, ids.filter((id) => id !== viewer.userId), "no");
    const split = (await read()).replies;
    expect(split).toMatchObject({ going: before.replies.going + 1, mine: "yes" });
    expect(held(split)).toEqual(expect.arrayContaining([["Henry", "yes"], ["Chloe", "no"]]));

    await backend.setHouseholdReply(viewer, before.event, ids, null);
    expect((await read()).replies).toEqual(before.replies);
  });

  it("keeps the names from a member once the event does, and gives its host every answer and the hidden person apart", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const read = async (as: typeof viewer) => {
      const { event, replies } = (await backend.event(as, group.groupId, POTLUCK, null))!;
      if (!replies || replies === "unavailable") throw new Error("no replies");
      return { event, replies };
    };
    const { event, replies: before } = await read(viewer);
    await backend.setHouseholdReply(viewer, event, before.household.map((p) => p.id), "yes");
    await backend.saveProfile(viewer, { is_unlisted: true });
    await backend.saveEvent(viewer, group.groupId, POTLUCK, { show_attendee_list: false });
    expect((await read(viewer)).replies).toMatchObject({ going: before.going + 2, maybe: before.maybe, goingNames: [], maybeNames: [], host: null });

    await backend.auth.signInWithPassword({ email: "admin@local.dev", password: SEED_PASSWORD });
    const { replies: hosted } = await read((await backend.viewer())!);
    expect(hosted.namesHidden).toBe(false);
    expect(hosted.goingNames).toHaveLength(hosted.going);
    expect(hosted.goingNames.find((p) => p.first_name === "Henry")).toMatchObject({ family_id: null });
    expect(hosted.goingNames.find((p) => p.first_name === "Chloe")!.family_id).toBeTruthy();
    expect(hosted.host!.noReplyNames).toHaveLength(hosted.host!.noReply);
    expect(hosted.host!.noReply).toBeGreaterThan(0);
  });

  it("counts others and childcare for the household once, shows a member only their own, and clears them with the last Going", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [, group] = await backend.memberships(viewer);
    const read = async (as = viewer) => {
      const detail = (await backend.event(as, group.groupId, PICNIC, null))!;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { event: detail.event, counts: detail.replies.headCounts!, ids: detail.replies.household.map((p) => p.id) };
    };
    const { event, counts: before, ids } = await read();
    const spouse = ids.filter((id) => id !== viewer.userId);
    expect(before.totals).toMatchObject({ others: 3, childcare_kids: null });
    expect(before.sets).toEqual([]);
    expect(await backend.setHouseholdReply(viewer, event, ids, "yes", { others_adults: 4, others_kids: 0, childcare_kids: 0 })).toEqual({
      ok: false,
      message: "You can bring up to 3 others.",
    });

    const mine = { others_adults: 1, others_kids: 1, childcare_kids: 1 };
    expect(await backend.setHouseholdReply(viewer, event, ids, "yes", mine)).toEqual({ ok: true });
    const both = (await read()).counts;
    expect(both.totals).toEqual({ adults: before.totals!.adults + 3, kids: before.totals!.kids + 1, others: 5, childcare_kids: null });
    expect(both.sets).toEqual([]);
    expect(both.own).toMatchObject(mine);

    await backend.setHouseholdReply(viewer, event, spouse, "no");
    expect((await read()).counts.own).toMatchObject(mine);
    await backend.setReply(viewer, event, null);
    expect((await read()).counts).toEqual(before);
  });

  it("clears a household's counts when its last Going account is deleted", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const read = async () => {
      const as = (await backend.viewer())!;
      const [, group] = await backend.memberships(as);
      const detail = (await backend.event(as, group.groupId, PICNIC, null))!;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { as, event: detail.event, household: detail.replies.household, counts: detail.replies.headCounts! };
    };
    const { event, household } = await read();
    const spouse = household.find((p) => p.id !== viewer.userId && p.relationship !== "child")!;
    await backend.setHouseholdReply(viewer, event, [viewer.userId], "yes", { others_adults: 1, others_kids: 1, childcare_kids: 1 });
    expect(await backend.deleteOwnAccount()).toMatchObject({ kind: "deleted" });
    await backend.auth.signInWithPassword({ email: "chloe.mockingham@example.test", password: SEED_PASSWORD });
    const after = await read();
    expect(after.as.userId).toBe(spouse.id);
    await backend.setReply(after.as, after.event, "yes");
    expect((await read()).counts.own).toEqual({ others_adults: 0, others_kids: 0, childcare_kids: 0 });
  });

  it("shows a co-host every household's counts and the childcare number on that event only", async () => {
    const { backend, viewer: leader } = await signIn("zoe.dummyfield@example.test");
    const asHenry = async () => {
      await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
      const henry = (await backend.viewer())!;
      const [, group] = await backend.memberships(henry);
      const detail = (await backend.event(henry, group.groupId, PICNIC, null))!;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { henry, groupId: group.groupId, counts: detail.replies.headCounts! };
    };
    const { henry, groupId, counts: before } = await asHenry();
    expect([before.sets.length, before.totals!.childcare_kids]).toEqual([0, null]);
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    expect(await backend.addCoHost(leader, groupId, PICNIC, henry.userId)).toEqual({ ok: true });
    const { counts: after } = await asHenry();
    expect([after.sets.length, after.totals!.childcare_kids]).toEqual([1, 1]);
    expect((await backend.eventAccess(henry, groupId, POTLUCK)).canEdit).toBe(false);
  });

  describe("the dinner, which asks a required question and about food needs", () => {
    const DINNER = "e0000000-0000-0000-0000-00000000000b";
    async function dinner(email: string) {
      const { backend, viewer } = await signIn(email);
      const groupId = "c0000000-0000-0000-0000-00000000000b";
      const read = async () => {
        const detail = (await backend.event(viewer, groupId, DINNER, null))!;
        if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
        return { event: detail.event, replies: detail.replies, details: detail.replies.details! };
      };
      const first = await read();
      const spouse = first.replies.household.map((p) => p.id!).find((id) => id !== viewer.userId)!;
      return { backend, viewer, groupId, read, spouse, first, meal: first.details.asks.questions[0] };
    }
    const none = { others_adults: 0, others_kids: 0, childcare_kids: 0 };
    const people = (ids: string[], choice: { question_id: string; choice_id: string | null }, food_needs = "") =>
      ids.map((profile_id) => ({ profile_id, food_needs, choices: [choice] }));

    it("saves nothing until everyone named has a meal, their others included", async () => {
      const { backend, viewer, first, meal, spouse, read } = await dinner("zoe.dummyfield@example.test");
      const chicken = { question_id: meal.id, choice_id: meal.choices[0].id };
      const save = (counts: typeof none, _people: ReturnType<typeof people>, chosen: number) =>
        backend.saveAnswer(viewer, first.event, [viewer.userId, spouse], "yes", {
          counts,
          details: { _note: "Late.", _short_answers: [], _people, _others_choices: chosen ? [{ choice_id: chicken.choice_id, people: chosen }] : [] },
        });
      const [mine] = people([viewer.userId], chicken);
      const [theirs] = people([spouse], { question_id: meal.id, choice_id: null });
      expect(await save(none, [mine, theirs], 0)).toEqual({ ok: false, message: "Answer every required question." });
      const both = people([viewer.userId, spouse], chicken);
      const one = { ...none, others_adults: 1 };
      expect(await save(one, both, 0)).toEqual({ ok: false, message: "Choose for each of your others coming." });
      expect(await save(one, both, 2)).toEqual({ ok: false, message: "Choose for no more people than are coming." });
      expect((await read()).replies.mine).toBeNull();
      expect(await save(one, both, 1)).toEqual({ ok: true });
      const { details, replies } = await read();
      expect(replies.mine).toBe("yes");
      expect(details.own).toMatchObject({ note: "Late.", choices: { [meal.id]: chicken.choice_id }, others: { [chicken.choice_id]: 1 } });
    });

    it("gives a host the notes, meals and food needs, and a member only their own", async () => {
      const host = await dinner("zoe.dummyfield@example.test");
      expect(host.first.details.host!.notes.length).toBeGreaterThan(0);
      expect(host.first.details.host!.foodNeeds).toHaveLength(1);
      expect(host.first.details.own.note).toBe("");
      expect((await dinner("henry.mockingham@example.test")).first.details.host).toBeNull();
    });

    it("keeps nothing of an answer once it is cleared", async () => {
      const { backend, viewer, first, meal, read } = await dinner("henry.mockingham@example.test");
      const [mine] = people([viewer.userId], { question_id: meal.id, choice_id: meal.choices[1].id }, "No nuts");
      await backend.saveAnswer(viewer, first.event, [viewer.userId], "yes", {
        counts: none,
        details: { _note: "Late.", _short_answers: [], _people: [mine], _others_choices: [] },
      });
      expect((await read()).details.own).toMatchObject({ note: "Late.", foodNeeds: "No nuts" });
      await backend.setReply(viewer, first.event, null);
      expect((await read()).details.own).toMatchObject({ note: "", foodNeeds: null, choices: {} });
    });

    it("opens the form from a quick Going, and keeps an answered question's choices", async () => {
      const { backend, viewer, groupId, meal } = await dinner("zoe.dummyfield@example.test");
      expect(await backend.formEventIds(viewer, [groupId])).toContain(DINNER);
      const { asked, answeredIds } = await backend.eventQuestions(viewer, DINNER);
      expect(answeredIds).toEqual([meal.id]);
      expect(await backend.saveEventQuestions(viewer, DINNER, [{ ...meal, choices: meal.choices.slice(0, 1) }], asked)).toMatchObject({ ok: false, stale: true });
      expect(await backend.saveEventQuestions(viewer, DINNER, [{ ...meal, prompt: "Your meal" }], asked)).toEqual({ ok: true });
      expect(await backend.deleteEventQuestion(viewer, DINNER, meal.id)).toEqual({ ok: true });
      expect((await backend.eventQuestions(viewer, DINNER)).asked).toEqual([]);
    });
  });

  it("gives a host a hidden person's counts under that person alone, and under the household while someone listed is going", async () => {
    const { backend, viewer: henry } = await signIn("henry.mockingham@example.test");
    const [, group] = await backend.memberships(henry);
    const read = async () => {
      const detail = (await backend.event((await backend.viewer())!, group.groupId, PICNIC, null))!;
      if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
      return { event: detail.event, replies: detail.replies };
    };
    const { event, replies: before } = await read();
    const spouse = before.household.find((p) => p.id !== henry.userId && p.relationship !== "child")!;
    const mine = { others_adults: 1, others_kids: 0, childcare_kids: 0 };
    await backend.setHouseholdReply(henry, event, [henry.userId], "yes", mine);
    await backend.saveProfile(henry, { is_unlisted: true });

    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    const alone = (await read()).replies;
    expect(alone.goingNames.find((p) => p.id === henry.userId)!.family_id).toBeNull();
    expect(alone.headCounts!.sets).toContainEqual({ ...mine, family_id: null, profile_id: henry.userId, waiting_order: null });

    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    await backend.setHouseholdReply(henry, event, [spouse.id], "yes");
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    const both = (await read()).replies;
    const family_id = both.goingNames.find((p) => p.id === spouse.id)!.family_id;
    expect(both.headCounts!.sets).toContainEqual({ ...mine, family_id, profile_id: null, waiting_order: null });
    expect(both.headCounts!.sets.some((set) => set.profile_id === henry.userId)).toBe(false);
  });

  it("refuses an answer for someone outside the household, or for nobody, and saves none of it", async () => {
    const { backend, viewer } = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const detail = (await backend.event(viewer, group.groupId, POTLUCK, null))!;
    if (!detail.replies || detail.replies === "unavailable") throw new Error("no replies");
    const stranger = detail.replies.goingNames[0].id!;
    expect(await backend.setHouseholdReply(viewer, detail.event, [viewer.userId, stranger], "no")).toMatchObject({ ok: false });
    expect(await backend.setHouseholdReply(viewer, detail.event, [], "no")).toMatchObject({ ok: false });
    expect((await backend.event(viewer, group.groupId, POTLUCK, null))!.replies).toEqual(detail.replies);
  });

  it("gives the church admin, who has no household, only themselves", async () => {
    const { backend, viewer } = await signIn("admin@local.dev");
    const [group] = await backend.memberships(viewer);
    const detail = (await backend.event(viewer, group.groupId, POTLUCK, null))!;
    expect(detail.replies).toMatchObject({ household: [{ id: viewer.userId }] });
  });

  it("makes a calendar link token without a server", async () => {
    const { backend } = await signIn("henry.mockingham@example.test");
    expect(await backend.calendarLinkToken()).toEqual({ ok: true, token: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });
});

describe("demo giving", () => {
  it("lists a group's sample funds with every kind of method across them", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const [groupA, groupB] = await backend.memberships(viewer);
    const read = await backend.give(viewer, groupA);
    expect(read.funds.map((fund) => fund.name)).toEqual(["Benevolence Fund", "Summer Mission Trip"]);
    expect(read.funds[0].stewardNames).toBe("Ava & Noah Sampleton");
    expect(read.funds[1].tag).toMatch(/^Through /);
    expect(read.funds.flatMap((fund) => fund.methods.map((m) => m.method))).toEqual([
      "venmo",
      "paypal",
      "zelle",
      "cashapp",
      "wallet",
    ]);
    expect((await backend.give(viewer, groupB)).funds.map((fund) => fund.name)).toEqual(["Class Coffee Fund"]);
  });

  it("names a recipient as their profile stands after they edit it", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const groupB = (await backend.memberships(viewer))[1];
    const before = (await backend.give(viewer, groupB)).funds[0].stewardNames;
    await backend.saveProfile(viewer, { ...(await backend.ownProfile(viewer))!.profile, preferred_name: "Hank" });
    const after = (await backend.give(viewer, groupB)).funds[0].stewardNames;
    expect(before).not.toContain("Hank");
    expect(after).toContain("Hank");
  });
});

describe("demo lessons", () => {
  const [groupA, groupB, groupC] = DEMO_GROUPS.map((group) => group.id);
  const signedIn = async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };

  it("gives the first group a current series, a lesson outside one and a past series, newest first", async () => {
    const { backend, viewer } = await signedIn();
    const { lessons, series } = await backend.lessons(viewer, groupA);
    const dates = lessons.map((lesson) => lesson.lecture_date!);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(series.map((s) => s.is_archived)).toEqual([false, true]);
    expect(lessons.some((lesson) => lesson.series_id === null)).toBe(true);
    expect(lessons.some((lesson) => lesson.summary === null)).toBe(true);
    expect(lessons.map((lesson) => recording(lesson).kind)).toContain("link");
  });

  it("reads a lesson with its series and the series with its lessons, in their own group only", async () => {
    const { backend, viewer } = await signedIn();
    const { lessons, series } = await backend.lessons(viewer, groupA);
    const inSeries = lessons.find((lesson) => lesson.series_id === series[0].id)!;
    const read = (await backend.lesson(viewer, groupA, inSeries.id))!;
    expect(read.series?.name).toBe(series[0].name);
    expect(read.inSeries.length).toBeGreaterThan(1);
    expect((await backend.lessonSeries(viewer, groupA, series[0].id))!.lessons).toHaveLength(read.inSeries.length);

    expect(await backend.lesson(viewer, groupB, inSeries.id)).toBeNull();
    expect(await backend.lessonSeries(viewer, groupB, series[0].id)).toBeNull();
    expect(await backend.lessons(viewer, groupC)).toEqual({ lessons: [], series: [] });
  });

  // The simulator flow runs as a member and the church admin in the first group and as a leader in
  // the second: it opens the most recent lesson, expects Watch on YouTube, then View series.
  it.each([
    ["first", groupA],
    ["second", groupB],
  ])("has a most recent YouTube lesson with more in its series in the %s group", async (_which, groupId) => {
    const { backend, viewer } = await signedIn();
    const { lessons, series } = await backend.lessons(viewer, groupId);
    const latest = library(lessons, series).latest!.lesson;
    const read = (await backend.lesson(viewer, groupId, latest.id))!;
    const page = lessonPage(read);
    expect(page.recording.kind).toBe("youtube");
    expect(page.more.length).toBeGreaterThan(0);
    expect(lessons.every((lesson) => series.some((s) => s.id === lesson.series_id) || lesson.series_id === null)).toBe(true);
  });
});

describe("demo announcements", () => {
  const GROUP_A = "c0000000-0000-0000-0000-00000000000a";

  async function signedIn(email: string) {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  }

  it("shows members only what is published and due, and gives them no drafts", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect((await backend.announcements(viewer, GROUP_A)).map((a) => a.title)).toEqual(["Potluck sign-up is open"]);
    expect(await backend.unpublishedAnnouncements(viewer, GROUP_A)).toEqual([]);
    expect(await backend.managedAnnouncement(viewer, GROUP_A, "a1000000-0000-0000-0000-000000000003")).toBeNull();
    expect((await backend.addAnnouncement(viewer, GROUP_A, { title: "X", content: "[]", is_published: false, published_at: null })).ok).toBe(false);
  });

  it("lets the group's leader add, save and delete one, each showing where the web shows it", async () => {
    const { backend, viewer } = await signedIn("admin@local.dev");
    const titles = async () => (await backend.unpublishedAnnouncements(viewer, GROUP_A)).map((a) => a.title);
    expect(await titles()).toEqual(["Christmas party plans"]);

    expect(await backend.addAnnouncement(viewer, GROUP_A, { title: "Snow day", content: "[]", is_published: false, published_at: null })).toEqual({ ok: true });
    expect(await titles()).toEqual(["Snow day", "Christmas party plans"]);
    const added = (await backend.unpublishedAnnouncements(viewer, GROUP_A))[0];

    const now = new Date().toISOString();
    expect(await backend.saveAnnouncement(viewer, GROUP_A, added.id, { title: "Snow day", content: "[]", is_published: true, published_at: now })).toEqual({ ok: true });
    expect(await titles()).toEqual(["Christmas party plans"]);
    expect((await backend.announcements(viewer, GROUP_A)).map((a) => a.title)).toContain("Snow day");

    expect(await backend.deleteAnnouncement(viewer, GROUP_A, added.id)).toEqual({ ok: true });
    expect((await backend.announcements(viewer, GROUP_A)).map((a) => a.title)).not.toContain("Snow day");
  });

  it("keeps an announcement's content as stored when a save leaves it out", async () => {
    const { backend, viewer } = await signedIn("admin@local.dev");
    const [draft] = await backend.unpublishedAnnouncements(viewer, GROUP_A);
    expect(await backend.saveAnnouncement(viewer, GROUP_A, draft.id, { title: "Party", is_published: false, published_at: null })).toEqual({ ok: true });
    expect(await backend.managedAnnouncement(viewer, GROUP_A, draft.id)).toMatchObject({ title: "Party", content: draft.content });
  });

  it("never gives a new announcement the id of one still kept after a delete", async () => {
    const { backend, viewer } = await signedIn("admin@local.dev");
    const draft = { content: "[]", is_published: false, published_at: null };
    await backend.addAnnouncement(viewer, GROUP_A, { title: "First", ...draft });
    await backend.addAnnouncement(viewer, GROUP_A, { title: "Second", ...draft });
    const first = (await backend.unpublishedAnnouncements(viewer, GROUP_A)).find((a) => a.title === "First")!;
    await backend.deleteAnnouncement(viewer, GROUP_A, first.id);
    await backend.addAnnouncement(viewer, GROUP_A, { title: "Third", ...draft });
    const ids = (await backend.unpublishedAnnouncements(viewer, GROUP_A)).map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("demo group contact file", () => {
  it("holds one card for each person in the group, named for the group", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = DEMO_GROUPS[0];
    const people = await backend.people(viewer, group.id);
    const file = await backend.groupContactsFile(group.id);
    if (!file.ok) throw new Error(file.message);
    expect(file.fileName.endsWith("-contacts.vcf")).toBe(true);
    expect(file.contents.match(/BEGIN:VCARD/g)).toHaveLength(people.length);
    expect((await backend.groupContactsFile("no-such-group")).ok).toBe(false);
  });

  it("leaves out a member who hid themselves from the directory", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = DEMO_GROUPS[0];
    const before = await backend.groupContactsFile(group.id);
    await backend.saveProfile(viewer, { is_unlisted: true });
    const after = await backend.groupContactsFile(group.id);
    if (!before.ok || !after.ok) throw new Error("no file");
    expect(after.contents.match(/BEGIN:VCARD/g)).toHaveLength(before.contents.match(/BEGIN:VCARD/g)!.length - 1);
  });

  it("names the file for the group's saved name", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const group = DEMO_GROUPS[1];
    await backend.saveGroupDetails(viewer, group.id, { group: { name: "Tuesday Group", description: null } });
    const file = await backend.groupContactsFile(group.id);
    if (!file.ok) throw new Error(file.message);
    expect(file.fileName).toBe("Tuesday-Group-contacts.vcf");
  });

  it("escapes a semicolon in a saved name so it stays one name part", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    await backend.saveProfile(viewer, { last_name: "Smith;Jones" });
    const file = await backend.groupContactsFile(DEMO_GROUPS[0].id);
    if (!file.ok) throw new Error(file.message);
    expect(file.contents).toContain("N:Smith\\;Jones;");
  });
});

describe("demo contact list", () => {
  const [GROUP_A, GROUP_B, GROUP_C] = DEMO_GROUPS.map((group) => group.id);
  const signedIn = async (email = "henry.mockingham@example.test") => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };

  it("lists the checked groups' people once each, households together and in name order", async () => {
    const { backend, viewer } = await signedIn();
    const read = await backend.contactList(viewer, GROUP_A, [GROUP_A, GROUP_B], true);
    if (!read.ok) throw new Error(read.failure);
    const { list } = read;
    expect(list.groups).toEqual(["Group A", "Group B"]);
    expect(list.churchName).toBe("Sample Organization");
    expect(list.printedOn).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
    const ids = list.entries.flatMap((e) => e.people.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
    const mockinghams = list.entries.find((e) => e.title === "Mockingham")!;
    expect(mockinghams.people.map((p) => p.name)).toEqual(["Henry Mockingham", "Chloe Mockingham"]);
    expect(mockinghams.alsoListed).toEqual(["Jack Mockingham", "Sophie Mockingham", "Ben Mockingham"]);
    // A person with no household sorts by last name, among the households.
    expect(list.entries.map((e) => e.title).slice(0, 3)).toEqual(["Local Admin", "Dummyfield", "Fakeworth"]);
  });

  it("leaves out a person who hides their details, by name and by photo", async () => {
    const { backend, viewer } = await signedIn();
    const read = await backend.contactList(viewer, GROUP_A, [GROUP_A, GROUP_B], true);
    if (!read.ok) throw new Error(read.failure);
    expect(read.list.entries.flatMap((e) => e.people.map((p) => p.id))).not.toContain(DEMO_HIDDEN_PERSON);
    expect(JSON.stringify(read.list)).not.toContain(DEMO_HIDDEN_PERSON);
  });

  it("links no photo without photos", async () => {
    const { backend, viewer } = await signedIn();
    const read = await backend.contactList(viewer, GROUP_A, [GROUP_A], false);
    if (!read.ok) throw new Error(read.failure);
    expect(read.list.entries.every((e) => e.householdPhoto === null && e.people.every((p) => p.photo === null))).toBe(true);
  });

  it("makes no list for a group the member is not in, or for no group", async () => {
    const { backend, viewer } = await signedIn();
    expect(await backend.contactList(viewer, GROUP_A, [GROUP_A, GROUP_C], true)).toEqual({ ok: false, failure: "failed" });
    expect(await backend.contactList(viewer, GROUP_C, [GROUP_A], true)).toEqual({ ok: false, failure: "failed" });
    expect(await backend.contactList(viewer, GROUP_A, ["no-such-group"], true)).toEqual({ ok: false, failure: "failed" });
    expect(await backend.contactList(viewer, GROUP_A, [], true)).toEqual({ ok: false, failure: "failed" });
  });
});

describe("demo name cards", () => {
  const [GROUP_A, GROUP_B, GROUP_C] = DEMO_GROUPS.map((group) => group.id);
  // Jest gives a bundled picture no address.
  beforeEach(() => void jest.spyOn(Image, "resolveAssetSource").mockReturnValue({ uri: "file:///person.png", width: 1, height: 1, scale: 1 }));
  afterEach(() => jest.restoreAllMocks());
  const signedIn = async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };
  const cardsOf = async (groupIds: string[]) => {
    const { backend, viewer } = await signedIn();
    const read = await backend.nameCards(viewer, GROUP_A, groupIds);
    if (!read.ok) throw new Error(read.failure);
    return read.cards;
  };

  it("makes one card for each person the directory names, the person printing included", async () => {
    const { backend, viewer } = await signedIn();
    const { people, rosters } = await backend.directory(viewer, [GROUP_A, GROUP_B]);
    const cards = await cardsOf([GROUP_A, GROUP_B]);
    const named = people.filter((p) => rosters[GROUP_A].has(p.id) || rosters[GROUP_B].has(p.id));
    expect(cards).toHaveLength(named.length);
    expect(cards.filter((c) => c.name === "Henry Mockingham")).toHaveLength(1);
  });

  it("names both groups, A to Z, for someone in two, and no group when one is chosen", async () => {
    const both = await cardsOf([GROUP_B, GROUP_A]);
    expect(both.some((c) => c.groups.length === 2)).toBe(true);
    for (const { groups } of both) expect([["Group A"], ["Group B"], ["Group A", "Group B"]]).toContainEqual(groups);
    expect((await cardsOf([GROUP_A])).every((c) => c.groups.length === 0)).toBe(true);
  });

  it("has people with a photo and people without one", async () => {
    const cards = await cardsOf([GROUP_A, GROUP_B]);
    expect(cards.some((c) => c.photo)).toBe(true);
    expect(cards.some((c) => c.photo === null && c.initials)).toBe(true);
  });

  it("gives a person who hides their details a card of name and photo alone, and still no place on the contact list", async () => {
    const { backend, viewer } = await signedIn();
    const [cards, contacts] = await Promise.all([
      backend.nameCards(viewer, GROUP_A, [GROUP_A, GROUP_B]),
      backend.contactList(viewer, GROUP_A, [GROUP_A, GROUP_B], true),
    ]);
    if (!cards.ok || !contacts.ok) throw new Error("not read");
    const ruth = cards.cards.find((c) => c.name === "Ruth Fixtureton");
    expect(ruth).toEqual({ name: "Ruth Fixtureton", initials: "RF", photo: expect.any(String), groups: ["Group B"] });
    expect(JSON.stringify(contacts.list)).not.toContain("Ruth Fixtureton");
  });

  it("makes no cards for a group the member is not in, or for no group", async () => {
    const { backend, viewer } = await signedIn();
    for (const [group, chosen] of [[GROUP_A, [GROUP_A, GROUP_C]], [GROUP_C, [GROUP_A]], [GROUP_A, ["no-such-group"]], [GROUP_A, []]] as const) {
      expect(await backend.nameCards(viewer, group, [...chosen])).toEqual({ ok: false, failure: "failed" });
    }
  });
});

describe("the demo's Getting there", () => {
  const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);
  const WEEKLY = "e0000000-0000-0000-0000-000000000001";
  const signedIn = async (email: string) => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  };

  it("shows a member the weekly meeting's parking, entrance and contact, with no number ahead of the day", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(await backend.eventGettingThere(viewer, GROUP_A, WEEKLY, "2099-01-07")).toMatchObject({
      parking: "Park on the street. The driveway is kept clear.",
      entrance: "Side door by the garage.",
      accessibility: null,
      contact: { first_name: "Local", last_name: "Admin" },
      phone: null,
    });
    expect(await backend.eventContactChoices(viewer, GROUP_A, WEEKLY)).toEqual([]);
  });

  it("offers a leader the group's hosts for a new event, and keeps what the event is added with", async () => {
    const { backend, viewer } = await signedIn("zoe.dummyfield@example.test");
    const choices = await backend.eventContactChoices(viewer, GROUP_B, null);
    expect(choices.map((p) => `${p.first_name} ${p.last_name}`)).toEqual(["Zoe Dummyfield"]);
    const group = { groupId: GROUP_B } as Parameters<typeof backend.addEvent>[1];
    const added = await backend.addEvent(
      viewer,
      group,
      { id: "new", title: "Walk", group_id: GROUP_B, start_time: "2099-04-01T15:00:00Z", parking: "Lot B", contact_profile_id: viewer.userId } as Parameters<typeof backend.addEvent>[2],
      [],
      false,
    );
    if (!added.ok) throw new Error(added.message);
    expect(await backend.eventGettingThere(viewer, GROUP_B, added.id, "2099-04-01")).toMatchObject({ parking: "Lot B", contactId: viewer.userId });
    expect((await backend.saveGettingThere(viewer, GROUP_B, added.id, { entrance: "Side door" })).ok).toBe(true);
  });
});
