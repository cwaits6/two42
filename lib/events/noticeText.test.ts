import { describe, expect, it } from "vitest";
import { cutAtWord, forLine, noticeEmailText, noticePush, shortTime, type Notice, type NoticeReader, type ReaderFacts } from "./noticeText";

const ZONE = "America/New_York";
const at = (day: string, time: string) => `2027-01-${day}T${time}:00-05:00`;
const LEE = { first_name: "Lee", last_name: "Park", preferred_name: null, suffix: null };

const reader = (facts: ReaderFacts, more: Partial<NoticeReader> = {}): NoticeReader => ({
  profile_id: "p1", email: "a@example.test", first_name: "Ava", preferred_name: null, push_on: true, email_on: true,
  is_own: true, is_waiting: false, about: [], facts: { event_id: "e1", asks: true, ...facts }, ...more,
});
const notice = (more: Partial<Omit<Notice, "facts">> & { facts?: Partial<Notice["facts"]> } = {}): Notice => ({
  action: "change", scope: "event", group_id: "g1", note: null, timezone: ZONE, author: LEE, readers: [],
  ...more, facts: { title: "Potluck", moved: false, ...more.facts },
});
const person = (name: string | null, is_waiting = false) => ({ name, is_waiting });
const body = (n: Notice, r: NoticeReader) => noticePush(n, r).body;

// Sunday, January 10, 2027.
const six: ReaderFacts = { starts: at("10", "18:00"), ends: at("10", "20:00"), place: "Hall", was_starts: at("10", "18:00"), was_ends: at("10", "20:00"), was_place: "Hall" };
const seven: ReaderFacts = { ...six, starts: at("10", "19:00"), ends: at("10", "21:00") };

describe("the push for a change", () => {
  it("drops the minutes on a full hour only", () => {
    expect(shortTime(at("10", "19:00"), ZONE)).toBe("7 PM");
    expect(shortTime(at("10", "18:30"), ZONE)).toBe("6:30 PM");
  });

  it.each([
    ["a new start, with its end", seven, "Sunday, January 10: Now 7 PM (was 6 PM)"],
    ["a new end only", { ...six, ends: at("10", "21:30") }, "Sunday, January 10: Now ends at 9:30 PM (was 8 PM)"],
    ["an end added", { ...six, was_ends: undefined }, "Sunday, January 10: Now ends at 8 PM"],
    ["an end removed", { ...six, ends: undefined }, "Sunday, January 10: No end time now (was 8 PM)"],
    ["another day", { ...six, starts: at("11", "19:00") }, "Now Monday, January 11 at 7 PM (was Sunday, January 10 at 6 PM)"],
    ["a new location", { ...six, place: "Park" }, "Sunday, January 10: Now at Park (was Hall)"],
    ["a location added", { ...six, was_place: undefined }, "Sunday, January 10: Now at Hall"],
    ["a location removed", { ...six, place: undefined }, "Sunday, January 10: No longer at Hall"],
    ["two changes, the date once", { ...seven, place: "Park" }, "Sunday, January 10: Now 7 PM (was 6 PM). Now at Park (was Hall)"],
    ["another day and place", { ...six, starts: at("11", "18:00"), place: "Park" }, "Now Monday, January 11 at 6 PM (was Sunday, January 10 at 6 PM). Now at Park (was Hall)"],
  ])("says %s", (_, facts, said) => {
    expect(noticePush(notice(), reader(facts))).toEqual({ title: "Potluck has changed", body: said });
  });

  it("speaks of every date of a repeating event", () => {
    const series = notice({ scope: "series" });
    expect(body(series, reader(seven))).toBe("Every date: Now 7 PM (was 6 PM)");
    expect(body(series, reader({ ...six, place: "Park" }))).toBe("Every date: Now at Park (was Hall)");
    const moved = notice({ scope: "series", facts: { moved: true, place: "Hall", was_place: "Hall" } });
    expect(body(moved, reader({ ...six, starts: at("12", "18:00") }))).toBe(
      "Every date moves. Your next one is Tuesday, January 12 at 6 PM (was Sunday, January 10 at 6 PM)",
    );
  });

  it("names no date when the reader has none to come, but still a new place and the note", () => {
    const none = reader({ was_starts: at("10", "18:00"), asks: false });
    expect(body(notice({ scope: "series", facts: { moved: true } }), none)).toBe("Every date moves.");
    expect(body(notice({ scope: "series", note: "Sorry!", facts: { moved: true, place: "Park", was_place: "Hall" } }), none)).toBe(
      "Every date moves. Now at Park (was Hall). Lee Park: Sorry!",
    );
  });
});

