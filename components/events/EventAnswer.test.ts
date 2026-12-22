// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountControl,
  stubRsvpClient,
  unmountControls,
  writeFailed,
  writeSaved,
  type RsvpClientStub,
  type WriteResult,
} from "./rsvpControlTestHelpers";
import type { AnswerCounts, HeadCountSettings } from "@/lib/events/headCounts";
import type { RsvpStatus } from "@/lib/types";

let stub: RsvpClientStub;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { EventAnswer } = await import("./EventAnswer");
const { RSVP_SAVE_FAILED } = await import("./useRsvp");

const HINT = "Choose who this reply is for.";
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null });
const HENRY = person("me", "Henry");
const CHLOE = person("c", "Chloe");
const SAM = person("s", "Sam");

type Statuses = Record<string, RsvpStatus | null>;
const block = (statuses: Statuses, people = [CHLOE, HENRY]) =>
  createElement(EventAnswer, { eventId: "event-1", occurrenceDate: "2031-11-02", userId: "me", people, statuses });
const open = (statuses: Statuses, people?: (typeof HENRY)[]) => mountControl(block(statuses, people));
const saved = (ids: string[], status?: RsvpStatus) => ({
  fn: "rsvp_set_for",
  args: {
    _event_id: "event-1",
    _occurrence_date: "2031-11-02",
    _profile_ids: ids,
    ...(status ? { _status: status } : {}),
  },
});

beforeEach(() => {
  stub = stubRsvpClient(writeSaved);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await unmountControls();
  refresh.mockClear();
  vi.restoreAllMocks();
});

describe("EventAnswer when the page opens", () => {
  it("offers the household by full name, the member first, with only the member chosen", async () => {
    const view = await open({}, [SAM, HENRY, CHLOE]);
    expect(view.text()).toContain("Who is this reply for?");
    expect(view.people()).toEqual(["You", "Chloe Mockingham", "Sam Mockingham"]);
    expect(view.chosen()).toEqual(["You"]);
    expect(view.summary()).toEqual([]);
  });

  it("summarizes a spouse's answer while the member has none", async () => {
    const view = await open({ me: null, c: "yes" });
    expect(view.summary()).toEqual(["Going: Chloe"]);
    expect(view.chosen()).toEqual(["You"]);
    expect(view.pressed()).toEqual([]);
  });

  it("gives each answer its own line", async () => {
    const view = await open({ me: "yes", c: "no" });
    expect(view.summary()).toEqual(["Going: You", "Can't go: Chloe"]);
    expect(view.pressed()).toEqual(["Going"]);
  });
});

