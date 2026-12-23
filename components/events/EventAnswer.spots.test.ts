// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, stubRsvpClient, unmountControls, writeSaved, type RsvpClientStub, type WriteResult } from "./rsvpControlTestHelpers";
import type { AnswerCounts, HeadCountSettings } from "@/lib/events/headCounts";
import type { EventQuestion } from "@/lib/events/questions";
import {
  FULL_HELP,
  HOST_ONLY_LINE,
  LATE_ANSWER,
  LOWER_ONLY_HELP,
  MOVED_IN,
  NO_DATE_SPOTS,
  type DateSpots,
  type PositionRow,
} from "@/lib/events/spots";
import type { RsvpStatus } from "@/lib/types";

let stub: RsvpClientStub;
let answer: () => WriteResult;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace: vi.fn() }) }));

const { EventAnswer } = await import("./EventAnswer");
const { RSVP_SAVE_FAILED } = await import("./useRsvp");

const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null });
const HENRY = person("me", "Henry");
const SAM = person("s", "Sam");
const ASKS: HeadCountSettings = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };
const COUNTS: AnswerCounts = { others_adults: 1, others_kids: 0, childcare_kids: 1 };
const MEAL: EventQuestion = { id: "meal", kind: "choice", prompt: "Meal", is_required: false, choices: [{ id: "chi", label: "Chicken" }] };
const LIMITED: DateSpots = { ...NO_DATE_SPOTS, limited: true, left: 0 };
const CLOSED: DateSpots = { ...NO_DATE_SPOTS, replyBy: "Friday, October 31 at 5:00 PM", closed: true };
const place = (profile_id: string, first_name: string, position: number): PositionRow => ({
  event_id: "event-1",
  occurrence_date: "2031-11-02",
  profile_id,
  first_name,
  position,
  from_series: false,
});

type Props = Partial<Parameters<typeof EventAnswer>[0]>;
const block = (statuses: Record<string, RsvpStatus | null>, over: Props = {}) =>
  createElement(EventAnswer, {
    eventId: "event-1",
    occurrenceDate: "2031-11-02",
    userId: "me",
    people: [HENRY, SAM],
    statuses,
    kidIds: ["s"],
    ...over,
  });

beforeEach(() => {
  answer = writeSaved;
  stub = stubRsvpClient(() => answer());
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await unmountControls();
  refresh.mockClear();
  vi.restoreAllMocks();
});

