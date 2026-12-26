// The words of the invitation to a new event: the push, the household line and
// link, and how the event repeats.

import { assertEquals } from "jsr:@std/assert@1";
import {
  answerForLabel,
  invitationPushBody,
  invitationPushTitle,
  invitedTooLine,
  repeatsLabel,
} from "../_shared/event-invitation-text.ts";

const WHEN = "Saturday, May 10 at 12:00 PM";
const sam = { id: "s", name: "Sam" };
const sue = { id: "u", name: "Sue" };
const al = { id: "a", name: "Al" };
const unnamed = { id: "n", name: null };
const body = (over: Partial<Parameters<typeof invitationPushBody>[0]> = {}) =>
  invitationPushBody({ when: WHEN, place: null, repeats: false, replyBy: null, about: [], ...over });

Deno.test("the push names the event in its title", () => {
  assertEquals(invitationPushTitle("Spring picnic"), "New event: Spring picnic");
});

Deno.test("the push gives the date, and the place when there is one", () => {
  assertEquals(body({ place: "Hall B" }), `${WHEN} · Hall B`);
  assertEquals(body(), WHEN);
});

Deno.test("the push of a repeating event says when it starts", () => {
  assertEquals(body({ repeats: true, place: "Hall B" }), `Starts ${WHEN} · Hall B`);
  assertEquals(body({ repeats: true }), `Starts ${WHEN}`);
});

Deno.test("the push ends with the reply-by date and then the household", () => {
  assertEquals(body({ place: "Hall B", replyBy: "Friday, May 9 at 9:00 PM" }), `${WHEN} · Hall B · Reply by Friday, May 9 at 9:00 PM`);
  assertEquals(
    body({ replyBy: "Friday, May 9 at 9:00 PM", about: [sam] }),
    `${WHEN} · Reply by Friday, May 9 at 9:00 PM · Sam is invited too`,
  );
});

Deno.test("the household part names one, two, three or more people, or nobody when a name is missing", () => {
  assertEquals(body({ about: [sam] }), `${WHEN} · Sam is invited too`);
  assertEquals(body({ about: [sam, sue] }), `${WHEN} · Sam and Sue are invited too`);
  assertEquals(body({ about: [sam, sue, al] }), `${WHEN} · Sam, Sue and Al are invited too`);
  assertEquals(body({ about: [sam, sue, al, { id: "j", name: "Jo" }] }), `${WHEN} · Sam, Sue, Al and Jo are invited too`);
  assertEquals(body({ about: [sam, unnamed] }), `${WHEN} · Someone in your household is invited too`);
  assertEquals(body({ about: [{ id: "b", name: "  " }] }), `${WHEN} · Someone in your household is invited too`);
});

Deno.test("the email's household line is a sentence, and there is none without anyone", () => {
  assertEquals(invitedTooLine([]), null);
  assertEquals(invitedTooLine([sam]), "Sam is invited too.");
  assertEquals(invitedTooLine([sam, sue]), "Sam and Sue are invited too.");
  assertEquals(invitedTooLine([sam, sue, al]), "Sam, Sue and Al are invited too.");
  assertEquals(invitedTooLine([unnamed]), "Someone in your household is invited too.");
});

Deno.test("the link names one person with a name, and the household otherwise", () => {
  assertEquals(answerForLabel([sam]), "Answer for Sam");
  assertEquals(answerForLabel([sam, sue]), "Answer for your household");
  assertEquals(answerForLabel([unnamed]), "Answer for your household");
});

Deno.test("Repeats is the form's word at the number 1, and names the number above it", () => {
  const all = ["daily", "weekly", "monthly", "yearly"];
  assertEquals(all.map((f) => repeatsLabel(f, 1)), ["Daily", "Weekly", "Monthly", "Yearly"]);
  assertEquals(all.map((f) => repeatsLabel(f, null)), ["Daily", "Weekly", "Monthly", "Yearly"]);
  assertEquals(all.map((f) => repeatsLabel(f, 2)), ["Every 2 days", "Every 2 weeks", "Every 2 months", "Every 2 years"]);
  assertEquals(repeatsLabel("weekly", 26), "Every 26 weeks");
});

Deno.test("Repeats is left out for an event that does not repeat, an unknown rule and a number below 1", () => {
  assertEquals(repeatsLabel(null, 1), null);
  assertEquals(repeatsLabel(null, 2), null);
  assertEquals(repeatsLabel("hourly", 1), null);
  assertEquals(repeatsLabel("hourly", 2), null);
  assertEquals(repeatsLabel("weekly", 0), null);
});
