import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const POTLUCK = "a1000000-0000-0000-0000-000000000001";
const PARKING = "a1000000-0000-0000-0000-000000000002";
const DRAFT = "a1000000-0000-0000-0000-000000000003";
const HENRY = "henry.mockingham@example.test";

async function signedIn(email: string, backend = createDemoBackend()) {
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  return { backend, viewer: (await backend.viewer()) as Viewer };
}

describe("demo announcement responses", () => {
  it("shows a member the seeded reactions and comment on their group's announcement", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    expect(await backend.announcementResponses(viewer, POTLUCK)).toMatchObject({
      reactions: [
        { emoji: "👍", count: 2, mine: false, names: ["Ava Sampleton", "Noah Sampleton"] },
        { emoji: "❤️", count: 1, mine: false, names: ["Mia Fakeworth"] },
      ],
      comments: [{ writer: "Ava Sampleton", body: "We’ll bring a salad.", mine: false, edited: false }],
    });
  });

  it("keeps one reaction per person per emoji, and removes only the member's own", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    expect(await backend.setAnnouncementReaction(viewer, POTLUCK, "👍", true)).toEqual({ ok: true });
    expect(await backend.setAnnouncementReaction(viewer, POTLUCK, "👍", true)).toEqual({ ok: true });
    expect((await backend.announcementResponses(viewer, POTLUCK)).reactions[0]).toEqual({
      emoji: "👍",
      count: 3,
      mine: true,
      names: ["Ava Sampleton", "Noah Sampleton", "You"],
    });
    expect(await backend.setAnnouncementReaction(viewer, POTLUCK, "👍", false)).toEqual({ ok: true });
    expect((await backend.announcementResponses(viewer, POTLUCK)).reactions[0].count).toBe(2);
    expect((await backend.setAnnouncementReaction(viewer, POTLUCK, "❤️", false)).ok).toBe(false);
  });

  it("takes one emoji and nothing else as a reaction", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    expect(await backend.setAnnouncementReaction(viewer, POTLUCK, "yes", true)).toEqual({ ok: false, message: "Choose one emoji." });
    expect(await backend.setAnnouncementReaction(viewer, POTLUCK, "🎉🎉", true)).toEqual({ ok: false, message: "Choose one emoji." });
  });

  it("lets a member add, edit and delete their own comment, and no one else's", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    const added = await backend.addAnnouncementComment(viewer, POTLUCK, "  Count us in  ");
    expect(added).toMatchObject({ ok: true, comment: { writer: "Henry Mockingham", body: "Count us in", mine: true, edited: false } });
    const id = added.ok ? added.comment.id : "";

    expect(await backend.saveAnnouncementComment(viewer, id, "Count four of us in")).toMatchObject({
      ok: true,
      comment: { body: "Count four of us in", edited: true },
    });
    const [avas, mine] = (await backend.announcementResponses(viewer, POTLUCK)).comments;
    expect(mine).toMatchObject({ body: "Count four of us in", edited: true, mine: true });

    expect((await backend.saveAnnouncementComment(viewer, avas.id, "Not mine")).ok).toBe(false);
    expect((await backend.deleteAnnouncementComment(viewer, avas.id)).ok).toBe(false);
    expect(await backend.deleteAnnouncementComment(viewer, id)).toEqual({ ok: true });
    expect((await backend.announcementResponses(viewer, POTLUCK)).comments.map((c) => c.body)).toEqual(["We’ll bring a salad."]);
  });

  it("refuses a blank comment and one over 500 characters", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    expect((await backend.addAnnouncementComment(viewer, POTLUCK, "   ")).ok).toBe(false);
    expect((await backend.addAnnouncementComment(viewer, POTLUCK, "a".repeat(501))).ok).toBe(false);
    expect((await backend.addAnnouncementComment(viewer, POTLUCK, "a".repeat(500))).ok).toBe(true);
  });

  it("lets the group's leader delete a member's comment, but not edit it", async () => {
    const { backend, viewer } = await signedIn("zoe.dummyfield@example.test");
    const [calebs] = (await backend.announcementResponses(viewer, PARKING)).comments;
    expect(calebs).toMatchObject({ writer: "Caleb Dummyfield", mine: false });
    expect((await backend.saveAnnouncementComment(viewer, calebs.id, "Edited by the leader")).ok).toBe(false);
    expect(await backend.deleteAnnouncementComment(viewer, calebs.id)).toEqual({ ok: true });
    expect((await backend.announcementResponses(viewer, PARKING)).comments).toEqual([]);
  });

  it("gives someone outside the group nothing to read, react to or comment on", async () => {
    const { backend, viewer } = await signedIn("zoe.dummyfield@example.test");
    expect(await backend.announcementResponses(viewer, POTLUCK)).toEqual({ reactions: [], comments: [] });
    expect((await backend.setAnnouncementReaction(viewer, POTLUCK, "👍", true)).ok).toBe(false);
    expect((await backend.addAnnouncementComment(viewer, POTLUCK, "Hello")).ok).toBe(false);
    const { backend: other, viewer: ava } = await signedIn("ava.sampleton@example.test");
    const [avas] = (await other.announcementResponses(ava, POTLUCK)).comments;
    await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
    expect((await backend.deleteAnnouncementComment(viewer, avas.id)).ok).toBe(false);
  });

  it("keeps a member off a draft's reactions and comments", async () => {
    const { backend, viewer } = await signedIn(HENRY);
    expect((await backend.setAnnouncementReaction(viewer, DRAFT, "👍", true)).ok).toBe(false);
    expect((await backend.addAnnouncementComment(viewer, DRAFT, "Early")).ok).toBe(false);
  });
});
