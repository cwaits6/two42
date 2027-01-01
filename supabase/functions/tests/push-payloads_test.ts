// The notification data the sender builds (PushData in
// supabase/functions/_shared/expo-push.ts) against the example payloads in
// mobile/src/push/payloads.json, which the phone app routes (PushPayload in
// mobile/src/push/routing.ts).

import { assertEquals } from "jsr:@std/assert@1";
import payloads from "../../../mobile/src/push/payloads.json" with { type: "json" };
import { announcementNotice } from "../_shared/announcement-pushes.ts";
import { type ClaimedHost, eachNotices, netAnswers } from "../_shared/event-answer-notices.ts";
import { invitationPush } from "../_shared/event-invitations.ts";
import { eventPushNotice } from "../_shared/event-reminders.ts";
import { spotPushNotice } from "../_shared/event-spot-notices.ts";
import { messageNotice } from "../_shared/message-pushes.ts";
import { servingPushNotice } from "../_shared/serving-push.ts";
import { supperPushNotice } from "../_shared/supper-push.ts";
import { type FamilyNotice, familyPush } from "../_shared/family-notices.ts";
import { type TeamRequestNotice, teamRequestPush } from "../_shared/team-request-notices.ts";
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
  | { kind: "event_reminder"; groupId: string; eventId: string; occurrence?: string; messageId?: string }
  | { kind: "announcement"; groupId: string; announcementId: string }
  | { kind: "message"; conversationId: string; seq: number; ciphertext?: string }
  | { kind: "serving"; groupId: string; teamId: string }
  | { kind: "supper_club"; groupId: string }
  | { kind: "team_request"; groupId: string; teamId: string }
  | { kind: "family_request"; groupId: string };
// @ts-expect-error Drifted is not the sender's format
true satisfies Same<PushData, Drifted>;

// A kind in PushData with no example fails type checking: add the example to
// mobile/src/push/payloads.json and its route to mobile/src/push/routing.ts.
payloads satisfies Record<PushData["kind"], unknown>;

// Every other notice about an event carries no message; the web app's own test covers the one that does.
const { kind, groupId, eventId, occurrence } = payloads.event_reminder;
const aboutEvent = { kind, groupId, eventId, occurrence };

Deno.test("an event reminder carries the example event_reminder payload", () => {
  const example = aboutEvent;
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

Deno.test("an invitation to a new event carries the payload installed apps open the event page for, and no answer", () => {
  const event = {
    id: aboutEvent.eventId,
    group_id: aboutEvent.groupId,
    group_name: "Young families",
    title: "Bible study",
    location: null,
    starts_at: aboutEvent.occurrence,
    date_event_id: null,
    asks: true,
    reply_by: null,
    recurrence_frequency: "monthly",
    recurrence_interval: 1,
  };
  const person = {
    profile_id: "ann", email: null, first_name: null, preferred_name: null, push_on: true, email_on: true, can_push: true, waited: false, about: [],
  };
  assertEquals<unknown>(invitationPush(event, person, "America/Chicago").data, aboutEvent);
  // Without the date for an event that does not repeat, which no app version needs to open the page.
  const single = Object.fromEntries(Object.entries(aboutEvent).filter(([field]) => field !== "occurrence"));
  assertEquals<unknown>(invitationPush({ ...event, recurrence_frequency: null }, person, "America/Chicago").data, single);
});

Deno.test("a moved-in notice carries the payload installed apps open the event page for", () => {
  // Without the date, which no app version needs to open the page.
  const example = Object.fromEntries(Object.entries(aboutEvent).filter(([field]) => field !== "occurrence"));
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

Deno.test("an answer to a host's event carries the payload installed apps open the event page for", () => {
  const example = aboutEvent;
  const day = "2026-11-10";
  const host: ClaimedHost = {
    host_id: "lee",
    email: null,
    can_push: true,
    can_email: false,
    tells: [{
      change: 1, event: example.eventId, date: day, person: "ann", save: "s", known: false, notice: null, pushed: false,
      changes: { [day]: ["none", "yes"] },
    }],
    people: [],
    events: [{ id: example.eventId, group: example.groupId, title: "Bible study", repeats: true, next: null }],
    dates: [{
      event: example.eventId, date: day, edited: null, title: "Bible study", starts_at: example.occurrence, ends_at: example.occurrence,
    }],
  };
  const [notice] = eachNotices(host, netAnswers(host.tells), {
    org: { id: "o", name: "o", timezone: "America/Chicago", branding: null, org_email_domains: [] },
    siteUrl: "",
    now: new Date(),
    build: { each: () => ({}), summary: () => ({}) },
  });
  assertEquals<unknown>(notice.push?.data, example);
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

Deno.test("a serving notice carries the example serving payload", () => {
  const example = payloads.serving;
  const notice = servingPushNotice(
    { profileId: "ann", groupId: example.groupId, teamId: example.teamId, teamName: "Greeters" },
    "You're serving on Sunday, November 8, 2026.",
  );
  assertEquals<unknown>(notice.data, example);
});

Deno.test("a Supper club notice carries the example supper_club payload", () => {
  const example = payloads.supper_club;
  const notice = supperPushNotice("ann", example.groupId, { title: "Supper tomorrow", body: "Saturday, January 9." });
  assertEquals<unknown>(notice.data, example);
});

Deno.test("each notice about a request to join a team carries the example team_request payload", () => {
  const example = payloads.team_request;
  for (const kind of ["asked", "approved", "declined"] as const) {
    const notice: TeamRequestNotice = {
      id: "n",
      kind,
      recipient_id: "ann",
      email: null,
      push_on: true,
      email_on: false,
      can_push: true,
      waited: false,
      team_id: example.teamId,
      team_name: "Greeters",
      group_id: example.groupId,
      group_name: "Young families",
      asker_first_name: "Sam",
      asker_last_name: "Lee",
      asker_preferred_name: null,
    };
    assertEquals<unknown>(teamRequestPush(notice).data, example);
  }
});

Deno.test("each notice about a family link carries the example family_request payload", () => {
  for (const kind of ["asked", "accepted"] as const) {
    const notice: FamilyNotice = {
      id: "n",
      kind,
      recipient_id: "ann",
      email: null,
      push_on: true,
      email_on: false,
      can_push: true,
      waited: false,
      recipient_is: kind === "asked" ? "child" : null,
      person_first_name: "Sam",
      person_last_name: "Lee",
      person_preferred_name: null,
      person_suffix: null,
    };
    assertEquals<unknown>(familyPush(notice).data, payloads.family_request);
  }
});
