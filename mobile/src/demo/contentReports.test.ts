import type { Viewer } from "@/data/types";
import { REPORT_GONE, REPORT_OWN, UNNAMED_BLOCKED } from "@/data/contentReports";

import { createDemoBackend } from "./backend";
import { createDemoContentReports } from "./contentReports";
import { DEMO_PEOPLE, SEED_PASSWORD } from "./seedPeople";

const POTLUCK = "a1000000-0000-0000-0000-000000000001";
const AVA = "a0000000-0000-0000-0000-000000000101";

async function signedIn(email: string, backend = createDemoBackend()) {
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer()) as Viewer };
}

/** A member who leads none of their groups, so a block hides posts from them. */
const member = DEMO_PEOPLE.find((p) => p.email && p.groups.length > 0 && p.groups.every((g) => !g.leader))!;

describe("demo blocking outside Messages", () => {
  it("hides a blocked person's named prayer requests and comments from the blocker, and shows them again after unblock", async () => {
    const { backend, viewer } = await signedIn(member.email!);
    const groupId = member.groups[0].id;
    const named = (await backend.prayerBoard(viewer, groupId)).requests.find((r) => !r.mine && !r.is_anonymous)!;
    const author = DEMO_PEOPLE.find((p) => p.first_name === named.first_name && p.last_name === named.last_name)!;
    const before = await backend.openPrayerCounts(viewer, [groupId]);

    expect(await backend.blockPerson(viewer, author.id)).toEqual({ ok: true });
    const board = await backend.prayerBoard(viewer, groupId);
    expect(board.requests.some((r) => r.id === named.id)).toBe(false);
    expect(board.comments![named.id]).toBeUndefined();
    expect((await backend.openPrayerCounts(viewer, [groupId]))[groupId]).toBe(before[groupId] - (named.is_answered ? 0 : 1));

    expect(await backend.unblockPerson(viewer, author.id)).toEqual({ ok: true });
    expect((await backend.prayerBoard(viewer, groupId)).requests.some((r) => r.id === named.id)).toBe(true);
  });

  it("hides a blocked person's announcement comments from the blocker", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect((await backend.announcementResponses(viewer, POTLUCK)).comments).toHaveLength(1);
    await backend.blockPerson(viewer, AVA);
    expect((await backend.announcementResponses(viewer, POTLUCK)).comments).toEqual([]);
    await backend.unblockPerson(viewer, AVA);
    expect((await backend.announcementResponses(viewer, POTLUCK)).comments).toHaveLength(1);
  });

  it("names the people blocked for Settings", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(await backend.blockedNames(viewer, [AVA, "nobody"])).toEqual([
      { id: AVA, name: "Ava Sampleton", firstName: "Ava" },
      { id: "nobody", name: UNNAMED_BLOCKED, firstName: UNNAMED_BLOCKED },
    ]);
  });
});

describe("demo content reports", () => {
  it("takes a report of someone else's profile once, and refuses the viewer's own", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(await backend.reportContent(viewer, { kind: "profile", id: AVA, note: "Photo" })).toEqual({ ok: true });
    expect(await backend.reportContent(viewer, { kind: "profile", id: AVA })).toEqual({ ok: true });
    expect(await backend.reportContent(viewer, { kind: "profile", id: viewer.userId })).toEqual({ ok: false, message: REPORT_OWN });
  });

  it("refuses a report of the viewer's own prayer request", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    await backend.addPrayerRequest(group.groupId, "Mine", false);
    const own = (await backend.prayerBoard(viewer, group.groupId)).requests.find((r) => r.mine)!;
    expect(await backend.reportContent(viewer, { kind: "prayer_request", id: own.id })).toEqual({ ok: false, message: REPORT_OWN });
  });

  it("refuses a report of a prayer request or comment that was deleted, and stores nothing", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const gone = "00000000-0000-4000-8000-00000000dead";
    expect(await backend.reportContent(viewer, { kind: "prayer_request", id: gone })).toEqual({ ok: false, message: REPORT_GONE });
    expect(await backend.reportContent(viewer, { kind: "prayer_comment", id: gone })).toEqual({ ok: false, message: REPORT_GONE });
  });

  it("stores no report of something already deleted", async () => {
    const reports = createDemoContentReports({ name: () => undefined, authorOf: () => null, exists: () => false });
    expect(await reports.reportContent({ userId: "me" } as Viewer, { kind: "prayer_request", id: "r1" })).toEqual({
      ok: false,
      message: REPORT_GONE,
    });
    expect(reports.contentReports()).toEqual([]);
  });

  it("refuses a report of the viewer's own announcement comment and takes one of someone else's", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const added = await backend.addAnnouncementComment(viewer, POTLUCK, "Mine");
    if (!added.ok) throw new Error("comment not added");
    expect(await backend.reportContent(viewer, { kind: "announcement_comment", id: added.comment.id })).toEqual({
      ok: false,
      message: REPORT_OWN,
    });
    const other = (await backend.announcementResponses(viewer, POTLUCK)).comments.find((c) => !c.mine)!;
    expect(await backend.reportContent(viewer, { kind: "announcement_comment", id: other.id })).toEqual({ ok: true });
  });
});
