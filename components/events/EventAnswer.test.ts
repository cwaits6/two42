// @vitest-environment jsdom
import { createElement, type ComponentProps } from "react";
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
import { NO_ASKS } from "@/lib/events/answerDetails";
import { NO_DATE_SPOTS } from "@/lib/events/spots";
import type { EventQuestion } from "@/lib/events/questions";
import type { RsvpStatus } from "@/lib/types";

let stub: RsvpClientStub;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const refresh = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));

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

/** A save from the open fields: the answer with what each named person said, blank unless given. */
const savedFrom = (ids: string[], status: RsvpStatus, args: Record<string, unknown> = {}) => ({
  fn: "rsvp_answer_set",
  args: {
    ...saved(ids, status).args,
    _note: "",
    _short_answers: [],
    _people: ids.map((id) => ({ profile_id: id, choices: [] })),
    ...args,
  },
});
/** The block of someone who has answered, opened again. */
const reopen = async (statuses: Statuses) => {
  const view = await open(statuses);
  await view.click("Change answer");
  return view;
};

beforeEach(() => {
  stub = stubRsvpClient(writeSaved);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await unmountControls();
  refresh.mockClear();
  replace.mockClear();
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
    expect(view.labels()).toEqual(["Change answer"]);
  });
});

describe("EventAnswer for several people", () => {
  it("saves one tap for everyone chosen, and the summary follows without a re-read", async () => {
    const view = await open({});
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"], "yes")]);
    expect(view.labels()).toEqual(["Change answer"]);
    expect(view.summary()).toEqual(["Going: You and Chloe"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows no answer as chosen when theirs differ, and Save sets it for both", async () => {
    const view = await reopen({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual([]);
    await view.click("Maybe");
    expect(stub.writes).toEqual([]);
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["me", "c"], "maybe")]);
    expect(view.summary()).toEqual(["Maybe: You and Chloe"]);
  });

  it("clears the shown answer for everyone chosen", async () => {
    const view = await reopen({ me: "yes", c: "yes" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual(["Going"]);
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"])]);
    expect(view.pressed()).toEqual([]);
    expect(view.summary()).toEqual([]);
  });

  it("answers for the spouse alone and leaves the member's answer", async () => {
    const view = await reopen({ me: "no", c: null });
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click("Going");
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["c"], "yes")]);
    expect(view.summary()).toEqual(["Going: Chloe", "Can't go: You"]);
  });

  it("puts back every chosen person's own answer when the save fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await reopen({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    await view.click("Maybe");
    await view.click("Save");
    expect(view.summary()).toEqual(["Going: You", "Can't go: Chloe"]);
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("follows a re-read and keeps who is chosen", async () => {
    const view = await open({ me: null, c: null });
    await view.click("Chloe Mockingham");
    await view.rerender(block({ me: "no", c: "no" }));
    await view.click("Change answer");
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
    const view = await reopen({ me: "yes" });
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
const savedWith = (ids: string[], args: Record<string, unknown>) =>
  savedFrom(ids, "yes", { ...("_others_adults" in args ? { _others_choices: [] } : {}), ...args });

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
    expect(stub.writes).toEqual([savedFrom(["me"], "maybe")]);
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
    expect(view.labels()).toEqual(["Change answer"]);
  });
});

const MEAL: EventQuestion = {
  id: "meal",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
};
const SONG: EventQuestion = { id: "song", kind: "short_answer", prompt: "Favorite song", is_required: true, choices: [] };

/** The block on an event with questions, food needs or both. */
const questioned = (over: Partial<Parameters<typeof EventAnswer>[0]> = {}) =>
  createElement(EventAnswer, {
    eventId: "event-1",
    occurrenceDate: "2031-11-02",
    userId: "me",
    people: [HENRY, CHLOE],
    statuses: {},
    asks: { questions: [MEAL], foodNeeds: true },
    ...over,
  });
const REQUIRED = "Answer every required question.";
/** Null for an event that doesn't ask about food needs. */
const named = (id: string, food_needs: string | null, choice_id?: string) => ({
  profile_id: id,
  ...(food_needs === null ? {} : { food_needs }),
  choices: [{ question_id: "meal", choice_id: choice_id ?? null }],
});

describe("EventAnswer on an event with questions", () => {
  it("does not save Going until a required choice is made, and saves Maybe without one", async () => {
    const view = await mountControl(questioned());
    await view.click("Going");
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    expect(view.text()).toContain(REQUIRED);
    expect(document.activeElement?.textContent).toBe("Chicken");
    await view.click("Maybe");
    expect(view.text()).not.toContain(REQUIRED);
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["me"], "maybe", { _people: [named("me", "")] })]);
  });

  it("clears an optional choice on a second tap", async () => {
    const view = await mountControl(questioned({ asks: { questions: [{ ...MEAL, is_required: false }], foodNeeds: false } }));
    await view.click("Going");
    await view.click("Chicken");
    await view.click("Chicken");
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["me"], "yes", { _people: [named("me", null)] })]);
  });

  it("asks each named person for food needs and a choice, one note, and saves what each has", async () => {
    const view = await mountControl(questioned({ prefill: "No nuts" }));
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(view.fields()).toEqual({
      "Food needs or allergies: You": "No nuts",
      "Food needs or allergies: Chloe": "",
      "Note to the hosts": "",
    });
    expect(view.text()).toContain("Filled in from Supper club. Changes here stay with this event.");
    expect(view.text()).toContain("Leave empty to keep what is saved.");
    await view.type("Food needs or allergies: Chloe", " Dairy ");
    await view.type("Note to the hosts", "Running late");
    await view.click("Chicken");
    await view.click("Save");
    expect(stub.writes).toEqual([
      savedFrom(["me", "c"], "yes", { _note: "Running late", _people: [named("me", "No nuts", "chi"), named("c", "Dairy")] }),
    ]);
  });

  it("shows the member's own saved words, over any Supper club note, and never says they came from there", async () => {
    const details = { note: "Bringing pie", shortAnswers: {}, foodNeeds: "", choices: { meal: "veg" }, others: {} };
    const view = await mountControl(questioned({ statuses: { me: "yes" }, details, prefill: "No nuts" }));
    expect(view.text()).not.toContain("Bringing pie");
    await view.click("Change answer");
    expect(view.fields()).toEqual({ "Food needs or allergies": "", "Note to the hosts": "Bringing pie" });
    expect(view.pressed()).toEqual(["Going", "Vegetarian"]);
    expect(view.text()).not.toContain("Filled in from Supper club.");
  });

  it("opens again with what was just saved, and with nothing once it is cleared, before the page is read again", async () => {
    const view = await mountControl(questioned());
    await view.click("Going");
    await view.type("Food needs or allergies", "No nuts");
    await view.click("Chicken");
    await view.type("Note to the hosts", "Running late");
    await view.click("Save");
    await view.click("Change answer");
    expect(view.pressed()).toEqual(["Going", "Chicken"]);
    expect(view.fields()).toEqual({ "Food needs or allergies": "No nuts", "Note to the hosts": "Running late" });
    await view.click("Going");
    await view.click("Going");
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.fields()).toEqual({ "Food needs or allergies": "", "Note to the hosts": "" });
  });

  it("says what the database refused when another named person has no choice, and reads the page again", async () => {
    stub = stubRsvpClient(() => ({ data: null, error: { message: "refused", code: "EA001" } }));
    const view = await mountControl(questioned());
    await view.click("Chloe Mockingham");
    await view.click("Going");
    await view.click("Chicken");
    await view.click("Save");
    expect(view.alerts()).toEqual([REQUIRED]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks a short answer once, of whoever is saving, also when only someone else is going", async () => {
    const view = await mountControl(questioned({ asks: { questions: [SONG, MEAL], foodNeeds: true } }));
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(Object.keys(view.fields())).toEqual([
      "Food needs or allergies: Chloe",
      "Favorite song · Required",
      "Note to the hosts",
    ]);
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    await view.type("Favorite song · Required", "Amazing Grace");
    await view.click("Save");
    expect(stub.writes).toEqual([
      savedFrom(["c"], "yes", { _short_answers: [{ question_id: "song", answer: "Amazing Grace" }], _people: [named("c", "")] }),
    ]);
    expect(view.summary()).toEqual(["Going: Chloe"]);
  });
});

