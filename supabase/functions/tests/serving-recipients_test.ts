import { assertEquals } from "jsr:@std/assert@1";
import {
  isOpenDatesRecipient,
  isServingReminderRecipient,
  takesOpenDatesEmail,
  takesOpenDatesPush,
} from "../_shared/serving-recipients.ts";

const approved = { email: "a@example.com", role: "member", email_announcements: true };

Deno.test("serving reminder goes to an approved attendee with an email", () => {
  assertEquals(isServingReminderRecipient(approved), true);
});

Deno.test("serving reminder skips a pending attendee", () => {
  assertEquals(isServingReminderRecipient({ ...approved, role: "pending" }), false);
});

Deno.test("serving reminder skips a missing profile or email", () => {
  assertEquals(isServingReminderRecipient(null), false);
  assertEquals(isServingReminderRecipient({ ...approved, email: null }), false);
});

Deno.test("serving reminder skips an attendee with the serving email switch off", () => {
  assertEquals(isServingReminderRecipient({ ...approved, email_announcements: false }), false);
});

const member = { ...approved, has_login: true };

Deno.test("the open dates go to a team member with an address or an account", () => {
  assertEquals(isOpenDatesRecipient(member), true);
  assertEquals(isOpenDatesRecipient({ ...member, email: null }), true);
  assertEquals(isOpenDatesRecipient({ ...member, has_login: false }), true);
  assertEquals(isOpenDatesRecipient({ ...member, email: null, has_login: false }), false);
  assertEquals(isOpenDatesRecipient({ ...member, email: null, has_login: null }), false);
  assertEquals(isOpenDatesRecipient(null), false);
});

Deno.test("the open dates skip a pending team member, by push and by email", () => {
  const pending = { ...member, role: "pending" };
  assertEquals(isOpenDatesRecipient(pending), false);
  assertEquals(takesOpenDatesEmail(pending), false);
  assertEquals(takesOpenDatesPush(pending, true), false);
});

Deno.test("a member with the serving email switch off still takes the open dates by push", () => {
  const emailOff = { ...member, email_announcements: false };
  assertEquals(isOpenDatesRecipient(emailOff), true);
  assertEquals(takesOpenDatesEmail(emailOff), false);
  assertEquals(takesOpenDatesPush(emailOff, true), true);
});

Deno.test("the open-dates push needs an account and the serving Push choice, which starts on", () => {
  assertEquals(takesOpenDatesPush(member, undefined), true);
  assertEquals(takesOpenDatesPush(member, true), true);
  assertEquals(takesOpenDatesPush(member, false), false);
  assertEquals(takesOpenDatesPush({ ...member, has_login: false }, true), false);
  assertEquals(takesOpenDatesPush({ ...member, has_login: null }, undefined), false);
});

Deno.test("the open-dates email needs an address and the serving Email choice", () => {
  assertEquals(takesOpenDatesEmail(member), true);
  assertEquals(takesOpenDatesEmail({ ...member, email: null }), false);
});