describe("EventAnswer on a date with a spot limit", () => {
  it("says the date is full and how to join its list", async () => {
    const view = await mountControl(block({}, { spots: LIMITED }));
    expect(view.facts()).toEqual(["Full"]);
    expect(view.place()).toEqual([FULL_HELP]);
  });

  it("shows the member's place and their household's, and nobody waiting under Going", async () => {
    const spots = { ...LIMITED, positions: [place("s", "Sam", 2), place("me", "Henry", 1)] };
    const view = await mountControl(block({ me: "yes", s: "yes" }, { spots, waitingIds: ["me", "s"] }));
    expect(view.text()).toContain("You're number 1 on the waiting list.");
    expect(view.place()).toEqual(["Sam is number 2 on the waiting list."]);
    expect(view.summary()).toEqual([]);
    await view.click("Change answer");
    expect(view.place()).toEqual(["You're number 1 on the waiting list.", "Sam is number 2 on the waiting list."]);
    expect(view.pressed()).toEqual(["Going"]);
  });

  it("keeps the household's spots beside a kid who waits", async () => {
    const spots = { ...LIMITED, positions: [place("s", "Sam", 1)] };
    const view = await mountControl(block({ me: "yes", s: "yes" }, { spots, waitingIds: ["s"] }));
    expect(view.text()).toContain(MOVED_IN);
    expect(view.place()).toEqual(["Sam is number 1 on the waiting list."]);
    expect(view.summary()).toEqual(["Going: You"]);
  });

  describe("while the page is read again after a save", () => {
    let finish: () => void;
    // A transition lasts until the promise its callback returns is settled.
    const holdRefresh = () =>
      refresh.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );

    it("doesn't say someone who joined the list is going", async () => {
      holdRefresh();
      const view = await mountControl(block({}, { spots: LIMITED }));
      await view.click("Going");
      expect(stub.writes).toHaveLength(1);
      expect(view.summary()).toEqual([]);
      expect(view.text()).not.toContain(MOVED_IN);

      await view.rerender(
        block({ me: "yes" }, { spots: { ...LIMITED, positions: [place("me", "Henry", 1)] }, waitingIds: ["me"] }),
      );
      await act(async () => finish());
      expect(view.summary()).toEqual([]);
      expect(view.text()).toContain("You're number 1 on the waiting list.");
    });

    it("then shows the childcare that was kept, the same as before the save", async () => {
      holdRefresh();
      const people = [HENRY, SAM, person("k", "Kim")];
      const given = { people, kidIds: ["s", "k"], settings: ASKS, counts: COUNTS, spots: LIMITED };
      const view = await mountControl(block({ me: "yes", s: "yes" }, given));
      await view.click("Change answer");
      await view.click("Kim Mockingham");
      await view.click("Going");
      await view.click("Increase How many kids?");
      await view.click("Save");
      expect(stub.writes[0].args).toMatchObject({ _profile_ids: ["me", "k"], _childcare_kids: 2 });

      const spots = { ...LIMITED, positions: [place("k", "Kim", 1)] };
      await view.rerender(block({ me: "yes", s: "yes", k: "yes" }, { ...given, spots, waitingIds: ["k"], counts: { ...COUNTS } }));
      await act(async () => finish());
      expect(view.summary()).toEqual(["Going: You and Sam", "Others coming: 1 adult", "Childcare: 1 kid"]);
      await view.click("Change answer");
      expect(view.numbers()).toEqual([1, 0, 1]);
    });
  });

  it("never says a member whose place couldn't be read is going", async () => {
    const view = await mountControl(block({ me: "yes" }, { spots: { ...LIMITED, left: null }, waitingIds: ["me"] }));
    expect(view.text()).not.toContain("going");
    expect(view.text()).not.toContain("Going");
  });

  it("shows the spots left when a rise in others is refused, and puts the answer back", async () => {
    answer = () => ({ data: null, error: { message: "full", code: "SP001", details: "1" } });
    const view = await mountControl(block({ me: "yes" }, { spots: { ...LIMITED, left: 1 }, settings: ASKS, counts: COUNTS }));
    await view.click("Change answer");
    await view.click("Increase Adults");
    await view.click("Increase Adults");
    await view.click("Save");
    expect(view.alerts()).toEqual(["Only 1 spot is left."]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the usual line for any other failure", async () => {
    answer = () => ({ data: null, error: { message: "timeout" } });
    const view = await mountControl(block({}, { spots: LIMITED }));
    await view.click("Going");
    expect(view.alerts()).toEqual([RSVP_SAVE_FAILED]);
  });
});