describe("EventAnswer choices for others coming", () => {
  const asks = { questions: [MEAL], foodNeeds: false };
  const TOO_FEW = "Choose for each of your others coming.";
  const TOO_MANY = "Choose for no more people than are coming.";

  it("needs a choice for each on a required question", async () => {
    const view = await mountControl(questioned({ asks, settings: ASKS }));
    await view.click("Going");
    await view.click("Chicken");
    expect(view.text()).not.toContain("Increase Vegetarian");
    await view.click("Increase Adults");
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    expect(view.alerts()).toEqual([TOO_FEW]);
    expect(document.activeElement?.closest('[role="group"]')?.textContent).toContain("Chicken");
    await view.click("Increase Vegetarian");
    await view.click("Save");
    expect(stub.writes).toEqual([
      savedFrom(["me"], "yes", {
        _others_adults: 1,
        _others_kids: 0,
        _childcare_kids: 0,
        _people: [named("me", null, "chi")],
        _others_choices: [{ choice_id: "chi", people: 0 }, { choice_id: "veg", people: 1 }],
      }),
    ]);
  });

  it("needs a choice for a kid as for an adult", async () => {
    const view = await mountControl(questioned({ asks, settings: ASKS }));
    await view.click("Going");
    await view.click("Chicken");
    await view.click("Increase Kids");
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    expect(view.alerts()).toEqual([TOO_FEW]);
    await view.click("Increase Vegetarian");
    await view.click("Save");
    expect(stub.writes).toEqual([
      savedFrom(["me"], "yes", {
        _others_adults: 0,
        _others_kids: 1,
        _childcare_kids: 0,
        _people: [named("me", null, "chi")],
        _others_choices: [{ choice_id: "chi", people: 0 }, { choice_id: "veg", people: 1 }],
      }),
    ]);
  });

  it("refuses more choices than are coming once others go down", async () => {
    const view = await mountControl(
      questioned({
        asks,
        settings: ASKS,
        statuses: { me: "yes" },
        counts: counts(2, 0, 0),
        details: { note: "", shortAnswers: {}, foodNeeds: null, choices: { meal: "chi" }, others: { veg: 2 } },
      }),
    );
    await view.click("Change answer");
    await view.click("Decrease Adults");
    await view.click("Save");
    expect(stub.writes).toEqual([]);
    expect(view.alerts()).toEqual([TOO_MANY]);
  });
});

