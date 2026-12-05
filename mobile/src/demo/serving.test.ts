import type { GroupMembership, Viewer } from "@/data/types";
import { upcomingServiceDates } from "@/shared/servingDates";

import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";
import { createDemoServing, DEMO_SERVING_TEAM } from "./serving";

const id = (first: string, last: string) => DEMO_PEOPLE.find((p) => p.first_name === first && p.last_name === last)!.id;
const HENRY = id("Henry", "Mockingham");
const CHLOE = id("Chloe", "Mockingham");
const GRACE = id("Grace", "Testwell");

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

  it("gives a leader no Home card", async () => {
    await expect(createDemoServing(() => HENRY).servingHome(viewer(HENRY), group(true))).resolves.toEqual([]);
  });
});
