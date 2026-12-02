// The notification data the sender builds against the example payloads in
// mobile/src/push/payloads.json, which the phone app's tests route. Either
// side changing the shape without the other fails one of the two suites.

import { assertEquals } from "jsr:@std/assert@1";
import payloads from "../../../mobile/src/push/payloads.json" with { type: "json" };
import { announcementNotice } from "../_shared/announcement-pushes.ts";
import { eventReminderNotice } from "../_shared/event-reminders.ts";

Deno.test("an event reminder carries the example event_reminder payload", () => {
  const example = payloads.event_reminder;
  const notice = eventReminderNotice(
    {
      orgId: "o",
      profileId: "ann",
      email: "ann@example.test",
      firstName: "Ann",
      preferredName: null,
      date: {
        groupId: example.groupId,
        recordEventId: "series",
        occurrenceDate: "2026-11-10",
        replyEventId: example.eventId,
        linkPath: "/events/series?date=2026-11-10",
        startIso: "2026-11-11T01:00:00Z",
        title: "Bible study",
        location: null,
      },
    },
    "America/Chicago",
  );
  assertEquals<unknown>(notice.data, example);
});

Deno.test("an announcement carries the example announcement payload", () => {
  const example = payloads.announcement;
  const notice = announcementNotice(
    { id: example.announcementId, group_id: example.groupId, title: "Potluck", author_id: null, groups: { name: "Hillside" } },
    "ann",
  );
  assertEquals<unknown>(notice.data, example);
});