describe("EventAnswer for someone with words but no answer", () => {
  const details = { note: "Mine", shortAnswers: {}, foodNeeds: null, choices: {}, others: {} };
  const written = (over = {}) => questioned({ asks: NO_ASKS, statuses: { me: null, c: "yes" }, details, ...over });

  it("offers Change answer, and opens with only the member chosen, their note, and no answer to save", async () => {
    const view = await mountControl(written());
    expect(view.labels()).toEqual(["Change answer"]);
    await view.click("Change answer");
    expect(view.chosen()).toEqual(["You"]);
    expect(view.pressed()).toEqual([]);
    expect(view.fields()).toEqual({ "Note to the hosts": "Mine" });
    expect([...document.querySelectorAll("button")].find((b) => b.textContent === "Save")!.disabled).toBe(true);
    await view.click("Save");
    expect(stub.writes).toEqual([]);
  });

  it("reaches the note after one tap that answered only for someone else", async () => {
    const view = await open({});
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["c"], "yes")]);
    expect(view.labels()).toEqual(["Change answer"]);
    await view.click("Change answer");
    expect(view.chosen()).toEqual(["You"]);
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.type("Note to the hosts", "Needs a ride");
    await view.click("Save");
    expect(stub.writes[1]).toEqual(savedFrom(["c"], "yes", { _note: "Needs a ride" }));
  });

  it("saves a new note through the household's answer and leaves the member without one", async () => {
    const view = await mountControl(written());
    await view.click("Change answer");
    await view.click("You");
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual(["Going"]);
    await view.type("Note to the hosts", "Changed");
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["c"], "yes", { _note: "Changed" })]);
    expect(view.summary()).toEqual(["Going: Chloe"]);
    expect(view.labels()).toEqual(["Change answer"]);
  });
});

describe("EventAnswer opened from a quick Going", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("picks Going for the member alone, hides the counts and sends none, then drops it from the address", async () => {
    window.history.replaceState(null, "", "/g/b/calendar/e?occurrence=x&answer=yes");
    const view = await mountControl(questioned({ settings: ASKS, counts: counts(1, 0, 1), goingPicked: true }));
    expect(stub.writes).toEqual([]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.chosen()).toEqual(["You"]);
    expect(view.text()).not.toContain("Others coming");
    expect(view.text()).not.toContain("childcare");
    await view.click("Chicken");
    await view.click("Save");
    expect(stub.writes).toEqual([savedFrom(["me"], "yes", { _people: [named("me", "", "chi")] })]);
    expect(replace).toHaveBeenCalledWith("/g/b/calendar/e?occurrence=x", { scroll: false });
  });

  it("is ignored for someone already going", async () => {
    const view = await mountControl(questioned({ statuses: { me: "yes" }, goingPicked: true }));
    expect(view.labels()).toEqual(["Change answer"]);
  });
});

