// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, stubRsvpClient, unmountControls, writeFailed, writeSaved, type RsvpClientStub, type WriteResult } from "./rsvpControlTestHelpers";
import type { EveryDateProps } from "./EventAnswer";
import { NO_DETAILS } from "@/lib/events/answerDetails";
import { NO_COUNTS, NO_HEAD_COUNT_SETTINGS, type HeadCountSettings } from "@/lib/events/headCounts";
import type { HeldStatuses } from "@/lib/events/householdReply";
import type { EventQuestion } from "@/lib/events/questions";
import { CANCELLED_ANSWER } from "@/lib/events/cancelled";
import { NO_DATE_SPOTS } from "@/lib/events/spots";

let stub: RsvpClientStub;
let answer: () => WriteResult;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));

const { EventAnswer } = await import("./EventAnswer");

const GOING = "Going to every date";
const CANT_GO = "Can't go to every date";
const HINT = "Choose who this reply is for.";
const SAVE = "Save for every date";
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null });
const HENRY = person("me", "Henry");
const CHLOE = person("c", "Chloe");
const COUNTS: HeadCountSettings = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };
const RIDE: EventQuestion = { id: "ride", kind: "short_answer", prompt: "Need a ride?", is_required: false, choices: [] };

type Props = Partial<Parameters<typeof EventAnswer>[0]>;
const every = (statuses: HeldStatuses = {}, over: Partial<EveryDateProps> = {}): EveryDateProps => ({
  statuses,
  counts: NO_COUNTS,
  details: NO_DETAILS,
  prefill: null,
  goingPicked: false,
  timeZone: "America/New_York",
  ...over,
});
const block = (everyDate: EveryDateProps | null, over: Props = {}) =>
  createElement(EventAnswer, {
    eventId: "e",
    occurrenceDate: "2031-11-02",
    userId: "me",
    people: [CHLOE, HENRY],
    statuses: {},
    everyDate,
    ...over,
  });
const open = (everyDate: EveryDateProps | null, over?: Props) => mountControl(block(everyDate, over));
const saved = (ids: string[], status?: string, args: object = {}) => ({
  fn: "rsvp_set_every_date",
  args: { _event_id: "e", _profile_ids: ids, ...(status ? { _status: status } : {}), ...args },
});
const words = (ids: string[], over: object = {}) => ({
  _saves_words: true,
  _note: "",
  _short_answers: [],
  _people: ids.map((id) => ({ profile_id: id, choices: [] })),
  ...over,
});

