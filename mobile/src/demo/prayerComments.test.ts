import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { DEMO_PEOPLE, SEED_PASSWORD } from "./seedPeople";

const backend = createDemoBackend();

async function signIn(email: string): Promise<Viewer> {
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return (await backend.viewer())!;
}

describe("demo prayer comments", () => {
  it("shows a comment to the group, and a private one only to its writer and the person who asked", async () => {
    const henry = await signIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(henry);
    const request = (await backend.prayerBoard(henry, group.groupId)).requests.find((r) => !r.mine)!;
    const asker = DEMO_PEOPLE.find((p) => p.first_name === request.first_name && p.last_name === request.last_name)!;
    const bystander = DEMO_PEOPLE.find(
      (p) => p.email && p.id !== henry.userId && p.id !== asker.id && p.groups.some((g) => g.id === group.groupId),
    )!;

    expect(await backend.addPrayerComment(group.groupId, request.id, { body: "Praying", only_asker: false, hide_name: false })).toMatchObject({ ok: true });
    expect(await backend.addPrayerComment(group.groupId, request.id, { body: "Just for you", only_asker: true, hide_name: true })).toMatchObject({ ok: true });
    const mine = (await backend.prayerBoard(henry, group.groupId)).comments![request.id];
    expect(mine.map((c) => [c.body, c.mine, c.first_name])).toEqual([
      ["Praying", true, "Henry"],
      ["Just for you", true, null],
    ]);

    for (const [who, bodies] of [
      [asker, ["Praying", "Just for you"]],
      [bystander, ["Praying"]],
    ] as const) {
      const viewer = await signIn(who.email!);
      const thread = (await backend.prayerBoard(viewer, group.groupId)).comments![request.id];
      expect(thread.map((c) => c.body)).toEqual(bodies);
      expect(thread.every((c) => !c.mine)).toBe(true);
    }
  });

  it("stores a comment under the writer's edited name", async () => {
    const edited = createDemoBackend();
    await edited.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
    const henry = (await edited.viewer())!;
    await edited.saveProfile(henry, { preferred_name: "Hank" });
    const [group] = await edited.memberships(henry);
    const request = (await edited.prayerBoard(henry, group.groupId)).requests[0];

    await edited.addPrayerComment(group.groupId, request.id, { body: "Praying", only_asker: false, hide_name: false });
    await edited.addPrayerComment(group.groupId, request.id, { body: "Quietly", only_asker: false, hide_name: true });
    const thread = (await edited.prayerBoard(henry, group.groupId)).comments![request.id].slice(-2);
    expect(thread.map((c) => [c.body, c.preferred_name, c.first_name])).toEqual([
      ["Praying", "Hank", "Henry"],
      ["Quietly", null, null],
    ]);
  });
});
