import type { GroupMembership, Viewer } from "@/data/types";
import { upcomingServiceDates } from "@/shared/servingDates";

import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";
import { createDemoServing, createDemoServingStore, DEMO_SERVING_TEAM } from "./serving";

const id = (first: string, last: string) => DEMO_PEOPLE.find((p) => p.first_name === first && p.last_name === last)!.id;
const HENRY = id("Henry", "Mockingham");
const CHLOE = id("Chloe", "Mockingham");
const GRACE = id("Grace", "Testwell");
// Ava leads the serving team; Noah is on it.
const AVA = id("Ava", "Sampleton");
const NOAH = id("Noah", "Sampleton");

const viewer = (userId: string) => ({ userId, timeZone: "America/New_York" }) as Viewer;
const group = (isLeader = false, groupId = DEMO_GROUPS[0].id): GroupMembership => ({
  groupId,
  name: "Group A",
  isLeader,
  permissions: [],
  color: "#B85C38",
});

describe("the demo church's serving", () => {
  it("offers Serving to a member on a team and to a leader, in the group that has teams", async () => {
    const henry = createDemoServing(() => HENRY);
    await expect(henry.servingOffered(viewer(HENRY), group())).resolves.toBe(true);
    await expect(henry.servingOffered(viewer(HENRY), group(false, DEMO_GROUPS[1].id))).resolves.toBe(false);
    await expect(henry.servingOffered(viewer(HENRY), group(true, DEMO_GROUPS[1].id))).resolves.toBe(true);
  });

  it("has a team to sign up for and a roster a member cannot open", async () => {
    const serving = createDemoServing(() => HENRY);
    const read = await serving.servingTeams(viewer(HENRY), group());
    expect(read.teams.map((t) => t.name)).toEqual(["Serving Team", "Welcome Team"]);
    expect(read.memberships).toEqual({ [DEMO_SERVING_TEAM]: false });
    const welcome = read.teams[1].id;
    await expect(serving.servingTeam(viewer(HENRY), group(), welcome)).resolves.toBeNull();
    expect(await serving.servingTeam(viewer(HENRY), group(true), welcome)).not.toBeNull();
    expect(await createDemoServing(() => GRACE).servingTeam(viewer(GRACE), group(), welcome)).not.toBeNull();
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
