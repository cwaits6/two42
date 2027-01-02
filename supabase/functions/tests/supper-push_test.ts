// The words of a Supper club push. None carries an address, who is coming or
// what a person brings.

import { assertEquals } from "jsr:@std/assert@1";
import {
  rotationOffPush,
  supperMovedPush,
  supperOffPush,
  supperPushNotice,
  supperReminderPush,
  yourTablePush,
} from "../_shared/supper-push.ts";

Deno.test("your table names the next supper and its host", () => {
  assertEquals(yourTablePush("Spring Supper Club", { date: "Saturday, January 9 at 6:00 PM", host: "Henry and Chloe" }), {
    title: "Spring Supper Club: your table",
    body: "Your next supper is Saturday, January 9 at 6:00 PM, hosted by Henry and Chloe.",
  });
});

Deno.test("your table leaves out a host nobody has set", () => {
  for (const host of [null, undefined, ""]) {
    assertEquals(
      yourTablePush("Spring Supper Club", { date: "Saturday, January 9 at 6:00 PM", host }).body,
      "Your next supper is Saturday, January 9 at 6:00 PM.",
    );
  }
});

Deno.test("your table with no supper still to come says only that the table changed", () => {
  assertEquals(yourTablePush("Spring Supper Club", null), {
    title: "Spring Supper Club: your table",
    body: "Your table changed.",
  });
});

Deno.test("a moved supper gives the new time, the old one, and asks for the answer again", () => {
  assertEquals(supperMovedPush("Sunday, January 10 at 5:00 PM", "Saturday, January 9 at 6:00 PM"), {
    title: "Your supper moved",
    body: "Now Sunday, January 10 at 5:00 PM (was Saturday, January 9 at 6:00 PM). Please say again whether you're going.",
  });
});

Deno.test("a supper that is off names the rotation and the date", () => {
  assertEquals(supperOffPush("Spring Supper Club", "Saturday, January 9"), {
    title: "Your supper is off",
    body: "Spring Supper Club: your supper on Saturday, January 9 is off.",
  });
});

Deno.test("a deleted rotation says what is off for the person, naming only the rotation", () => {
  assertEquals(rotationOffPush("Spring Supper Club", "signed_up"), {
    title: "Supper club is off",
    body: "Spring Supper Club won't go ahead, so your sign-up is gone.",
  });
  assertEquals(rotationOffPush("Spring Supper Club", "supper"), {
    title: "Your suppers are off",
    body: "Spring Supper Club won't go ahead, so your suppers still to come are off.",
  });
  assertEquals(rotationOffPush("Spring Supper Club", "waiting"), {
    title: "Supper club is off",
    body: "Spring Supper Club won't go ahead, so you're no longer waiting for a table.",
  });
});

Deno.test("the reminder gives the time and the host", () => {
  assertEquals(supperReminderPush("Saturday, January 9 at 6:00 PM", "Henry and Chloe"), {
    title: "Supper tomorrow",
    body: "Saturday, January 9 at 6:00 PM, hosted by Henry and Chloe.",
  });
  assertEquals(supperReminderPush("Saturday, January 9 at 6:00 PM", null).body, "Saturday, January 9 at 6:00 PM.");
});

Deno.test("the push opens the group's Supper club page", () => {
  assertEquals(supperPushNotice("ann", "g1", { title: "T", body: "B" }), {
    profileId: "ann",
    title: "T",
    body: "B",
    data: { kind: "supper_club", groupId: "g1" },
  });
});