describe("EventAnswer opened from an emailed link", () => {
  const ADDRESS = "/g/b/calendar/e?occurrence=x";
  const address = () => window.location.pathname + window.location.search;
  afterEach(() => window.history.replaceState(null, "", "/"));

  /** The page as the link opens it. */
  const follow = async (query: string, props: Partial<ComponentProps<typeof EventAnswer>> = {}) => {
    window.history.replaceState(null, "", `${ADDRESS}&${query}`);
    return mountControl(
      createElement(EventAnswer, {
        eventId: "event-1",
        occurrenceDate: "2031-11-02",
        userId: "me",
        people: [HENRY, CHLOE, SAM],
        statuses: {},
        ...props,
      }),
    );
  };

  it("saves the answer for the member alone and shows it, with the answer out of the address first", async () => {
    let addressAtSave = "";
    stub = stubRsvpClient(() => {
      addressAtSave = address();
      return writeSaved();
    });
    const view = await follow("reply=maybe", { linkReply: "maybe", statuses: { c: "yes" } });
    expect(stub.writes).toEqual([saved(["me"], "maybe")]);
    expect(addressAtSave).toBe(ADDRESS);
    expect(view.summary()).toEqual(["Going: Chloe", "Maybe: You"]);
    expect(view.labels()).toEqual(["Change answer"]);
  });

  it("replaces a different answer, and leaves the same one alone", async () => {
    await follow("reply=no", { linkReply: "no", statuses: { me: "yes" } });
    expect(stub.writes).toEqual([saved(["me"], "no")]);
    stub = stubRsvpClient(writeSaved);
    const same = await follow("reply=yes", { linkReply: "yes", statuses: { me: "yes" } });
    expect(stub.writes).toEqual([]);
    expect(same.summary()).toEqual(["Going: You"]);
    expect(address()).toBe(ADDRESS);
  });

  it("saves nothing when the page is shown again from an address without the answer", async () => {
    window.history.replaceState(null, "", ADDRESS);
    await mountControl(
      createElement(EventAnswer, {
        eventId: "event-1", occurrenceDate: "2031-11-02", userId: "me", people: [HENRY], statuses: { me: "yes" }, linkReply: "no",
      }),
    );
    expect(stub.writes).toEqual([]);
  });

  it("picks Going and waits for Save when Going needs the form, while Maybe saves at once", async () => {
    const asks = { questions: [MEAL], foodNeeds: false };
    const view = await follow("reply=yes", { linkReply: "yes", asks });
    expect(stub.writes).toEqual([]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.labels()).toContain("Save");
    expect(address()).toBe(ADDRESS);
    await unmountControls();
    await follow("reply=maybe", { linkReply: "maybe", asks });
    expect(stub.writes).toEqual([saved(["me"], "maybe")]);
  });

  it("saves Going at once when only head counts are asked", async () => {
    const settings = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: false };
    await follow("reply=yes", { linkReply: "yes", settings });
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
  });

  it("follows the late-answer rules after the reply-by date", async () => {
    const closed = { ...NO_DATE_SPOTS, closed: true };
    const late = await follow("reply=yes", { linkReply: "yes", spots: closed, asks: { questions: [MEAL], foodNeeds: false } });
    expect(stub.writes).toEqual([]);
    expect(late.pressed()).toEqual([]);
    await follow("reply=no", { linkReply: "no", spots: closed });
    expect(stub.writes).toEqual([saved(["me"], "no")]);
    stub = stubRsvpClient(writeSaved);
    await follow("reply=yes", { linkReply: "yes", spots: { ...closed, isHost: true } });
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
  });

  it("shows the error with the old answer when the save fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await follow("reply=no", { linkReply: "no", statuses: { me: "yes" } });
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
    expect(view.pressed()).toEqual(["Going"]);
  });

  it("opens with only the people it names chosen, saves nothing, and one tap answers for them", async () => {
    const view = await follow("for=s", { linkFor: ["s", "stranger"], statuses: { me: "yes" } });
    expect(view.chosen()).toEqual(["Sam Mockingham"]);
    expect(stub.writes).toEqual([]);
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["s"], "yes")]);
    expect(replace).toHaveBeenCalledWith(ADDRESS, { scroll: false });
  });

  it("falls back to the member when it names nobody in the household", async () => {
    const view = await follow("for=x", { linkFor: ["stranger"], statuses: { me: "yes" } });
    expect(view.labels()).toEqual(["Change answer"]);
    await view.click("Change answer");
    expect(view.chosen()).toEqual(["You"]);
  });
});