describe("EventAnswer for several people", () => {
  it("saves one tap for everyone chosen, and the summary follows without a re-read", async () => {
    const view = await open({});
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"], "yes")]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.summary()).toEqual(["Going: You and Chloe"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows no answer as chosen when theirs differ, and a tap sets it for both", async () => {
    const view = await open({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual([]);
    await view.click("Maybe");
    expect(stub.writes).toEqual([saved(["me", "c"], "maybe")]);
    expect(view.summary()).toEqual(["Maybe: You and Chloe"]);
  });

  it("clears the shown answer for everyone chosen", async () => {
    const view = await open({ me: "yes", c: "yes" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual(["Going"]);
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"])]);
    expect(view.pressed()).toEqual([]);
    expect(view.summary()).toEqual([]);
  });

  it("answers for the spouse alone and leaves the member's answer", async () => {
    const view = await open({ me: "no", c: null });
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["c"], "yes")]);
    expect(view.summary()).toEqual(["Going: Chloe", "Can't go: You"]);
  });

  it("puts back every chosen person's own answer when the save fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await open({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    await view.click("Maybe");
    expect(view.summary()).toEqual(["Going: You", "Can't go: Chloe"]);
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("follows a re-read and keeps who is chosen", async () => {
    const view = await open({ me: null, c: null });
    await view.click("Chloe Mockingham");
    await view.rerender(block({ me: "no", c: "no" }));
    expect(view.chosen()).toEqual(["You", "Chloe Mockingham"]);
    expect(view.pressed()).toEqual(["Can't go"]);
  });

  it("drops someone a re-read no longer offers from the next save", async () => {
    const view = await open({}, [HENRY, CHLOE, SAM]);
    await view.click("Chloe Mockingham");
    await view.rerender(block({}, [HENRY, SAM]));
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
  });

  it("takes no second choice while a save is under way", async () => {
    let land: (result: WriteResult) => void = () => {};
    const held = new Promise<WriteResult>((resolve) => (land = resolve));
    const rpc = vi.fn(() => held);
    stub = { ...stub, client: { rpc } };
    const view = await open({});
    await view.click("Going");
    await view.click("Chloe Mockingham");
    await view.click("Maybe");
    expect(view.chosen()).toEqual(["You"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    land(writeSaved());
  });
});

describe("EventAnswer with nobody chosen", () => {
  it("turns the replies off and says why", async () => {
    const view = await open({ me: "yes" });
    expect(view.text()).not.toContain(HINT);
    await view.click("You");
    expect(view.off()).toEqual(["Going", "Maybe", "Can't go"]);
    expect(view.pressed()).toEqual([]);
    expect(view.text()).toContain(HINT);
    await view.click("Going");
    expect(stub.writes).toEqual([]);
    expect(view.summary()).toEqual(["Going: You"]);
  });
});

describe("EventAnswer with nobody else to choose", () => {
  it("has no chooser and saves the member's own reply", async () => {
    const view = await open({ me: null }, [HENRY]);
    expect(view.people()).toEqual([]);
    expect(view.text()).not.toContain("Who is this reply for?");
    await view.click("Going");
    expect(stub.writes).toEqual([
      { fn: "rsvp_set", args: { _event_id: "event-1", _occurrence_date: "2031-11-02", _status: "yes" } },
    ]);
    expect(view.summary()).toEqual(["Going: You"]);
  });
});

const ASKS: HeadCountSettings = { ask_head_counts: true, allow_others: true, others_limit: 2, ask_childcare: true };
const counts = (others_adults: number, others_kids: number, childcare_kids: number): AnswerCounts => ({
  others_adults,
  others_kids,
  childcare_kids,
});
const NONE = counts(0, 0, 0);

/** The block on an event that asks for something; Sam is Henry and Chloe's kid. */
const asking = (statuses: Statuses, stored = NONE, settings = ASKS, people = [HENRY, CHLOE, SAM]) =>
  createElement(EventAnswer, {
    eventId: "event-1",
    occurrenceDate: "2031-11-02",
    userId: "me",
    people,
    statuses,
    settings,
    counts: stored,
    kidIds: ["s"],
  });
const savedWith = (ids: string[], args: Record<string, number>) => {
  const { fn, args: reply } = saved(ids, "yes");
  return { fn, args: { ...reply, ...args } };
};

describe("EventAnswer on an event that asks for something", () => {
  it("opens the fields on Going and saves only on Save, the answer and its counts together", async () => {
    const view = await mountControl(asking({}));
    expect(view.labels()).not.toContain("Save");
    await view.click("Going");
    expect(stub.writes).toEqual([]);
    expect(view.pressed()).toContain("Going");
    expect(view.text()).toContain("Others coming");
    await view.click("Increase Adults");
    await view.click("Save");
    expect(stub.writes).toEqual([savedWith(["me"], { _others_adults: 1, _others_kids: 0, _childcare_kids: 0 })]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("folds after Save, and Change answer opens it with what was saved", async () => {
    const view = await mountControl(asking({}));
    await view.click("Sam Mockingham");
    await view.click("Going");
    await view.click("Increase Adults");
    await view.click("Yes");
    await view.click("Save");
    expect(view.labels()).toEqual(["Change answer"]);
    expect(view.summary()).toEqual(["Going: You and Sam", "Others coming: 1 adult", "Childcare: 1 kid"]);
    await view.click("Change answer");
    expect(view.numbers()).toEqual([1, 0, 1]);
    expect(view.labels()).toContain("Save");
  });

  it("opens folded for a member who has answered, and open for one who hasn't, with their household's counts", async () => {
    const answered = await mountControl(asking({ me: "yes" }, counts(1, 0, 0)));
    expect(answered.labels()).toEqual(["Change answer"]);
    expect(answered.summary()).toEqual(["Going: You", "Others coming: 1 adult"]);
    const unanswered = await mountControl(asking({ c: "yes" }, counts(1, 1, 0)));
    await unanswered.click("Going");
    expect(unanswered.numbers()).toEqual([1, 1]);
  });

  it("stops at the limit and says so, and stops saying so once a number goes down", async () => {
    const view = await mountControl(asking({}));
    await view.click("Going");
    await view.click("Increase Adults");
    await view.click("Increase Kids");
    expect(view.alerts()).toEqual([]);
    await view.click("Increase Kids");
    expect(view.numbers()).toEqual([1, 1]);
    expect(view.alerts()).toEqual(["You can bring up to 2 others."]);
    await view.click("Decrease Kids");
    expect(view.alerts()).toEqual([]);
  });

  it("does not save childcare for more kids than are coming, until it is lowered", async () => {
    const view = await mountControl(asking({}));
    await view.click("Sam Mockingham");
    await view.click("Going");
    await view.click("Yes");
    await view.click("Increase How many kids?");
    expect(view.alerts()).toEqual(["Enter no more kids than are coming."]);
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    await view.click("Decrease How many kids?");
    await view.click("Save");
    expect(stub.writes).toEqual([savedWith(["me", "s"], { _others_adults: 0, _others_kids: 0, _childcare_kids: 1 })]);
  });

  it("clears the saved answer at once, and drops an unsaved one", async () => {
    const view = await mountControl(asking({ me: "yes" }, counts(1, 0, 0)));
    await view.click("Change answer");
    await view.click("Maybe");
    await view.click("Maybe");
    expect(view.pressed()).toContain("Going");
    expect(stub.writes).toEqual([]);
    await view.click("Going");
    expect(stub.writes).toEqual([{ fn: "rsvp_set_for", args: saved(["me"]).args }]);
    expect(view.pressed()).toEqual([]);
    expect(view.summary()).toEqual([]);
    await view.click("Going");
    expect(view.numbers()).toEqual([0, 0]);
  });

  it("saves Maybe with no counts, and forgets them when nobody is going", async () => {
    const view = await mountControl(asking({ me: "yes" }, counts(1, 0, 0)));
    await view.click("Change answer");
    await view.click("Maybe");
    expect(view.numbers()).toEqual([]);
    await view.click("Save");
    expect(stub.writes).toEqual([saved(["me"], "maybe")]);
    expect(view.summary()).toEqual(["Maybe: You"]);
  });

  it("asks and sends only what the event asks for", async () => {
    const view = await mountControl(asking({}, counts(2, 0, 0), { ...ASKS, allow_others: false }));
    await view.click("Going");
    expect(view.text()).not.toContain("Others coming");
    await view.click("Save");
    expect(stub.writes).toEqual([savedWith(["me"], { _childcare_kids: 0 })]);
  });

  it("shows the refusal the database gives and keeps what was entered", async () => {
    stub = stubRsvpClient(() => ({ data: null, error: { message: "refused", code: "HC001" } }));
    const view = await mountControl(asking({}));
    await view.click("Going");
    await view.click("Increase Adults");
    await view.click("Save");
    expect(view.alerts()).toEqual(["You can bring up to 2 others."]);
    expect(view.numbers()).toEqual([1, 0]);
    expect(view.pressed()).toContain("Going");
    expect(view.summary()).toEqual([]);
  });

  it("says any other failure as it always has", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await mountControl(asking({}));
    await view.click("Going");
    await view.click("Save");
    expect(view.alerts()).toEqual([RSVP_SAVE_FAILED]);
    expect(view.labels()).toContain("Save");
  });

  it("follows the counts a spouse saved", async () => {
    const view = await mountControl(asking({ me: "yes", c: "yes" }, counts(1, 0, 0)));
    await view.rerender(asking({ me: "yes", c: "yes" }, counts(2, 0, 0)));
    expect(view.summary()).toEqual(["Going: You and Chloe", "Others coming: 2 adults"]);
  });

  it("stays one tap with head counts alone", async () => {
    const view = await mountControl(asking({}, NONE, { ...ASKS, allow_others: false, ask_childcare: false }));
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
    expect(view.labels()).not.toContain("Save");
    expect(view.labels()).not.toContain("Change answer");
  });
});
