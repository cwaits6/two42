import type { GroupMembership, Viewer } from "@/data/types";
import { upcomingServiceDates } from "@/shared/servingDates";

import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";
import { createDemoServing, createDemoServingStore, DEMO_SERVING_TEAM, DEMO_WELCOME_TEAM } from "./serving";

const id = (first: string, last: string) => DEMO_PEOPLE.find((p) => p.first_name === first && p.last_name === last)!.id;
const HENRY = id("Henry", "Mockingham");
const CHLOE = id("Chloe", "Mockingham");
const GRACE = id("Grace", "Testwell");
const RUTH = id("Ruth", "Fixtureton");
// Ava leads the serving team; Noah is on it.
const AVA = id("Ava", "Sampleton");
const NOAH = id("Noah", "Sampleton");
// Grace leads the Welcome Team, which takes requests; Mia and Ethan have asked to join it.
const MIA = id("Mia", "Fakeworth");
const ETHAN = id("Ethan", "Placeholder");
const OWEN = id("Owen", "Testwell");
const GROUP_B = DEMO_GROUPS[1].id;

const viewer = (userId: string) => ({ userId, timeZone: "America/New_York" }) as Viewer;
const group = (isLeader = false, groupId = DEMO_GROUPS[0].id): GroupMembership => ({
  groupId,
  name: "Group A",
  isLeader,
  permissions: [],
  color: "#B85C38",
});

