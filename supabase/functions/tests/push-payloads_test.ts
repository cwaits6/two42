// The notification data the sender builds (PushData in
// supabase/functions/_shared/expo-push.ts) against the example payloads in
// mobile/src/push/payloads.json, which the phone app routes (PushPayload in
// mobile/src/push/routing.ts).

import { assertEquals } from "jsr:@std/assert@1";
import payloads from "../../../mobile/src/push/payloads.json" with { type: "json" };
import { announcementNotice } from "../_shared/announcement-pushes.ts";
import { eventPushNotice } from "../_shared/event-reminders.ts";
import { spotPushNotice } from "../_shared/event-spot-notices.ts";
import { messageNotice } from "../_shared/message-pushes.ts";
import type { PushData } from "../_shared/expo-push.ts";
// Resolves only while routing.ts imports nothing; if it gains an import, move PushPayload to a file of its own.
import type { PushPayload } from "../../../mobile/src/push/routing.ts";

// True only when each type is assignable to the other; the tuples stop a union from distributing.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// The app must route exactly what the sender writes: a change to either type fails type checking here.
true satisfies Same<PushData, PushPayload>;

// A format that differs from the sender's only in its last member must not pass. If the comparison
// stops telling them apart, the directive below goes unused and type checking fails.
type Drifted =
  | { kind: "event_reminder"; groupId: string; eventId: string; occurrence?: string }
  | { kind: "announcement"; groupId: string; announcementId: string }
  | { kind: "message"; conversationId: string; seq: string; ciphertext?: string };
// @ts-expect-error Drifted is not the sender's format
true satisfies Same<PushData, Drifted>;

// A kind in PushData with no example fails type checking: add the example to
// mobile/src/push/payloads.json and its route to mobile/src/push/routing.ts.
payloads satisfies Record<PushData["kind"], unknown>;

Deno.test("an event reminder carries the example event_reminder payload", () => {
  const example = payloads.event_reminder;
  const notice = eventPushNotice(
    {
      message: "reminder",
      profileId: "ann",
      about: [],
      date: {
        groupId: example.groupId,
        recordEventId: example.eventId,
        occurrenceDate: "2026-11-10",
        replyEventId: null,
        linkPath: "",
        startIso: example.occurrence,
        title: "Bible study",
        location: null,
        remind: true,
        ask: true,
        replyByIso: null,
        occurrenceIso: example.occurrence,
      },
    },
    "America/Chicago",
  );
  assertEquals<unknown>(notice.data, example);
});

Deno.test("a moved-in notice carries the payload installed apps open the event page for", () => {
  // Without the date, which no app version needs to open the page.
  const example = Object.fromEntries(Object.entries(payloads.event_reminder).filter(([field]) => field !== "occurrence"));
  for (const about_recipient of [true, false]) {
    const notice = spotPushNotice(
      {
        notice_id: "n",
        event_id: example.eventId,
        occurrence_date: "2026-11-10",
        edited_id: null,
        group_id: example.groupId,
        title: "Bible study",
        starts_at: "2026-11-11T01:00:00+00:00",
        about_recipient,
        moved_first_name: "Sam",
        moved_preferred_name: null,
        recipient_id: "ann",
        email: null,
        first_name: null,
        preferred_name: null,
      },
      "America/Chicago",
    );
    assertEquals<unknown>(notice.data, example);
  }
});

Deno.test("an announcement carries the example announcement payload", () => {
  const example = payloads.announcement;
  const notice = announcementNotice(
    { id: example.announcementId, group_id: example.groupId, title: "Potluck", author_id: null, content: "[]", groups: { name: "Hillside" } },
    "ann",
  );
  assertEquals<unknown>(notice.data, example);
});

Deno.test("a message carries the example message payload", () => {
  const example = payloads.message;
  const notice = messageNotice(
    {
      id: "m",
      conversation_id: example.conversationId,
      seq: example.seq,
      content_type: "application",
      notify: true,
      ciphertext: "\\x68656c6c6f",
    },
    "ann",
    example.ciphertext,
  );
  assertEquals<unknown>(notice.data, example);
});
