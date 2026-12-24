// The email each event message becomes: which one, and where its links go.

import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { noticeExpiry, noticeSend, renderNotice } from "../_shared/event-notice-email.ts";
import type { EventMessage, EventNotice } from "../_shared/event-reminders.ts";

const START = "2026-11-10T01:00:00.000Z";
const REPLY_BY = "2026-11-07T03:00:00.000Z";
const SAM = "a0000000-0000-4000-8000-000000000001";
const PAGE = `https://two42.example/g/g1/calendar/s1?occurrence=${encodeURIComponent(START)}`;

const notice = (message: EventMessage, about: EventNotice["about"] = [], replyByIso: string | null = null): EventNotice => ({
  orgId: "o1",
  message,
  profileId: "p1",
  email: "dana@example.test",
  firstName: "Dana",
  preferredName: null,
  about,
  date: {
    groupId: "g1",
    recordEventId: "s1",
    occurrenceDate: "2026-11-09",
    replyEventId: null,
    linkPath: `/calendar/s1?occurrence=${encodeURIComponent(START)}`,
    startIso: START,
    title: "Potluck",
    location: null,
    remind: message === "reminder",
    ask: message !== "reminder",
    replyByIso,
    occurrenceIso: START,
  },
});

/** The subject, and every link by its label. */
function rendered(of: EventNotice) {
  const { subject, html } = renderNotice(of, {
    siteUrl: "https://two42.example",
    timeZone: "America/Chicago",
    branding: { orgName: "Hillside", accent: "#B85C38" },
  });
  const links = Object.fromEntries(
    [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => [
      label.replace(/&#39;/g, "'"),
      href.replace(/&amp;/g, "&"),
    ]),
  );
  return { subject, links, html };
}

const SETTINGS = { Settings: "https://two42.example/settings" };
const ANSWERS = { Going: `${PAGE}&reply=yes`, Maybe: `${PAGE}&reply=maybe`, "Can't go": `${PAGE}&reply=no` };

Deno.test("each answer button in a request opens the date with its own answer", () => {
  const { subject, links, html } = rendered(notice("request", [], REPLY_BY));
  assertEquals(subject, "Are you going? Potluck on Monday, November 9 at 7:00 PM");
  assertEquals(links, { ...ANSWERS, ...SETTINGS });
  assertStringIncludes(html, "Friday, November 6 at 9:00 PM");
});

Deno.test("a request that names the household also links to answer for them", () => {
  assertEquals(rendered(notice("request", [{ id: SAM, name: "Sam" }])).links, {
    ...ANSWERS,
    "Answer for Sam": `${PAGE}&for=${SAM}`,
    ...SETTINGS,
  });
});

Deno.test("a message about the household alone has only their link", () => {
  const { subject, links } = rendered(notice("household", [{ id: SAM, name: "Sam" }]));
  assertEquals(subject, "Is Sam going? Potluck on Monday, November 9 at 7:00 PM");
  assertEquals(links, { "Answer for Sam": `${PAGE}&for=${SAM}`, ...SETTINGS });
});

Deno.test("a reminder opens the date and asks for no answer of the reader's own", () => {
  const { links } = rendered(notice("reminder", [{ id: SAM, name: "Sam" }]));
  assertEquals(Object.values(links).sort(), [PAGE, `${PAGE}&for=${SAM}`, SETTINGS.Settings].sort());
});

Deno.test("a held-back request is no use past the reply-by date, and a reminder until the start", () => {
  assertEquals(noticeExpiry(notice("request", [], REPLY_BY)).toISOString(), REPLY_BY);
  assertEquals(noticeExpiry(notice("household", [], REPLY_BY)).toISOString(), REPLY_BY);
  assertEquals(noticeExpiry(notice("reminder", [], REPLY_BY)).toISOString(), START);
  assertEquals(noticeExpiry(notice("request")).toISOString(), START);
});

Deno.test("each email is sent with the event's own row and the date, so a held-back one can be checked", () => {
  const branding = {
    orgName: "Hillside",
    accent: "#B85C38",
    fromAddress: "noreply@two42.example",
    replyTo: "office@hillside.example",
  };
  const about = [{ id: SAM, name: "Sam" }];
  for (const message of ["reminder", "request", "household"] as const) {
    const of = notice(message, about, REPLY_BY);
    // A date edited on its own: the record is still kept under the event.
    of.date.replyEventId = "edited";
    const email = noticeSend(of, {
      apiKey: "k",
      siteUrl: "https://two42.example",
      timeZone: "America/Chicago",
      branding,
    });
    assertEquals(email.event, { eventId: "s1", occurrenceDate: "2026-11-09", message, about: [SAM] });
    assertEquals([email.orgId, email.profileId, email.refId], ["o1", "p1", "p1"]);
    assertEquals(email.expiresAt, noticeExpiry(of));
    assertEquals([email.payload.to, email.payload.reply_to], ["dana@example.test", "office@hillside.example"]);
  }
});
