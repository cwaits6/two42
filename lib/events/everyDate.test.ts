import { describe, expect, it } from "vitest";
import { NO_ASKS } from "@/lib/events/answerDetails";
import { NO_COUNTS, NO_HEAD_COUNT_SETTINGS } from "@/lib/events/headCounts";
import { everyDateArgs, everyDateStatuses, everyDateSummary, refusedDateLine } from "./everyDate";

const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null });
const PEOPLE = [person("s", "Sam"), person("c", "Chloe"), person("me", "Henry")];

describe("everyDateSummary", () => {
  it("names each person under their answer, the member first", () => {
    expect(everyDateSummary({ me: "yes" }, "me", PEOPLE)).toEqual(["Going to every date: You"]);
    expect(everyDateSummary({ c: "yes", me: "yes", s: "yes" }, "me", PEOPLE)).toEqual(["Going to every date: You, Chloe and Sam"]);
    expect(everyDateSummary({ c: "yes", me: "no" }, "me", PEOPLE)).toEqual([
      "Going to every date: Chloe",
      "Can't go to every date: You",
    ]);
    expect(everyDateSummary({}, "me", PEOPLE)).toEqual([]);
  });
});

describe("everyDateStatuses", () => {
  it("keeps the answers of one event", () => {
    const answer = (event_id: string, profile_id: string, status: string) => ({ event_id, profile_id, first_name: null, status });
    expect(everyDateStatuses([answer("a", "me", "yes"), answer("b", "me", "no"), answer("a", "c", "no")], "a")).toEqual({ me: "yes", c: "no" });
  });
});

describe("refusedDateLine", () => {
  it("says how many spots the date has left", () => {
    expect(refusedDateLine(1, "Sun, Nov 2")).toBe("Only 1 spot is left on Sun, Nov 2. That date keeps your earlier others coming.");
    expect(refusedDateLine(3, "Sun, Nov 2")).toBe("Only 3 spots are left on Sun, Nov 2. That date keeps your earlier others coming.");
    expect(refusedDateLine(0, "Sun, Nov 2")).toBe("No spots are left on Sun, Nov 2. That date keeps your earlier others coming.");
  });
});

describe("everyDateArgs", () => {
  it("always sends the words, so ones left empty are deleted, and only the counts asked for", () => {
    const form = { counts: NO_COUNTS, details: { note: " ", shortAnswers: {}, people: {}, others: {} }, othersComing: null };
    expect(everyDateArgs(form, NO_HEAD_COUNT_SETTINGS, NO_ASKS, ["me"])).toEqual({
      _saves_words: true,
      _note: "",
      _short_answers: [],
      _people: [{ profile_id: "me", choices: [] }],
    });
  });
});
