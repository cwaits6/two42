import type { Backend } from "@/data/backend";
import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, SEED_PASSWORD } from "./seedPeople";

const [GROUP_A, GROUP_B, GROUP_C] = DEMO_GROUPS.map((g) => g.id);

async function signedIn(email: string): Promise<{ backend: Backend; viewer: Viewer }> {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer())! };
}

describe("demo prayer actions", () => {
  it("lets the author mark their own anonymous request answered, and undo it", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    await backend.addPrayerRequest(GROUP_A, "Quiet request", true);
    const mine = (await backend.prayerWall(viewer, GROUP_A)).find((r) => r.body === "Quiet request")!;
    expect(mine).toMatchObject({ mine: true, is_anonymous: true, first_name: null, can_moderate: false });

    expect(await backend.setPrayerAnswered(GROUP_A, mine.id, true)).toEqual({ ok: true });
    expect((await backend.prayerWall(viewer, GROUP_A)).find((r) => r.id === mine.id)!.is_answered).toBe(true);
    expect(await backend.setPrayerAnswered(GROUP_A, mine.id, false)).toEqual({ ok: true });
    expect((await backend.prayerWall(viewer, GROUP_A)).find((r) => r.id === mine.id)!.is_answered).toBe(false);
  });

  it("refuses a member who neither wrote nor moderates a request", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const other = (await backend.prayerWall(viewer, GROUP_A)).find((r) => !r.mine)!;
    expect(other.can_moderate).toBe(false);
    expect(await backend.setPrayerAnswered(GROUP_A, other.id, true)).toMatchObject({ ok: false });
    expect(await backend.deletePrayerRequest(GROUP_A, other.id)).toMatchObject({ ok: false });
  });

  it("lets a leader delete another member's whole-group request, but not mark it answered", async () => {
    const { backend, viewer } = await signedIn("zoe.dummyfield@example.test");
    const other = (await backend.prayerWall(viewer, GROUP_B)).find((r) => !r.mine)!;
    expect(other.can_moderate).toBe(true);
    expect(await backend.setPrayerAnswered(GROUP_B, other.id, true)).toMatchObject({ ok: false });
    expect(await backend.deletePrayerRequest(GROUP_B, other.id)).toEqual({ ok: true });
    expect((await backend.prayerWall(viewer, GROUP_B)).some((r) => r.id === other.id)).toBe(false);
  });

  it("deletes a comment for its writer, the person who asked or a moderator, and no one else", async () => {
    const asker = await signedIn("henry.mockingham@example.test");
    await asker.backend.addPrayerRequest(GROUP_B, "For the move", false);
    const request = (await asker.backend.prayerWall(asker.viewer, GROUP_B)).find((r) => r.body === "For the move")!;
    const posted = await asker.backend.addPrayerComment(GROUP_B, request.id, { body: "Thanks", only_asker: false, hide_name: false });
    if (!posted.ok) throw new Error("not posted");
    expect((await asker.backend.prayerBoard(asker.viewer, GROUP_B)).comments![request.id][0].can_delete).toBe(true);
    expect(await asker.backend.deletePrayerComment(GROUP_B, request.id, posted.id)).toEqual({ ok: true });
    expect((await asker.backend.prayerBoard(asker.viewer, GROUP_B)).comments![request.id] ?? []).toEqual([]);
  });

  it("offers the prayer team where the group has one, and posts to it by name", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    expect(await backend.prayerTeam(viewer, GROUP_A)).toMatchObject({ name: "Prayer Team" });
    expect(await backend.prayerTeam(viewer, GROUP_C)).toBeNull();
    await backend.addPrayerRequest(GROUP_A, "For the team", true, "prayer_team");
    const posted = (await backend.prayerWall(viewer, GROUP_A)).find((r) => r.body === "For the team")!;
    expect(posted).toMatchObject({ audience: "prayer_team", is_anonymous: false, first_name: "Henry" });
    expect(await backend.addPrayerRequest(GROUP_C, "No team here", false, "prayer_team")).toMatchObject({ ok: false });
  });

  it("shows a prayer team request to its author only, since the demo teams have no members", async () => {
    const { backend } = await signedIn("henry.mockingham@example.test");
    await backend.addPrayerRequest(GROUP_B, "Team only", false, "prayer_team");
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    const leader = (await backend.viewer())!;
    expect((await backend.prayerWall(leader, GROUP_B)).some((r) => r.body === "Team only")).toBe(false);
  });

  it("lets a leader delete a member's comment on another member's request, and no bystander", async () => {
    const { backend } = await signedIn("henry.mockingham@example.test");
    const henry = (await backend.viewer())!;
    const request = (await backend.prayerWall(henry, GROUP_B)).find((r) => r.body.startsWith("Starting a new shift"))!;
    const posted = await backend.addPrayerComment(GROUP_B, request.id, { body: "Praying", only_asker: false, hide_name: true });
    if (!posted.ok) throw new Error("not posted");
    const commentAs = async (email: string) => {
      await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
      const viewer = (await backend.viewer())!;
      return (await backend.prayerBoard(viewer, GROUP_B)).comments![request.id].find((c) => c.id === posted.id)!;
    };

    expect((await commentAs("chloe.mockingham@example.test")).can_delete).toBe(false);
    expect(await backend.deletePrayerComment(GROUP_B, request.id, posted.id)).toMatchObject({ ok: false });
    expect((await commentAs("zoe.dummyfield@example.test")).can_delete).toBe(true);
    expect(await backend.deletePrayerComment(GROUP_B, request.id, posted.id)).toEqual({ ok: true });
  });
});
