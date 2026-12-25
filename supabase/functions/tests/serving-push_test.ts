// The words of a serving push, which a locked phone shows.

import { assertEquals } from "jsr:@std/assert@1";
import {
  NOTE_START_MAX,
  noteStart,
  openDatesPushBody,
  servingPushNotice,
  servingReminderPushBody,
} from "../_shared/serving-push.ts";

Deno.test("the reminder names the date with its year", () => {
  assertEquals(servingReminderPushBody("2026-11-08"), "You're serving on Sunday, November 8, 2026.");
});

Deno.test("the monthly open dates count the dates and name the earliest", () => {
  assertEquals(openDatesPushBody(["2026-11-08"]), "Sunday, November 8, 2026 still needs someone.");
  assertEquals(
    openDatesPushBody(["2026-11-22", "2026-11-08", "2026-11-15"]),
    "3 dates still need someone. The next is Sunday, November 8, 2026.",
  );
});

Deno.test("open dates a person sent name that person", () => {
  assertEquals(
    openDatesPushBody(["2026-11-08"], "Ava Sampleton"),
    "Ava Sampleton is looking for someone to serve on Sunday, November 8, 2026.",
  );
  assertEquals(
    openDatesPushBody(["2026-11-15", "2026-11-08"], "Ava Sampleton"),
    "Ava Sampleton is looking for someone to serve. 2 open dates, next Sunday, November 8, 2026.",
  );
});

Deno.test("a sender with no name saved gets the monthly words", () => {
  for (const sender of [null, undefined, "", "   "]) {
    assertEquals(openDatesPushBody(["2026-11-08"], sender), "Sunday, November 8, 2026 still needs someone.");
  }
});

Deno.test("a note follows the dates in quotes, and an empty one adds nothing", () => {
  assertEquals(
    openDatesPushBody(["2026-11-08"], "Ava", "Nursery is short this month."),
    "Ava is looking for someone to serve on Sunday, November 8, 2026. \u201cNursery is short this month.\u201d",
  );
  assertEquals(openDatesPushBody(["2026-11-08"], "Ava", "  \n "), "Ava is looking for someone to serve on Sunday, November 8, 2026.");
  assertEquals(openDatesPushBody(["2026-11-08"], "Ava", null), "Ava is looking for someone to serve on Sunday, November 8, 2026.");
});

Deno.test("the start of a note turns line breaks into spaces", () => {
  assertEquals(noteStart("  Two rooms\n\nneed  help.\r\n"), "Two rooms need help.");
});

Deno.test("a note at the limit goes whole, and a longer one is cut with an ellipsis inside the limit", () => {
  const atLimit = "a".repeat(NOTE_START_MAX);
  assertEquals(noteStart(atLimit), atLimit);
  const cut = noteStart(`${atLimit}b`);
  assertEquals(cut, `${"a".repeat(NOTE_START_MAX - 1)}\u2026`);
  assertEquals([...cut].length, NOTE_START_MAX);
});

Deno.test("a cut never splits a character, and leaves no space before the ellipsis", () => {
  const emoji = noteStart("\u{1F64F}".repeat(NOTE_START_MAX + 5));
  assertEquals([...emoji].length, NOTE_START_MAX);
  assertEquals(emoji, `${"\u{1F64F}".repeat(NOTE_START_MAX - 1)}\u2026`);
  const spaced = noteStart(`${"a".repeat(NOTE_START_MAX - 2)} bcd`);
  assertEquals(spaced, `${"a".repeat(NOTE_START_MAX - 2)}\u2026`);
});

Deno.test("the push is titled with the team and opens the team's Serving page", () => {
  assertEquals(servingPushNotice({ profileId: "ann", groupId: "g1", teamId: "t1", teamName: "Greeters" }, "Body."), {
    profileId: "ann",
    title: "Greeters",
    body: "Body.",
    data: { kind: "serving", groupId: "g1", teamId: "t1" },
  });
});