beforeEach(() => {
  answer = writeSaved;
  stub = stubRsvpClient(() => answer());
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await unmountControls();
  replace.mockClear();
  refresh.mockClear();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("the choice for every date on the event's page", () => {
  it("shows only on a repeating event", async () => {
    expect((await open(null)).labels()).not.toContain(GOING);
    expect((await open(every())).labels()).toEqual(expect.arrayContaining([GOING, CANT_GO]));
  });

  it("opens with only the member chosen, and saves one tap for everyone chosen", async () => {
    const view = await open(every({ c: "yes" }));
    expect(view.chosen()).toEqual(["You"]);
    expect(view.pressed()).toEqual([]);
    await view.click("Chloe Mockingham");
    await view.click(GOING);
    expect(stub.writes).toEqual([saved(["me", "c"], "yes")]);
    expect(view.pressed()).toEqual([GOING]);
    expect(view.everyDate()).toEqual(["Going to every date: You and Chloe"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows as selected only when everyone chosen has it", async () => {
    const view = await open(every({ me: "yes", c: "no" }));
    expect(view.pressed()).toEqual([GOING]);
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual([]);
    await view.click(CANT_GO);
    expect(stub.writes).toEqual([saved(["me", "c"], "no")]);
    expect(view.everyDate()).toEqual(["Can't go to every date: You and Chloe"]);
  });

  it("clears it at once for the people chosen, and tells a screen reader it will", async () => {
    const view = await open(every({ me: "yes", c: "yes" }));
    const selected = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === GOING)!;
    expect(document.getElementById(selected.getAttribute("aria-describedby")!)?.textContent).toBe("Selected. Select again to clear.");
    await view.click(GOING);
    expect(stub.writes).toEqual([saved(["me"])]);
    expect(view.everyDate()).toEqual(["Going to every date: Chloe"]);
  });

  it("is off with nobody chosen, and says why", async () => {
    const view = await open(every());
    await view.click("You");
    expect(view.off()).toEqual(expect.arrayContaining([GOING, CANT_GO]));
    expect(document.querySelector('[data-testid="every-date"]')?.textContent).toContain(HINT);
  });

  it("goes back to what it showed when the save fails", async () => {
    answer = writeFailed;
    const view = await open(every({ me: "no" }));
    await view.click(GOING);
    expect(view.pressed()).toEqual([CANT_GO]);
    expect(view.alerts()).toEqual(["Couldn't save your reply. Try again."]);
  });

  it("says the event was cancelled since the page was read, and reads it again", async () => {
    answer = () => ({ error: { code: "EC001", message: "refused" } }) as WriteResult;
    const view = await open(every({ me: "no" }));
    await view.click(GOING);
    expect(view.pressed()).toEqual([CANT_GO]);
    expect(view.alerts()).toEqual([CANCELLED_ANSWER]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps one chooser, over the choice while the date's answer is folded", async () => {
    const view = await open(every({ me: "yes" }), { statuses: { me: "yes" }, fromSeriesIds: ["me"] });
    expect(view.labels()).toEqual(["Change answer", "You", "Chloe Mockingham", GOING, CANT_GO]);
    await view.click("Change answer");
    expect(view.people()).toEqual(["You", "Chloe Mockingham"]);
  });
});

describe("the fields for every date", () => {
  const asks = { questions: [RIDE], foodNeeds: false };

  it("open under Going for an optional question or others coming, and save nothing until Save", async () => {
    for (const over of [{ asks }, { settings: COUNTS }]) {
      const view = await open(every(), over);
      await view.click(GOING);
      expect(view.labels()).toContain(SAVE);
      expect(view.text()).toContain("Your note, answers and counts apply to every date. You can change one date later.");
      await view.click(GOING);
      expect(view.labels()).not.toContain(SAVE);
      expect(view.pressed()).toEqual([]);
      await unmountControls();
    }
    expect(stub.writes).toEqual([]);
  });

  it("stay away when the event only counts heads, or for Can't go", async () => {
    const view = await open(every(), { settings: { ...NO_HEAD_COUNT_SETTINGS, ask_head_counts: true } });
    await view.click(GOING);
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
    await unmountControls();
    await (await open(every(), { asks })).click(CANT_GO);
    expect(stub.writes[1]).toEqual(saved(["me"], "no"));
  });

  it("start from what was saved for every date, and send it for everyone chosen", async () => {
    const view = await open(
      every({}, { counts: { others_adults: 1, others_kids: 1, childcare_kids: 0 }, details: { ...NO_DETAILS, note: "Early", shortAnswers: { ride: "Yes" } } }),
      { asks, settings: COUNTS },
    );
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click(GOING);
    expect(view.fields()).toMatchObject({ "Note to the hosts": "Early", "Need a ride?": "Yes" });
    expect(view.numbers().slice(0, 2)).toEqual([1, 1]);
    await view.type("Note to the hosts", "Late");
    await view.click(SAVE);
    expect(stub.writes).toEqual([
      saved(["c"], "yes", {
        ...words(["c"], { _note: "Late", _short_answers: [{ question_id: "ride", answer: "Yes" }] }),
        _others_adults: 1,
        _others_kids: 1,
        _childcare_kids: 0,
        _others_choices: [],
      }),
    ]);
    expect(view.labels()).not.toContain(SAVE);
    expect(view.everyDate()).toEqual(["Going to every date: Chloe"]);
  });

  it("hold back a save with a required question empty", async () => {
    const view = await open(every(), { asks: { ...asks, questions: [{ ...RIDE, is_required: true }] } });
    await view.click(GOING);
    await view.click(SAVE);
    expect(stub.writes).toEqual([]);
    expect(view.text()).toContain("Answer every required question.");
    expect(document.activeElement?.id).toBe("answer-ride");
  });

  it("keep the picks and show the line when the database refuses more kids than are coming", async () => {
    answer = () => ({ data: null, error: { message: "", code: "HC002" } });
    const view = await open(every(), { settings: COUNTS });
    await view.click(GOING);
    await view.click(SAVE);
    expect(view.alerts()).toEqual(["Enter no more kids than are coming."]);
    expect(view.labels()).toContain(SAVE);
    expect(view.everyDate()).toEqual([]);
  });

  it("are the only fields open", async () => {
    const view = await open(every(), { asks });
    await view.click("Going");
    expect(view.labels()).toContain("Save");
    await view.click(GOING);
    expect(view.labels()).toContain(SAVE);
    expect(view.labels()).not.toContain("Save");
    await view.click("Going");
    expect(view.labels()).toContain("Save");
    expect(view.labels()).not.toContain(SAVE);
    expect(stub.writes).toEqual([]);
  });

  it("open from List with only the member chosen, and a save drops the address that opened them", async () => {
    window.history.replaceState(null, "", "/g/b/calendar/e?answer=every");
    const view = await open(every({}, { goingPicked: true }), { asks });
    expect(view.chosen()).toEqual(["You"]);
    expect(view.pressed()).toEqual([GOING]);
    await view.click(SAVE);
    expect(stub.writes).toEqual([saved(["me"], "yes", words(["me"], { _short_answers: [{ question_id: "ride", answer: "" }] }))]);
    expect(replace).toHaveBeenCalledWith("/g/b/calendar/e", { scroll: false });
  });

  it("name each date that keeps its counts, by its own day", async () => {
    answer = () => ({
      data: [
        { occurrence_date: "2031-11-02", starts_at: "2031-11-03T01:00:00Z", spots_left: 1 },
        { occurrence_date: "2031-11-09", starts_at: "2031-11-10T01:00:00Z", spots_left: 0 },
      ],
      error: null,
    });
    const view = await open(every(), { settings: COUNTS });
    await view.click(GOING);
    await view.click(SAVE);
    expect(view.everyDate()).toEqual([
      "Only 1 spot is left on Sun, Nov 2. That date keeps your earlier others coming.",
      "No spots are left on Sun, Nov 9. That date keeps your earlier others coming.",
      "Going to every date: You",
    ]);
  });
});

describe("one date of an event answered for every date", () => {
  const FROM = "From your answer for every date";

  it("says where its answer comes from, and does nothing when that answer is tapped", async () => {
    const view = await open(every({ me: "yes" }), { statuses: { me: "yes" }, fromSeriesIds: ["me"] });
    expect(view.place()).toEqual([FROM]);
    await view.click("Change answer");
    await view.click("Going");
    expect(stub.writes).toEqual([]);
    expect(view.pressed()).toEqual(["Going", GOING]);
  });

  it("goes back to it at once when its own answer is cleared", async () => {
    const view = await open(every({ me: "yes" }), { statuses: { me: "no" } });
    await view.click("Change answer");
    await view.click("Can't go");
    expect(stub.writes).toEqual([
      { fn: "rsvp_set_for", args: { _event_id: "e", _occurrence_date: "2031-11-02", _profile_ids: ["me"] } },
    ]);
    expect(view.summary()).toEqual(["Going: You"]);
  });

  it("puts the note on the line of someone of the household who waits", async () => {
    const chloe = { event_id: "e", occurrence_date: "2031-11-02", profile_id: "c", first_name: "Chloe", position: 1, from_series: true };
    const view = await open(every({ me: "yes", c: "yes" }), {
      statuses: { me: "yes", c: "yes" },
      fromSeriesIds: ["me", "c"],
      waitingIds: ["c"],
      spots: { ...NO_DATE_SPOTS, limited: true, left: 0, positions: [chloe] },
    });
    expect(view.place()).toEqual([`${FROM}. Chloe is number 1 on the waiting list.`]);
  });

  it("puts it with the member's own number", async () => {
    const mine = { event_id: "e", occurrence_date: "2031-11-02", profile_id: "me", first_name: "Henry", position: 1, from_series: true };
    const view = await open(every({ me: "yes" }), {
      statuses: { me: "yes" },
      fromSeriesIds: ["me"],
      waitingIds: ["me"],
      spots: { ...NO_DATE_SPOTS, limited: true, left: 0, positions: [mine] },
    });
    expect(view.text()).toContain(`${FROM}. You're number 1 on the waiting list.`);
  });
});
