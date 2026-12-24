// Which email each event message becomes, and the links in it. Kept out of
// send-event-reminders/index.ts, which no test can import.

import type { EmailBranding } from "./branding.ts";
import {
  eventHouseholdEmail,
  eventReminderEmail,
  eventRequestEmail,
  greetingName,
  type RenderedEmail,
} from "./email-html.ts";
import { householdClause, householdHeading, householdNote } from "./event-notice-text.ts";
import type { EventNotice } from "./event-reminders.ts";
import { answerLink } from "./event-reply-link.ts";
import { formatReminderDate } from "./event-time.ts";

export function renderNotice(
  notice: EventNotice,
  { siteUrl, timeZone, branding }: {
    siteUrl: string;
    timeZone: string;
    branding: Pick<EmailBranding, "orgName" | "accent">;
  },
): RenderedEmail {
  const { date, message, about } = notice;
  const eventUrl = `${siteUrl}/g/${date.groupId}${date.linkPath}`;
  const shared = {
    orgName: branding.orgName,
    accent: branding.accent,
    name: greetingName(notice.preferredName, notice.firstName),
    title: date.title,
    dateLabel: formatReminderDate(date.startIso, timeZone),
    location: date.location,
    settingsUrl: `${siteUrl}/settings`,
  };
  const household = householdNote(about, eventUrl);
  if (message === "reminder") return eventReminderEmail({ ...shared, eventUrl, household });
  const replyByLabel = date.replyByIso ? formatReminderDate(date.replyByIso, timeZone) : null;
  if (message === "household" && household) {
    return eventHouseholdEmail({
      ...shared,
      replyByLabel,
      headline: householdHeading(about),
      clause: householdClause(about),
      household,
    });
  }
  return eventRequestEmail({
    ...shared,
    replyByLabel,
    answers: [
      { label: "Going", url: answerLink(eventUrl, "yes") },
      { label: "Maybe", url: answerLink(eventUrl, "maybe") },
      { label: "Can't go", url: answerLink(eventUrl, "no") },
    ],
    household,
  });
}

/** When a held-back email is no use any more: at the start, or for a request at the reply-by date before it. */
export function noticeExpiry({ date, message }: Pick<EventNotice, "date" | "message">): Date {
  return new Date(message !== "reminder" && date.replyByIso ? date.replyByIso : date.startIso);
}
