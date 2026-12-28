import type { Event } from "@/data/types";
import { replyKey } from "@/shared/replies";

import { createDemoBackend } from "./backend";
import { SEED_PASSWORD } from "./seedPeople";

const CANOE = "e0000000-0000-0000-0000-00000000000c";
const GAME_NIGHT = "e0000000-0000-0000-0000-000000000010";
const HENRY = "henry.mockingham@example.test";
const ZOE = "zoe.dummyfield@example.test";
const tell = (note: string | null) => ({ note, requestId: "r1" });

async function demo() {
  const backend = createDemoBackend();
  const as = async (email: string) => {
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return (await backend.viewer())!;
  };
  return { backend, as };
}

describe("telling people in the demo", () => {
  it("asks only when the time or the place changes and someone else is coming", async () => {
    const { backend, as } = await demo();
    const zoe = await as(ZOE);
    const group = (await backend.memberships(zoe)).find((g) => g.isLeader)!;
    const canoe = (await backend.eventForEdit(zoe, group.groupId, CANOE))!;
    const change = (over: Partial<Event>) => backend.checkTell(zoe, { action: "change", eventId: CANOE, change: over });
    expect(await change({ location: "North landing" })).toBe("ask");
    expect(await change({ title: "Canoe day", location: canoe.location })).toBe("none");
    const added = await backend.addEvent(zoe, group, { title: "Walk", group_id: group.groupId, start_time: "2099-03-05T00:00:00.000Z" } as never, [], true);
    expect(await backend.checkTell(zoe, { action: "cancel", eventId: (added as { id: string }).id })).toBe("nobody");
  });

  it("keeps the note for the people who were told, and not for the host who wrote it", async () => {
    const { backend, as } = await demo();
    const zoe = await as(ZOE);
    const group = (await backend.memberships(zoe)).find((g) => g.isLeader)!;
    const read = async () => (await backend.event(zoe, group.groupId, CANOE, null))!.event;
    const key = replyKey(await read(), zoe.timeZone);
    const question = { action: "change", eventId: CANOE, change: { location: "North landing" } } as const;
    expect(await backend.actAndTell(zoe, question, tell("Park by the pier."), "Failed.")).toEqual({ ok: true, missed: false });
    expect((await read()).location).toBe("North landing");
    const written = async (viewer: typeof zoe) => (await backend.hostNotes(viewer, key, false)).filter((n) => n.first_name === "Zoe").map((n) => n.note);
    expect(await written(zoe)).toEqual([]);
    expect(await written(await as("isaac.seedly@example.test"))).toEqual(["Park by the pier."]);
  });

  it("cancels, edits and deletes one date of a repeating event", async () => {
    const { backend, as } = await demo();
    const zoe = await as(ZOE);
    const group = (await backend.memberships(zoe)).find((g) => g.isLeader)!;
    // While the class meets, its date is still upcoming but nobody is told about it.
    const dates = () =>
      backend.upcomingEvents(zoe, group.groupId).then((all) => all.filter((e) => e.title === "Sunday Class" && Date.parse(e.start_time) > Date.now()));
    const [first, second, third] = await dates();
    const of = (event: Event) => ({ eventId: first.id, date: replyKey(event, zoe.timeZone).date });
    await backend.setReply(zoe, first, "yes");
    expect(await backend.checkTell(zoe, { action: "cancel", ...of(first) })).toBe("nobody");
    expect(await backend.actAndTell(zoe, { action: "cancel", ...of(first) }, tell(null), "Failed.")).toMatchObject({ ok: true });
    expect(await backend.actAndTell(zoe, { action: "change", ...of(second), change: { location: "Library" } }, tell(null), "Failed.")).toMatchObject({ ok: true });
    expect(await backend.actAndTell(zoe, { action: "delete", ...of(third) }, tell(null), "Failed.")).toMatchObject({ ok: true });
    const after = await dates();
    expect(after[0].date_cancelled_at).toBeTruthy();
    expect(after[1].location).toBe("Library");
    expect(after.some((e) => e.start_time === third.start_time)).toBe(false);
  });

  it("leaves out a date a whole-series change or restore leaves as it is", async () => {
    const { backend, as } = await demo();
    const zoe = await as(ZOE);
    const group = (await backend.memberships(zoe)).find((g) => g.isLeader)!;
    const dates = () => backend.upcomingEvents(zoe, group.groupId).then((all) => all.filter((e) => e.title === "Sunday Class"));
    const [first, second] = await dates();
    const eventId = first.id;
    const date = replyKey(second, zoe.timeZone).date;
    const isaac = await as("isaac.seedly@example.test");
    await backend.setReply(isaac, second, "yes");
    await as(ZOE);
    const every = { action: "change", eventId, change: { location: "Park" } } as const;
    expect(await backend.checkTell(zoe, every)).toBe("ask");
    await backend.actAndTell(zoe, { action: "change", eventId, date, change: { location: "Library" } }, tell(null), "Failed.");
    expect(await backend.checkTell(zoe, every)).toBe("nobody");
    await backend.actAndTell(zoe, { action: "cancel", eventId, date }, tell(null), "Failed.");
    await backend.actAndTell(zoe, { action: "cancel", eventId }, tell(null), "Failed.");
    expect(await backend.checkTell(zoe, { action: "restore", eventId })).toBe("nobody");
    expect(await backend.checkTell(zoe, { action: "restore", eventId, date })).toBe("ask");
  });

  it("refuses someone who is not a host", async () => {
    const { backend, as } = await demo();
    const henry = await as(HENRY);
    expect(await backend.actAndTell(henry, { action: "delete", eventId: CANOE }, tell("Hi"), "Failed.")).toEqual({ ok: false, message: "Failed." });
  });

  it("starts with a note on the cancelled event", async () => {
    const { backend, as } = await demo();
    const henry = await as(HENRY);
    const [group] = await backend.memberships(henry);
    const { event } = (await backend.event(henry, group.groupId, GAME_NIGHT, null))!;
    expect(await backend.hostNotes(henry, replyKey(event, henry.timeZone), false)).toHaveLength(1);
  });
});
