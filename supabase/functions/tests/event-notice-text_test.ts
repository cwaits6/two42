// The words of a request to answer and of what a household is told, for one,
// two, three people and for someone with no name on record.

import { assertEquals } from "jsr:@std/assert@1";
import { householdClause, householdHeading, householdLine, householdNote, noticePushBody } from "../_shared/event-notice-text.ts";

const people = (...names: (string | null)[]) => names.map((name, i) => ({ id: `id${i}`, name }));
const LISTS = [people("Sam"), people("Sam", "Sue"), people("Sam", "Sue", "Al"), people(null), people("Sam", null), people(" ")];

Deno.test("the line names everyone, or nobody when a name is missing", () => {
  assertEquals(LISTS.map(householdLine), [
    "Sam hasn't answered yet.",
    "Sam and Sue haven't answered yet.",
    "Sam, Sue and Al haven't answered yet.",
    "Someone in your household hasn't answered yet.",
    "Someone in your household hasn't answered yet.",
    "Someone in your household hasn't answered yet.",
  ]);
  assertEquals(householdClause(people(null)), "someone in your household hasn't answered");
  assertEquals(householdClause(people("Sam", "Sue")), "Sam and Sue haven't answered");
});

Deno.test("only one named person is named in the heading and the link", () => {
  assertEquals(LISTS.map(householdHeading), ["Is Sam going?", "Who's going?", "Who's going?", "Who's going?", "Who's going?", "Who's going?"]);
  assertEquals(householdNote(people("Sam"), "https://x/e"), {
    line: "Sam hasn't answered yet.", linkLabel: "Answer for Sam", url: "https://x/e?for=id0",
  });
  assertEquals(householdNote(people("Sam", "Sue"), "https://x/e?occurrence=d"), {
    line: "Sam and Sue haven't answered yet.", linkLabel: "Answer for your household", url: "https://x/e?occurrence=d&for=id0,id1",
  });
  assertEquals(householdNote([], "https://x/e"), null);
});

Deno.test("each push reads as the message it carries", () => {
  const push = (message: "reminder" | "request" | "household", over: Partial<Parameters<typeof noticePushBody>[0]> = {}) =>
    noticePushBody({ message, when: "Friday at 7:00 PM", place: "Hall", replyBy: null, about: [], ...over });
  assertEquals(push("reminder"), "Friday at 7:00 PM · Hall");
  assertEquals(push("request"), "Are you going? Friday at 7:00 PM · Hall");
  assertEquals(push("request", { place: null }), "Are you going? Friday at 7:00 PM");
  assertEquals(push("request", { replyBy: "Wednesday at 9:00 PM" }), "Are you going? Reply by Wednesday at 9:00 PM");
  assertEquals(push("reminder", { replyBy: "Wednesday at 9:00 PM" }), "Friday at 7:00 PM · Hall");
  assertEquals(push("household", { about: people("Sam") }), "Sam hasn't answered yet. Friday at 7:00 PM");
  assertEquals(push("household", { about: people(null) }), "Someone in your household hasn't answered yet. Friday at 7:00 PM");
  assertEquals(push("request", { about: people("Sam"), place: null }), "Are you going? Friday at 7:00 PM · Sam hasn't answered yet");
  assertEquals(push("reminder", { about: people("Sam", "Sue") }), "Friday at 7:00 PM · Hall · Sam and Sue haven't answered yet");
});