describe("the push for the rest", () => {
  it.each([
    ["cancel", "event", "Potluck is cancelled", "Sunday, January 10 at 6 PM"],
    ["delete", "date", "Potluck is cancelled", "Sunday, January 10 at 6 PM"],
    ["cancel", "series", "Potluck is cancelled", "Every date still to come is cancelled."],
    ["delete", "series", "Potluck is cancelled", "Every date still to come is cancelled."],
    ["restore", "date", "Potluck is back on", "Sunday, January 10 at 6 PM"],
    ["restore", "series", "Potluck is back on", "Your next one is Sunday, January 10 at 6 PM."],
  ] as const)("a %s of %s", (action, scope, title, said) => {
    expect(noticePush(notice({ action, scope }), reader({ starts: six.starts, place: "Hall" }))).toEqual({ title, body: said });
  });

  it("puts whom it is for and then the note last", () => {
    const n = notice({ note: "Bring a\ncoat" });
    expect(body(n, reader(seven, { is_own: false, about: [person("Sam")] }))).toBe(
      "Sunday, January 10: Now 7 PM (was 6 PM). This is for Sam. Lee Park: Bring a coat",
    );
    expect(body({ ...n, author: null }, reader(seven))).toBe("Sunday, January 10: Now 7 PM (was 6 PM). A host: Bring a coat");
  });

  it("starts with what changed however long the place or the note is", () => {
    const long = "word ".repeat(100).trim();
    const said = body(notice({ note: long }), reader({ ...seven, place: "Hall ".repeat(60).trim() }));
    expect(said).toMatch(/^Sunday, January 10: Now 7 PM \(was 6 PM\)\. Now at Hall/);
    expect([...said].length).toBeLessThanOrEqual(300);
    expect(said).toMatch(/Lee Park: word( word)*…$/);
    expect(cutAtWord("one two three four", 12)).toBe("one two…");
    expect(cutAtWord("👋👋👋👋", 3)).toBe("👋👋…");
  });
});

describe("whom it is for", () => {
  it.each([
    [false, [], null],
    [false, ["Sam"], "This is for Sam."],
    [false, ["Sam", "Sue"], "This is for Sam and Sue."],
    [false, ["Sam", "Sue", "Al"], "This is for Sam, Sue and Al."],
    [false, ["Sam", null], "This is for someone in your household."],
    [true, ["Sam"], "This is for you and Sam."],
    [true, ["Sam", "Sue"], "This is for you, Sam and Sue."],
    [true, ["Sam", "Sue", "Al"], "This is for you, Sam, Sue and Al."],
    [true, [null], "This is for you and someone in your household."],
  ])("own %s, about %j", (is_own, about, said) => {
    expect(forLine({ is_own, about: about.map((name) => person(name)) })).toBe(said);
  });
});