describe("the demo church's serving", () => {
  it("offers Serving to a member on a team, to a leader, and to everyone in a group with a team that takes requests", async () => {
    const henry = createDemoServing(() => HENRY);
    await expect(henry.servingOffered(viewer(HENRY), group())).resolves.toBe(true);
    await expect(henry.servingOffered(viewer(HENRY), group(false, GROUP_B))).resolves.toBe(false);
    await expect(henry.servingOffered(viewer(HENRY), group(true, GROUP_B))).resolves.toBe(true);
    // Mia is on no team: the Welcome Team taking requests is what shows her Serving.
    const mia = createDemoServing(() => MIA);
    await expect(mia.servingOffered(viewer(MIA), group())).resolves.toBe(true);
    // Once it stops taking them, her waiting request still does, until she cancels it.
    await mia.servingSetTeamRequests(DEMO_WELCOME_TEAM, false);
    await expect(mia.servingOffered(viewer(MIA), group())).resolves.toBe(true);
    const askedAt = (await mia.servingTeams(viewer(MIA), group())).access[DEMO_WELCOME_TEAM].request_asked_at!;
    await mia.servingCancelRequest(DEMO_WELCOME_TEAM, askedAt);
    await expect(mia.servingOffered(viewer(MIA), group())).resolves.toBe(false);
  });

  it("has a team to sign up for, and a roster a member opens only while it takes requests", async () => {
    const serving = createDemoServing(() => HENRY);
    const read = await serving.servingTeams(viewer(HENRY), group());
    expect(read.teams.map((t) => t.name)).toEqual(["Serving Team", "Welcome Team"]);
    expect(read.memberships).toEqual({ [DEMO_SERVING_TEAM]: false });
    const welcome = read.teams[1].id;
    expect(read.access[welcome]).toMatchObject({ signups_on: false, sees_dates: false, can_answer: false, on_team: false, can_open: true });
    expect(read.access[DEMO_SERVING_TEAM]).toMatchObject({ signups_on: true, sees_dates: true, on_team: true, can_open: true });
    const page = await serving.servingTeam(viewer(HENRY), group(), welcome);
    expect(page).toMatchObject({ settings: null, dates: [], signups: [], past: [], membership: null });
    expect(page?.team.join_requests_open).toBe(true);
    await serving.servingSetTeamRequests(welcome, false);
    await expect(serving.servingTeam(viewer(HENRY), group(), welcome)).resolves.toBeNull();
    expect(await serving.servingTeam(viewer(HENRY), group(true), welcome)).not.toBeNull();
    expect(await createDemoServing(() => GRACE).servingTeam(viewer(GRACE), group(), welcome)).not.toBeNull();
  });

  it("gives a team's dates only to the people on it and the people who manage teams", async () => {
    const grace = createDemoServing(() => GRACE);
    const list = await grace.servingTeams(viewer(GRACE), group());
    expect(list.access[DEMO_SERVING_TEAM]).toMatchObject({ signups_on: true, sees_dates: false, can_open: true });
    expect(list.settings[DEMO_SERVING_TEAM]).toBeUndefined();
    expect(list.covered[DEMO_SERVING_TEAM]).toBeUndefined();
    expect(list.rosters[DEMO_SERVING_TEAM]).toHaveLength(4);
    const page = await grace.servingTeam(viewer(GRACE), group(), DEMO_SERVING_TEAM);
    expect(page).toMatchObject({ settings: null, dates: [], signups: [], past: [], spouse: null });
    const managed = await grace.servingTeam(viewer(GRACE), group(true), DEMO_SERVING_TEAM);
    expect(managed?.dates).toHaveLength(8);
    expect(managed?.signups.length).toBeGreaterThan(0);
  });

  it("lets a member ask to join once, shows the request waits, and cancels it", async () => {
    const serving = createDemoServing(() => HENRY);
    const welcome = (await serving.servingTeams(viewer(HENRY), group())).teams[1].id;
    await expect(serving.servingAskToJoin(welcome)).resolves.toEqual({ ok: true, message: "" });
    await expect(serving.servingAskToJoin(welcome)).resolves.toEqual({ ok: true, message: "" });
    const waiting = (await serving.servingTeams(viewer(HENRY), group())).access[welcome];
    expect(waiting.request_asked_at).not.toBeNull();
    // Whoever manages teams sees it after the two the demo starts with.
    expect((await serving.servingTeamRequests(viewer(GRACE), group(true), welcome)).at(-1)).toMatchObject({ profileId: HENRY, name: "Henry Mockingham", initials: "HM" });
    // With the setting off the person still opens the page, and can cancel.
    await serving.servingSetTeamRequests(welcome, false);
    expect((await serving.servingTeam(viewer(HENRY), group(), welcome))?.access.request_asked_at).not.toBeNull();
    await expect(serving.servingCancelRequest(welcome, waiting.request_asked_at!)).resolves.toEqual({ ok: true, message: "Request cancelled." });
    await expect(serving.servingTeam(viewer(HENRY), group(), welcome)).resolves.toBeNull();
  });

  it("refuses a request to a team that takes none, and from someone already on the team", async () => {
    const serving = createDemoServing(() => HENRY);
    await expect(serving.servingAskToJoin(DEMO_SERVING_TEAM)).resolves.toEqual({ ok: false, message: "You're already on this team." });
    const grace = createDemoServing(() => GRACE);
    await expect(grace.servingAskToJoin(DEMO_SERVING_TEAM)).resolves.toEqual({ ok: false, message: "This team isn't taking requests right now." });
    await expect(grace.servingAskToJoin("no-such-team")).resolves.toEqual({ ok: false, message: "Couldn't send your request. Try again." });
  });

  it("starts with two requests on the Welcome Team, which whoever leads the group approves and declines", async () => {
    const store = createDemoServingStore(() => AVA);
    const leader = group(true);
    expect(store.waitingRequests(leader)).toEqual([{ team_id: DEMO_WELCOME_TEAM, name: "Welcome Team", count: 2 }]);
    const waiting = await store.backend.servingTeamRequests(viewer(AVA), leader, DEMO_WELCOME_TEAM);
    expect(waiting.map((r) => r.name)).toEqual(["Mia Fakeworth", "Ethan Placeholder"]);
    expect(waiting[0].askedOn <= waiting[1].askedOn).toBe(true);

    await expect(store.backend.servingAnswerRequest(waiting[0], true)).resolves.toEqual({ ok: true, message: "Mia Fakeworth is on the team." });
    // Approval seats a member, never a team lead.
    const roster = await store.backend.servingTeamRoster(viewer(AVA), leader, DEMO_WELCOME_TEAM);
    expect(roster.members.find((m) => m.id === MIA)).toMatchObject({ is_leader: false });
    await expect(store.backend.servingAnswerRequest(waiting[0], false)).resolves.toEqual({
      ok: false,
      message: "That request isn't waiting anymore.",
      gone: true,
    });
    await expect(store.backend.servingAnswerRequest(waiting[1], false)).resolves.toEqual({ ok: true, message: "Request declined." });
    expect(store.onTeam(DEMO_WELCOME_TEAM, ETHAN)).toBe(false);
    expect(store.waitingRequests(leader)).toEqual([]);
    expect(await store.backend.servingTeamRequests(viewer(AVA), leader, DEMO_WELCOME_TEAM)).toEqual([]);
  });

  it("shows a team's requests to its lead and to nobody else on the team, and closes one when the person is added", async () => {
    let me = OWEN;
    const store = createDemoServingStore(() => me);
    const member = group();
    expect(store.waitingRequests(member)).toEqual([]);
    expect(await store.backend.servingTeamRequests(viewer(OWEN), member, DEMO_WELCOME_TEAM)).toEqual([]);
    me = GRACE;
    expect(store.waitingRequests(member)).toEqual([{ team_id: DEMO_WELCOME_TEAM, name: "Welcome Team", count: 2 }]);
    await store.backend.servingSetMember({ id: ETHAN, name: "Ethan Placeholder" }, { id: DEMO_WELCOME_TEAM, name: "Welcome Team" }, true);
    expect(store.waitingRequests(member)).toEqual([{ team_id: DEMO_WELCOME_TEAM, name: "Welcome Team", count: 1 }]);
    // The person who asked sees none of them.
    me = MIA;
    expect(store.waitingRequests(member)).toEqual([]);
  });

  it("reads and saves People can ask to join, off on a team the session adds", async () => {
    const serving = createDemoServing(() => HENRY);
    expect(await serving.servingTeamRequestsOpen(viewer(HENRY), DEMO_SERVING_TEAM)).toBe(false);
    await expect(serving.servingSetTeamRequests(DEMO_SERVING_TEAM, true)).resolves.toEqual({ ok: true, message: "" });
    expect(await serving.servingTeamRequestsOpen(viewer(HENRY), DEMO_SERVING_TEAM)).toBe(true);
    await expect(serving.servingTeamRequestsOpen(viewer(HENRY), "no-such-team")).rejects.toThrow();
    expect((await serving.servingSetTeamRequests("no-such-team", true)).ok).toBe(false);
    await serving.servingSaveTeam(DEMO_GROUPS[0].id, null, { name: "Greeters", description: "", color: "", icon: "", is_serving_role: true }, 2);
    const added = (await serving.servingTeamsAdmin(viewer(HENRY), group(true))).teams.find((t) => t.name === "Greeters")!;
    expect(added.join_requests_open).toBe(false);
  });

  it("offers a member their spouse on the team", async () => {
    const read = await createDemoServing(() => HENRY).servingTeam(viewer(HENRY), group(), DEMO_SERVING_TEAM);
    expect(read?.spouse).toEqual({ id: CHLOE, name: "Chloe" });
    expect(read?.dates).toHaveLength(8);
    expect(read?.past.length).toBeGreaterThan(0);
  });

  it("books a date and the following ones, stops at one that is taken, then changes and cancels", async () => {
    const serving = createDemoServing(() => HENRY);
    const me = viewer(HENRY);
    const read = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!;
    const [taken, open, alsoTaken] = upcomingServiceDates(8, read.today);
    const input = { teamId: DEMO_SERVING_TEAM, attendeeIds: [HENRY, CHLOE], today: read.today };

    const refused = await serving.servingSignUp({ ...input, date: taken, extraDates: [] });
    expect(refused).toEqual({ ok: false, message: "Someone just signed up for that date. Thank you anyway." });

    await expect(serving.servingSignUp({ ...input, date: "2000-01-02", extraDates: [] })).resolves.toEqual({
      ok: false,
      message: "Couldn't sign you up. Try again.",
    });

    const booked = await serving.servingSignUp({ ...input, date: open, extraDates: [alsoTaken] });
    expect(booked.ok).toBe(true);
    expect(booked.message).toMatch(/^You're signed up for .+\. .+ was just taken\.$/);

    const after = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!;
    const mine = after.signups.find((s) => s.service_date === open)!;
    expect(mine.attendees.map((a) => a.id)).toEqual([HENRY, CHLOE]);
    expect((await serving.servingHome(me, group()))[0]).toMatchObject({ teamId: DEMO_SERVING_TEAM, signedUp: true });

    await expect(serving.servingChange(mine.id, [CHLOE])).resolves.toEqual({ ok: true, message: "Saved." });
    const changed = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!;
    expect(changed.signups.find((s) => s.id === mine.id)!.attendees.map((a) => a.id)).toEqual([CHLOE]);
    await expect(serving.servingCancel(mine.id)).resolves.toEqual({ ok: true, message: "Serving cancelled." });
    await expect(serving.servingCancel(mine.id)).resolves.toMatchObject({ ok: false });
    expect((await serving.servingHome(me, group()))[0].signedUp).toBe(false);
  });

  it("puts a couple on an open date, then one of them, and refuses what the server does", async () => {
    const serving = createDemoServing(() => AVA);
    const me = viewer(AVA);
    const page = async () => (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!;
    const read = await page();
    const own = read.signups.find((s) => s.attendees.some((a) => a.id === AVA))!;
    expect(own.assigned_by).toBeNull();
    const date = read.dates.find((d) => !read.signups.some((s) => s.service_date === d))!;
    const input = { teamId: DEMO_SERVING_TEAM, date };

    await expect(serving.servingAssign(input, [HENRY, NOAH])).resolves.toMatchObject({ ok: false });
    await expect(serving.servingAssign(input, [MIA])).resolves.toMatchObject({ ok: false });
    await expect(serving.servingAssign({ ...input, date: "2000-01-02" }, [HENRY])).resolves.toMatchObject({ ok: false });
    await expect(serving.servingAssign(input, [HENRY, CHLOE])).resolves.toEqual({ ok: true, message: "" });
    await expect(serving.servingAssign(input, [NOAH])).resolves.toEqual({ ok: false, message: "Someone is already on that date." });

    const filled = (await page()).signups.find((s) => s.service_date === date)!;
    expect(filled).toMatchObject({ assigned_by: AVA, created_by: HENRY });
    await expect(serving.servingAssign({ ...input, signupId: filled.id }, [CHLOE])).resolves.toEqual({ ok: true, message: "" });
    expect((await page()).signups.find((s) => s.id === filled.id)!.attendees.map((a) => a.id)).toEqual([CHLOE]);
    await expect(serving.servingAssign({ ...input, signupId: own.id }, [CHLOE])).resolves.toEqual({
      ok: false,
      message: "Couldn't change who's serving. They signed up themselves, or are no longer on the team.",
    });
  });

  it("takes only the member off a date a former spouse is still on", async () => {
    const seeded = (profileId: string) => DEMO_PEOPLE.find((p) => p.id === profileId);
    // Henry has moved to a household of his own since he and Chloe took the date.
    const serving = createDemoServing(() => HENRY, {
      name: (profileId) => ({
        first_name: seeded(profileId)?.first_name ?? null,
        last_name: seeded(profileId)?.last_name ?? null,
        preferred_name: null,
        suffix: null,
      }),
      household: (profileId) =>
        profileId === HENRY
          ? { family_id: "f-henry", relationship: "primary" }
          : { family_id: seeded(profileId)?.family_id ?? null, relationship: seeded(profileId)?.relationship ?? "" },
    });
    const me = viewer(HENRY);
    const read = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!;
    expect(read.spouse).toBeNull();
    const open = read.dates.find((d) => !read.signups.some((s) => s.service_date === d))!;
    await serving.servingSignUp({ teamId: DEMO_SERVING_TEAM, date: open, attendeeIds: [HENRY, CHLOE], extraDates: [], today: read.today });
    const shared = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!.signups.find((s) => s.service_date === open)!;

    await expect(serving.servingChange(shared.id, [HENRY])).resolves.toMatchObject({ ok: false });
    await expect(serving.servingCancel(shared.id)).resolves.toEqual({ ok: true, message: "You're off this date." });
    const left = (await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!.signups.find((s) => s.id === shared.id)!;
    expect(left.attendees.map((p) => p.id)).toEqual([CHLOE]);
    await expect(serving.servingCancel(shared.id)).resolves.toMatchObject({ ok: false });
    expect((await serving.servingTeam(me, group(), DEMO_SERVING_TEAM))!.signups.some((s) => s.id === shared.id)).toBe(true);
  });

  it("lets the team's lead, and nobody else who is off the date, remove a date other people are on", async () => {
    let who = HENRY;
    const serving = createDemoServing(() => who);
    const read = (await serving.servingTeam(viewer(HENRY), group(), DEMO_SERVING_TEAM))!;
    const open = read.dates.find((d) => !read.signups.some((s) => s.service_date === d))!;
    await serving.servingSignUp({ teamId: DEMO_SERVING_TEAM, date: open, attendeeIds: [HENRY, CHLOE], extraDates: [], today: read.today });
    const shared = (await serving.servingTeam(viewer(HENRY), group(), DEMO_SERVING_TEAM))!.signups.find((s) => s.service_date === open)!;

    who = NOAH;
    await expect(serving.servingCancel(shared.id)).resolves.toMatchObject({ ok: false });
    who = AVA;
    await expect(serving.servingCancel(shared.id)).resolves.toEqual({ ok: true, message: "Serving cancelled." });
    expect((await serving.servingTeam(viewer(AVA), group(), DEMO_SERVING_TEAM))!.signups.some((s) => s.id === shared.id)).toBe(false);
  });

  it("gives a leader no Home card", async () => {
    await expect(createDemoServing(() => HENRY).servingHome(viewer(HENRY), group(true))).resolves.toEqual([]);
  });
});

describe("running the demo church's teams", () => {
  const leader = group(true);

  it("adds someone to a team and takes them off, in the web's words", async () => {
    const serving = createDemoServing(() => HENRY);
    const before = await serving.servingTeamRoster(viewer(HENRY), leader, DEMO_SERVING_TEAM);
    const grace = before.candidates.find((c) => c.id === GRACE)!;
    expect(grace.has_login).toBe(true);
    const team = { id: DEMO_SERVING_TEAM, name: "Serving Team" };
    await expect(serving.servingSetMember({ id: GRACE, name: "Grace Testwell" }, team, true)).resolves.toEqual({
      ok: true,
      message: "Added Grace Testwell to Serving Team.",
    });
    const after = await serving.servingTeamRoster(viewer(HENRY), leader, DEMO_SERVING_TEAM);
    expect(after.members.map((m) => m.id)).toContain(GRACE);
    expect(after.candidates.map((c) => c.id)).not.toContain(GRACE);
    await expect(serving.servingSetMember({ id: GRACE, name: "Grace Testwell" }, team, false)).resolves.toEqual({
      ok: true,
      message: "Removed Grace Testwell from Serving Team.",
    });
  });

  it("counts a household's couple whether or not they can still be added", async () => {
    const serving = createDemoServing(() => HENRY);
    const { members, candidates, coupleHouseholds } = await serving.servingTeamRoster(viewer(HENRY), leader, DEMO_SERVING_TEAM);
    const household = (id: string) => [...members, ...candidates].find((p) => p.id === id)!.family_id;
    expect(coupleHouseholds).toContain(household(HENRY));
    expect(coupleHouseholds).toContain(household(GRACE));
    // Ruth is her household's Primary and it has no Spouse.
    const ruths = DEMO_PEOPLE.find((p) => p.id === RUTH)!.family_id;
    expect(ruths).toBeTruthy();
    expect(coupleHouseholds).not.toContain(ruths);
    // Zoe and Caleb are a couple, but neither is in the team's group.
    const zoes = DEMO_PEOPLE.find((p) => p.first_name === "Zoe" && p.last_name === "Dummyfield")!.family_id;
    expect(zoes).toBeTruthy();
    expect(coupleHouseholds).not.toContain(zoes);
  });

  it("lists team leads first and changes who leads", async () => {
    const serving = createDemoServing(() => HENRY);
    const roster = await serving.servingTeamRoster(viewer(HENRY), leader, DEMO_SERVING_TEAM);
    expect(roster.members[0].is_leader).toBe(true);
    await serving.servingSetLead(DEMO_SERVING_TEAM, CHLOE, true);
    const led = await serving.servingTeamRoster(viewer(HENRY), leader, DEMO_SERVING_TEAM);
    expect(led.members.filter((m) => m.is_leader).map((m) => m.id)).toContain(CHLOE);
  });

  it("starts every team with its chat on, saves the switch, and answers the demo's Messages about the team", async () => {
    const store = createDemoServingStore(() => HENRY);
    expect(await store.backend.servingTeamChat(viewer(HENRY), DEMO_SERVING_TEAM)).toBe(true);
    expect(store.teamChatOn(DEMO_SERVING_TEAM)).toBe(true);
    await expect(store.backend.servingSetTeamChat(DEMO_SERVING_TEAM, false)).resolves.toMatchObject({ ok: true });
    expect(await store.backend.servingTeamChat(viewer(HENRY), DEMO_SERVING_TEAM)).toBe(false);
    expect(store.teamChatOn(DEMO_SERVING_TEAM)).toBe(false);
    expect(await createDemoServing(() => HENRY).servingTeamChat(viewer(HENRY), DEMO_SERVING_TEAM)).toBe(true);

    expect(store.onTeam(DEMO_SERVING_TEAM, HENRY)).toBe(true);
    expect(store.onTeam(DEMO_SERVING_TEAM, GRACE)).toBe(false);
    await store.backend.servingSetMember({ id: GRACE, name: "Grace Testwell" }, { id: DEMO_SERVING_TEAM, name: "Serving Team" }, true);
    expect(store.onTeam(DEMO_SERVING_TEAM, GRACE)).toBe(true);
    expect(store.teamsIn(DEMO_GROUPS[0].id).find((t) => t.id === DEMO_SERVING_TEAM)).toMatchObject({ name: "Serving Team", memberIds: expect.arrayContaining([GRACE]) });

    expect(store.teamChatOn("no-such-team")).toBe(false);
    expect((await store.backend.servingSetTeamChat("no-such-team", true)).ok).toBe(false);
  });

  it("saves Team settings, asks the team without sending, and keeps each backend's changes its own", async () => {
    const serving = createDemoServing(() => HENRY);
    const settings = (await serving.servingTeamSettings(viewer(HENRY), DEMO_SERVING_TEAM))!;
    await serving.servingSaveSettings(viewer(HENRY), DEMO_SERVING_TEAM, { ...settings, extra_weeks: 0, send_hour: 18 });
    expect(await serving.servingTeamSettings(viewer(HENRY), DEMO_SERVING_TEAM)).toMatchObject({ extra_weeks: 0, send_hour: 18 });
    expect(await createDemoServing(() => HENRY).servingTeamSettings(viewer(HENRY), DEMO_SERVING_TEAM)).toMatchObject({ extra_weeks: 2 });
    const reach = await serving.servingEmailReach(DEMO_SERVING_TEAM);
    await expect(serving.servingEmailTeam(DEMO_SERVING_TEAM, "")).resolves.toEqual({
      ok: true,
      message: `Sent to ${reach} team members.`,
    });
  });

  it("shows the team its newest note, and nobody else", async () => {
    const serving = createDemoServing(() => HENRY);
    const seeded = await serving.servingTeamNote(viewer(HENRY), group(), DEMO_SERVING_TEAM);
    expect(seeded).toMatchObject({ heading: "Note from Ava Sampleton" });
    expect(seeded!.note).toContain("\n");
    await serving.servingEmailTeam(DEMO_SERVING_TEAM, "");
    expect(await serving.servingTeamNote(viewer(HENRY), group(), DEMO_SERVING_TEAM)).toEqual(seeded);
    await serving.servingEmailTeam(DEMO_SERVING_TEAM, "  Two Sundays left.  ");
    expect(await serving.servingTeamNote(viewer(HENRY), group(), DEMO_SERVING_TEAM)).toMatchObject({
      heading: "Note from Henry Mockingham",
      note: "Two Sundays left.",
    });
    const grace = createDemoServing(() => GRACE);
    await expect(grace.servingTeamNote(viewer(GRACE), group(), DEMO_SERVING_TEAM)).resolves.toBeNull();
    expect(await grace.servingTeamNote(viewer(GRACE), group(true), DEMO_SERVING_TEAM)).not.toBeNull();
  });

  it("adds, edits, moves and deletes a team, its roster and dates going with it", async () => {
    const serving = createDemoServing(() => HENRY);
    const form = { name: "Greeters", description: "", color: "#B85C38", icon: "coffee", is_serving_role: false };
    await expect(serving.servingSaveTeam(leader.groupId, null, form, 2)).resolves.toEqual({ ok: true, message: "Team added." });
    let read = await serving.servingTeamsAdmin(viewer(HENRY), leader);
    expect(read.teams.map((t) => t.name)).toEqual(["Serving Team", "Welcome Team", "Greeters"]);
    expect(read.counts[DEMO_SERVING_TEAM]).toBe(4);
    await serving.servingMoveTeam(leader.groupId, read.teams[2], read.teams[1]);
    read = await serving.servingTeamsAdmin(viewer(HENRY), leader);
    expect(read.teams.map((t) => t.name)).toEqual(["Serving Team", "Greeters", "Welcome Team"]);
    await expect(serving.servingDeleteTeam(leader.groupId, DEMO_SERVING_TEAM)).resolves.toEqual({ ok: true, message: "Team deleted." });
    read = await serving.servingTeamsAdmin(viewer(HENRY), leader);
    expect(read.teams.map((t) => t.name)).toEqual(["Greeters", "Welcome Team"]);
    expect((await serving.servingStats(viewer(HENRY), leader, null, null)).teams).toEqual([]);
  });

  it("lets only the leader answer requests to a team that gives permissions", async () => {
    const store = createDemoServingStore(() => GRACE);
    const answers = async (g: GroupMembership) => (await store.backend.servingTeamRequests(viewer(GRACE), g, DEMO_WELCOME_TEAM)).length;
    expect(await answers(group())).toBe(2);
    store.setPermissions(DEMO_WELCOME_TEAM, ["calendar"]);
    expect(await answers(group())).toBe(0);
    expect(await answers(group(true))).toBe(2);
  });

  it("keeps each group's email link setting its own", async () => {
    const serving = createDemoServing(() => HENRY);
    await serving.servingSaveLinkMode(viewer(HENRY), DEMO_GROUPS[0].id, "login");
    expect((await serving.servingTeamsAdmin(viewer(HENRY), group(true))).linkMode).toBe("login");
    expect((await serving.servingTeamsAdmin(viewer(HENRY), group(true, DEMO_GROUPS[1].id))).linkMode).toBe("signed");
  });

  it("counts who has served on the teams that take sign-ups", async () => {
    const stats = await createDemoServing(() => HENRY).servingStats(viewer(HENRY), group(true), null, null);
    expect(stats.teams).toEqual([{ team_id: DEMO_SERVING_TEAM, name: "Serving Team" }]);
    expect(stats.rows.length).toBeGreaterThan(0);
  });
});
