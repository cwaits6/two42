// Every string a host reads about answers, against the approved copy.

import { assertEquals } from "jsr:@std/assert@1";
import {
  answerLine,
  answerName,
  type AnswerState,
  answerSubject,
  headCountLine,
  summaryCounts,
  summaryOthers,
  summaryRow,
  totalsLine,
} from "../_shared/event-answer-text.ts";

const WHEN = "Sunday, November 2 at 10:00 AM";

Deno.test("the line for one date names one, two or more people", () => {
  const ONE = ["Ava Stone"], TWO = ["Ava Stone", "Sam Stone"], FOUR = ["Ava Stone", "Sam Stone", "Kit Stone", "Kim Stone"];
  const lines: Record<AnswerState, [string, string, string]> = {
    yes: ["is going on", "are going on", "are going on"],
    maybe: ["might go on", "might go on", "might go on"],
    no: ["can't go on", "can't go on", "can't go on"],
    waiting: ["joined the waiting list for", "joined the waiting list for", "joined the waiting list for"],
    none: ["cleared their answer for", "cleared their answers for", "cleared their answers for"],
  };
  for (const [state, [one, two, more]] of Object.entries(lines) as [AnswerState, [string, string, string]][]) {
    assertEquals(answerLine(ONE, state, WHEN), `Ava Stone ${one} ${WHEN}.`);
    assertEquals(answerLine(TWO, state, WHEN), `Ava Stone and Sam Stone ${two} ${WHEN}.`);
    assertEquals(answerLine(FOUR, state, WHEN), `Ava Stone and 3 others ${more} ${WHEN}.`);
  }
});

Deno.test("the line for every date says so", () => {
  const ONE = ["Ava Stone"], TWO = ["Ava Stone", "Sam Stone"];
  assertEquals(answerLine(ONE, "yes", null), "Ava Stone is going to every date.");
  assertEquals(answerLine(ONE, "no", null), "Ava Stone can't go to any date.");
  assertEquals(answerLine(ONE, "none", null), "Ava Stone cleared their answer for every date.");
  assertEquals(answerLine(TWO, "yes", null), "Ava Stone and Sam Stone are going to every date.");
  assertEquals(answerLine(TWO, "no", null), "Ava Stone and Sam Stone can't go to any date.");
  assertEquals(answerLine(TWO, "none", null), "Ava Stone and Sam Stone cleared their answers for every date.");
  assertEquals(answerLine([...TWO, "Kit Stone"], "yes", null), "Ava Stone and 2 others are going to every date.");
});

Deno.test("a person is named in full, by the name they go by, or as Someone", () => {
  const person = { first_name: "Robert", last_name: "Stone", preferred_name: null, suffix: null };
  assertEquals(answerName(person), "Robert Stone");
  assertEquals(answerName({ ...person, preferred_name: "Rob", suffix: "Jr." }), "Rob Stone Jr.");
  assertEquals(answerName({ first_name: " ", last_name: null, preferred_name: "", suffix: "Jr." }), "Someone");
  assertEquals(answerName(undefined), "Someone");
});

Deno.test("the subject counts people", () => {
  assertEquals(answerSubject("Potluck", 1), "New answer to Potluck");
  assertEquals(answerSubject("Potluck", 2), "New answers to Potluck");
});

Deno.test("the summary push counts each kind of answer, and leaves out what is zero", () => {
  assertEquals(summaryCounts(["yes"]), "1 new answer: 1 going");
  assertEquals(
    summaryCounts(["none", "waiting", "no", "maybe", "yes", "yes"]),
    "6 new answers: 2 going, 1 maybe, 1 can't go, 1 on the waiting list, 1 cleared",
  );
  assertEquals(summaryOthers("Potluck", 1), "Potluck and 1 other event");
  assertEquals(summaryOthers("Potluck", 2), "Potluck and 2 other events");
});

Deno.test("a row in the summary shows the answer, and the old one when there was one", () => {
  assertEquals(summaryRow("Ava Stone", "yes", null), "Ava Stone: Going");
  assertEquals(summaryRow("Ava Stone", "no", "yes"), "Ava Stone: Can't go (was Going)");
  assertEquals(summaryRow("Ava Stone", "none", "yes"), "Ava Stone: No reply (was Going)");
  assertEquals(summaryRow("Ava Stone", "yes", "waiting"), "Ava Stone: Going (was Waiting list)");
});

Deno.test("the totals leave out a part that is zero, and the whole line when all are", () => {
  const none = { going: 0, maybe: 0, cant_go: 0, no_reply: 0, adults: null, kids: null };
  assertEquals(totalsLine({ ...none, going: 2, maybe: 1, cant_go: 3, no_reply: 4 }, null), "2 going · 1 maybe · 3 can't go · 4 no reply yet");
  assertEquals(totalsLine({ ...none, going: 2 }, WHEN), `On ${WHEN}: 2 going`);
  assertEquals(totalsLine(none, null), null);
  assertEquals(headCountLine({ ...none, adults: 5, kids: 1 }), "5 adults · 1 kid");
  assertEquals(headCountLine({ ...none, adults: 1, kids: 2 }), "1 adult · 2 kids");
  assertEquals(headCountLine({ ...none, adults: 1, kids: 0 }), "1 adult");
  assertEquals(headCountLine({ ...none, adults: 0, kids: 0 }), null);
  assertEquals(headCountLine(none), null);
});
