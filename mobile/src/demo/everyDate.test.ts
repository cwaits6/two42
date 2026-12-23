import type { Backend, EventDetail } from "@/data/backend";
import type { Event, ReplySummary, Viewer } from "@/data/types";
import { NO_COUNTS } from "@/shared/headCounts";

import { createDemoBackend } from "./backend";
import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";

const CLASS = "e0000000-0000-0000-0000-000000000002";
const LUNCH = "e0000000-0000-0000-0000-00000000000e";
const groupId = DEMO_GROUPS[1].id;
const chloe = DEMO_PEOPLE.find((p) => p.first_name === "Chloe" && p.last_name === "Mockingham")!.id;

async function signedIn() {
  const backend = createDemoBackend();
  await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: "password123" });
  return { backend, viewer: (await backend.viewer())! };
}
const datesOf = async (backend: Backend, viewer: Viewer, id: string) => (await backend.upcomingEvents(viewer, groupId)).filter((e) => e.id === id);
const open = async (backend: Backend, viewer: Viewer, date: Event) => {
  const read = (await backend.event(viewer, groupId, date.id, date.start_time)) as EventDetail & { replies: ReplySummary };
  return { event: read.event, replies: read.replies };
};
const details = { _note: "Bringing pie", _short_answers: [], _people: [{ profile_id: "", food_needs: "No nuts", choices: [] }] };

describe("the demo's answers for every date", () => {
  it("fill each date for the people chosen, and one date can still differ", async () => {
    const { backend, viewer } = await signedIn();
    const [first, second] = await datesOf(backend, viewer, CLASS);
    expect(await backend.setEveryDate(viewer, first, [viewer.userId, chloe], "yes")).toEqual({ ok: true, refused: [] });
    await backend.setReply(viewer, first, "no");
    const [changed, other] = [await open(backend, viewer, first), await open(backend, viewer, second)];
    expect(changed.replies).toMatchObject({ mine: "no", fromSeriesIds: [chloe] });
    expect(other.replies).toMatchObject({ mine: "yes", going: 2, everyDate: { statuses: { [viewer.userId]: "yes", [chloe]: "yes" } } });
    expect(new Set(other.replies.fromSeriesIds)).toEqual(new Set([viewer.userId, chloe]));

    await backend.setReply(viewer, changed.event, null);
    expect((await open(backend, viewer, first)).replies).toMatchObject({ mine: "yes" });
    await backend.setReply(viewer, second, null);
    expect((await open(backend, viewer, second)).replies).toMatchObject({ mine: "yes" });
  });

  it("clear for the people chosen alone, and leave a date's own answer", async () => {
    const { backend, viewer } = await signedIn();
    const [first, second] = await datesOf(backend, viewer, CLASS);
    await backend.setEveryDate(viewer, first, [viewer.userId, chloe], "yes");
    await backend.setReply(viewer, first, "no");
    await backend.setEveryDate(viewer, first, [viewer.userId], null);
    expect((await open(backend, viewer, first)).replies.mine).toBe("no");
    expect((await open(backend, viewer, second)).replies).toMatchObject({ mine: null, going: 1, everyDate: { statuses: { [chloe]: "yes" } } });
    expect((await backend.everyDateAnswers(viewer, [first])).answers).toEqual([
      { event_id: CLASS, profile_id: chloe, first_name: "Chloe", status: "yes" },
    ]);
  });

  it("carry the note, food needs and counts to each date, and drop them when cleared", async () => {
    const { backend, viewer } = await signedIn();
    const [first] = await datesOf(backend, viewer, LUNCH);
    expect((await backend.everyDateAnswers(viewer, [first])).askingIds).toEqual([LUNCH]);
    const form = { counts: { ...NO_COUNTS, others_adults: 2 }, details: { ...details, _people: [{ ...details._people[0], profile_id: viewer.userId }] } };
    await backend.setEveryDate(viewer, first, [viewer.userId], "yes", form);
    const { replies } = await open(backend, viewer, first);
    expect(replies.headCounts?.own).toMatchObject({ others_adults: 2 });
    expect(replies.details?.own).toMatchObject({ note: "Bringing pie", foodNeeds: "No nuts" });
    expect(replies.everyDate).toMatchObject({ counts: { others_adults: 2 }, details: { note: "Bringing pie" } });
    await backend.setEveryDate(viewer, first, [viewer.userId], null);
    const cleared = (await open(backend, viewer, first)).replies;
    expect(cleared.mine).toBeNull();
    expect(cleared.headCounts?.own).toEqual(NO_COUNTS);
    expect(cleared.details?.own.note).toBe("");
    expect(cleared.everyDate?.counts).toEqual(NO_COUNTS);
  });

  it("refuse someone outside the household, and an event with one date", async () => {
    const { backend, viewer } = await signedIn();
    const [first] = await datesOf(backend, viewer, CLASS);
    expect(await backend.setEveryDate(viewer, first, ["someone-else"], "yes")).toMatchObject({ ok: false });
    const once = (await backend.upcomingEvents(viewer, groupId)).find((e) => !e.recurrence_frequency && !e.series_id)!;
    expect(await backend.setEveryDate(viewer, once, [viewer.userId], "yes")).toMatchObject({ ok: false });
    expect((await open(backend, viewer, once)).replies.everyDate).toBeUndefined();
  });
});
