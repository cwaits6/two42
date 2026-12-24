import { dateState, type CancelTarget } from "@/shared/cancelled";
import { replyKey } from "@/shared/replies";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const GAME_NIGHT = "e0000000-0000-0000-0000-000000000010";

async function signedIn(email = "zoe.dummyfield@example.test") {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const [group] = (await backend.memberships(viewer)).filter((g) => g.isLeader);
  return { backend, viewer, groupId: group?.groupId };
}

describe("the demo's cancelled events", () => {
  it("start with one event and one date a member sees marked and can't restore", async () => {
    const { backend, viewer } = await signedIn("henry.mockingham@example.test");
    const [group] = await backend.memberships(viewer);
    const dates = await backend.upcomingEvents(viewer, group.groupId);
    const marked = dates.filter((e) => dateState(e, e.start_time) !== "on");
    expect(marked.map((e) => e.title)).toEqual(["Game Night", "Weekly Group Meeting"]);
    expect(await backend.cancelledEvents(viewer, null)).toEqual([]);
    expect((await backend.homeDates(viewer, group.groupId)).events.some((e) => e.title === "Game Night")).toBe(false);
    expect(await backend.setReply(viewer, marked[0], "yes")).toMatchObject({ ok: false });
    const of = { eventId: GAME_NIGHT, date: "", target: "event" as const };
    expect((await backend.changeCancelled(viewer, "restore", of)).ok).toBe(false);
    expect((await backend.changeCancelled(viewer, "remove", of)).ok).toBe(true);
    expect((await backend.upcomingEvents(viewer, group.groupId)).some((e) => e.title === "Game Night")).toBe(false);
    expect((await backend.event(viewer, group.groupId, GAME_NIGHT, null))?.removed).toBe(true);
  });

  it.each<[CancelTarget]>([["date"], ["series"]])("cancel and restore a repeating event by %s, with its answers", async (target) => {
    const { backend, viewer, groupId } = await signedIn();
    const weekly = (await backend.upcomingEvents(viewer, groupId)).filter((e) => e.recurrence_frequency === "weekly");
    const shown = weekly.find((e) => e.id === weekly[0].id && Date.parse(e.start_time) > Date.now())!;
    const subject = { ...replyKey(shown, viewer.timeZone), target };
    await backend.setReply(viewer, shown, "yes");
    const read = async () => (await backend.event(viewer, groupId, shown.id, shown.start_time))!;
    const before = await read();
    expect(await backend.changeCancelled(viewer, "cancel", subject)).toEqual({ ok: true });
    const during = await read();
    expect(dateState(during.event, during.event.start_time)).toBe(target === "date" ? "date_cancelled" : "event_cancelled");
    expect(during.replies).toMatchObject({ going: (before.replies as { going: number }).going });
    expect((await backend.setReply(viewer, shown, "no")).ok).toBe(false);
    expect((await backend.saveEvent(viewer, groupId, shown.id, { title: "New" })).ok).toBe(target === "date");
    expect(await backend.cancelledEvents(viewer, groupId)).toMatchObject([{ event_id: shown.id, is_every_date: target === "series" }]);
    expect(await backend.changeCancelled(viewer, "restore", subject)).toEqual({ ok: true });
    const after = await read();
    expect(dateState(after.event, after.event.start_time)).toBe("on");
    expect(after.replies).toMatchObject({ mine: "yes" });
    expect(await backend.cancelledEvents(viewer, groupId)).toEqual([]);
  });
});
