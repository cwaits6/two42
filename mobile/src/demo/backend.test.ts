import { buildGroupHome } from "@/screens/home/groupHome";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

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
});

describe("demo Home", () => {
  it("has something for every section of Group A's Home, and counts for the All groups cards", async () => {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const viewer = (await backend.viewer())!;
    const [groupA, groupB] = (await backend.memberships(viewer)).map((g) => g.groupId);
    const reads = await backend.groupHome(viewer, groupA);
    const home = buildGroupHome(reads, { groupId: groupA, userId: viewer.userId, timeZone: viewer.timeZone, now: new Date() });

    expect(home.startingNow).toMatchObject({ title: "Midweek Check-in", recordings: { web: `/g/${groupA}/lectures` } });
    expect(home.notices.map((n) => n.kind).sort()).toEqual(["moved", "skipped"]);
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
  });
});