describe("EventAnswer after the reply-by date", () => {
  const closedLine = `Replies closed on ${CLOSED.replyBy}. You can still change to Can't go or lower your numbers.`;

  it("says until when an open date takes replies", async () => {
    const view = await mountControl(block({}, { spots: { ...CLOSED, closed: false } }));
    expect(view.facts()).toEqual([`Reply by ${CLOSED.replyBy}`]);
    expect(view.off()).toEqual([]);
  });

  it("leaves only Can't go to a member with no answer", async () => {
    const view = await mountControl(block({}, { spots: CLOSED }));
    expect(view.facts()).toEqual([closedLine]);
    expect(view.off()).toEqual(["Going", "Maybe"]);
    await view.click("Can't go");
    expect(stub.writes[0].args).toMatchObject({ _profile_ids: ["me"], _status: "no" });
  });

  it("lets a member on Going lower the counts and never raise them", async () => {
    const view = await mountControl(block({ me: "yes", s: "yes" }, { spots: CLOSED, settings: ASKS, counts: COUNTS }));
    await view.click("Change answer");
    expect(view.off()).toEqual(["Maybe"]);
    expect(view.text().split(LOWER_ONLY_HELP)).toHaveLength(2);
    await view.click("Increase Adults");
    await view.click("Increase Kids");
    await view.click("Increase How many kids?");
    expect(view.numbers()).toEqual([1, 0, 1]);
    expect(view.alerts()).toEqual([]);
    await view.click("Decrease Adults");
    await view.click("No");
    await view.click("Save");
    expect(stub.writes[0].args).toMatchObject({ _status: "yes", _others_adults: 0, _others_kids: 0, _childcare_kids: 0 });
  });

  it("turns childcare's Yes off when none is saved", async () => {
    const view = await mountControl(block({ me: "yes" }, { spots: CLOSED, settings: ASKS, counts: { ...COUNTS, childcare_kids: 0 } }));
    await view.click("Change answer");
    expect(view.off()).toEqual(["Maybe", "Yes"]);
  });

  it("saves a household's same answer again with the member's own choices alone", async () => {
    const asks = { questions: [MEAL], foodNeeds: true };
    const view = await mountControl(block({ me: "yes", s: "yes" }, { spots: CLOSED, asks }));
    await view.click("Change answer");
    await view.click("Sam Mockingham");
    expect(view.text()).not.toContain("Food needs or allergies: Sam");
    await view.click("Chicken");
    await view.click("Save");
    expect(stub.writes[0].args).toMatchObject({
      _profile_ids: ["me", "s"],
      _status: "yes",
      _people: [{ profile_id: "me", choices: [{ question_id: "meal", choice_id: "chi" }] }],
    });
  });

  it("clears an answer for someone else in the household", async () => {
    const view = await mountControl(block({ me: null, s: "yes" }, { spots: CLOSED }));
    await view.click("You");
    await view.click("Sam Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([
      { fn: "rsvp_set_for", args: { _event_id: "event-1", _occurrence_date: "2031-11-02", _profile_ids: ["s"] } },
    ]);
  });

  it("shows the database's refusal when the date closed since the page was read", async () => {
    answer = () => ({ data: null, error: { message: "closed", code: "RC001" } });
    const view = await mountControl(block({}));
    await view.click("Going");
    expect(view.alerts()).toEqual([LATE_ANSWER]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("EventAnswer for a host after the reply-by date", () => {
  const spots = { ...CLOSED, isHost: true };

  it("saves Going for the host alone when others are chosen, and says so", async () => {
    const view = await mountControl(block({}, { spots }));
    expect(view.off()).toEqual([]);
    expect(view.text()).not.toContain(HOST_ONLY_LINE);
    await view.click("Sam Mockingham");
    expect(view.text()).toContain(HOST_ONLY_LINE);
    await view.click("Going");
    expect(stub.writes[0].args).toMatchObject({ _profile_ids: ["me"], _status: "yes" });
    expect(view.summary()).toEqual(["Going: You"]);
  });

  it("still saves Can't go for everyone chosen", async () => {
    const view = await mountControl(block({}, { spots }));
    await view.click("Sam Mockingham");
    await view.click("Can't go");
    expect(stub.writes[0].args).toMatchObject({ _profile_ids: ["me", "s"], _status: "no" });
  });

  it("turns Going and Maybe off when the host isn't chosen, an answer already picked too", async () => {
    const view = await mountControl(block({}, { spots, settings: ASKS }));
    await view.click("Going");
    await view.click("Sam Mockingham");
    await view.click("You");
    expect(view.off()).toEqual(["Going", "Maybe"]);
    expect(view.pressed()).toEqual([]);
    expect(view.labels()).not.toContain("Save");
  });

  it("doesn't cap the host's own counts", async () => {
    const view = await mountControl(block({ me: "yes" }, { spots, settings: ASKS, counts: COUNTS }));
    await view.click("Change answer");
    expect(view.text()).not.toContain(LOWER_ONLY_HELP);
    await view.click("Increase Adults");
    await view.click("Save");
    expect(stub.writes[0].args).toMatchObject({ _profile_ids: ["me"], _others_adults: 2 });
  });
});
