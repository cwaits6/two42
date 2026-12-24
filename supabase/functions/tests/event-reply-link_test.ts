// What an emailed link can ask the event page for, built and read back.

import { assertEquals } from "jsr:@std/assert@1";
import { answerForLink, answerLink, linkAnswer, linkPeople } from "../_shared/event-reply-link.ts";

const SAM = "11111111-1111-4111-8111-111111111111";
const SUE = "22222222-2222-4222-8222-222222222222";
const read = (url: string, name: string) => new URL(url).searchParams.get(name);

Deno.test("a link keeps the date it opens on and reads back as what it asks", () => {
  const page = "https://two42.example/g/g1/calendar/e1";
  const dated = `${page}?occurrence=2026-11-05T01%3A00%3A00.000Z`;
  for (const answer of ["yes", "maybe", "no"] as const) {
    assertEquals(linkAnswer(read(answerLink(dated, answer), "reply")), answer);
  }
  assertEquals(read(answerLink(dated, "yes"), "occurrence"), "2026-11-05T01:00:00.000Z");
  assertEquals(linkPeople(read(answerForLink(page, [SAM, SUE]), "for")), [SAM, SUE]);
});

Deno.test("anything else asks for nothing", () => {
  for (const value of [undefined, null, "", "YES", "going", ["yes", "no"]]) assertEquals(linkAnswer(value), null);
  for (const value of [undefined, null, "", "sam", ["a"]]) assertEquals(linkPeople(value), []);
  assertEquals(linkPeople(`${SAM.toUpperCase()},x,${SAM},../..,${SUE}`), [SAM, SUE]);
});

Deno.test("a link names no more people than a household could hold", () => {
  const many = Array.from({ length: 100 }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`);
  assertEquals(linkPeople(many.join(",")).length, 30);
});