describe("the email", () => {
  it("names the event and shows each change with what it was", () => {
    expect(noticeEmailText(notice({ note: "Line 1\nLine 2" }), reader({ ...seven, place: "Park" }))).toEqual({
      subject: "Changed: Potluck on Sunday, January 10",
      heading: "This event has changed",
      forLine: null,
      title: "Potluck",
      lead: null,
      facts: [
        { label: "When", value: "Sunday, January 10 at 7 PM", was: "Sunday, January 10 at 6 PM" },
        { label: "Where", value: "Park", was: "Hall" },
      ],
      note: { from: "Note from Lee Park:", text: "Line 1\nLine 2" },
      waiting: [],
      closing: "If you can't come, change your answer.",
    });
  });

  it("has the old day in the subject of a move, and an unchanged fact without an old value", () => {
    const said = noticeEmailText(notice({ scope: "date" }), reader({ ...six, starts: at("11", "18:00") }));
    expect(said.subject).toBe("Changed: Potluck on Sunday, January 10");
    expect(said.heading).toBe("This date has changed");
    expect(said.facts[1]).toEqual({ label: "Where", value: "Hall", was: null });
  });

  it("shows the whole time when only the end changed, and a place that was taken off", () => {
    const said = noticeEmailText(notice(), reader({ ...six, ends: at("10", "21:00"), place: undefined }));
    expect(said.facts).toEqual([
      { label: "When", value: "Sunday, January 10 at 6 PM to 9 PM", was: "Sunday, January 10 at 6 PM to 8 PM" },
      { label: "Where", value: "No location now", was: "Hall" },
    ]);
    expect(noticeEmailText(notice(), reader({ ...six, ends: undefined })).facts[0]).toMatchObject({ value: "Sunday, January 10 at 6 PM, no end time" });
  });

  it("shows both times whole when the start and the length change, and only the start when the length stays", () => {
    const longer = noticeEmailText(notice(), reader({ ...six, starts: at("10", "19:00"), ends: at("10", "22:00") }));
    expect(longer.facts[0]).toEqual({ label: "When", value: "Sunday, January 10 at 7 PM to 10 PM", was: "Sunday, January 10 at 6 PM to 8 PM" });
    expect(noticeEmailText(notice(), reader(seven)).facts[0]).toMatchObject({ value: "Sunday, January 10 at 7 PM", was: "Sunday, January 10 at 6 PM" });
  });

  it("shows the reader's next date for every date", () => {
    const series = (action: Notice["action"]) => noticeEmailText(notice({ action, scope: "series" }), reader(action === "change" ? seven : { starts: six.starts, place: "Hall" }));
    expect(series("change")).toMatchObject({ subject: "Changed: Potluck", heading: "Every date has changed", lead: "Your next date:" });
    expect(series("cancel")).toMatchObject({ subject: "Cancelled: Potluck", heading: "Every date is cancelled", lead: "Your next date was:", closing: null });
    expect(series("delete")).toMatchObject({ subject: "Cancelled: Potluck", heading: "Every date is cancelled", closing: null });
    expect(series("restore")).toMatchObject({ subject: "Back on: Potluck", heading: "This event is back on", lead: "Your next date:" });
  });

  it("has no date, waiting line or closing for a reader with none to come", () => {
    const n = notice({ scope: "series", note: "Sorry", facts: { moved: true, place: "Park", was_place: "Hall" } });
    const said = noticeEmailText(n, reader({ was_starts: at("10", "18:00"), asks: false }, { is_waiting: true }));
    expect(said).toMatchObject({
      subject: "Changed: Potluck", heading: "Every date has changed", lead: null, waiting: [], closing: null,
      facts: [{ label: "Where", value: "Park", was: "Hall" }], note: { text: "Sorry" },
    });
    expect(noticeEmailText({ ...n, facts: { title: "Potluck", moved: true, place: "Hall", was_place: "Hall" } }, reader({ was_starts: at("10", "18:00") })).facts).toEqual([]);
  });

  it("tells each person who is still waiting, unless RSVPs are off", () => {
    const waiting = { is_waiting: true, about: [person("Sam", true), person("Sue"), person(null, true)] };
    expect(noticeEmailText(notice(), reader(seven, waiting)).waiting).toEqual([
      "You're still on the waiting list.", "Sam is still on the waiting list.", "Someone in your household is still on the waiting list.",
    ]);
    expect(noticeEmailText(notice(), reader({ ...seven, asks: false }, waiting))).toMatchObject({ waiting: [], closing: null });
    expect(noticeEmailText(notice({ action: "cancel" }), reader({ starts: six.starts }, waiting))).toMatchObject({ waiting: [], closing: null });
  });

  it.each([
    [false, ["Sam"], "If Sam can't come, change their answer."],
    [false, [null], "If someone can't come, change their answer."],
    [false, ["Sam", "Sue"], "If someone can't come, change their answer."],
    [true, ["Sam"], "If someone can't come, change their answer."],
  ])("asks whoever it is for (own %s, %j)", (is_own, about, said) => {
    expect(noticeEmailText(notice(), reader(seven, { is_own, about: about.map((name) => person(name)) })).closing).toBe(said);
  });

  it("names a host without a name", () => {
    expect(noticeEmailText(notice({ note: "Hi", author: null }), reader(seven)).note?.from).toBe("Note from a host:");
  });
});
