// The Resend request body of the invitation to a new event, in the church's
// branding. Kept out of send-announcement-pushes/index.ts, which no test can
// import.

import { type BrandingDefaults, formatFromHeader, resolveEmailBranding } from "./branding.ts";
import { eventInvitationEmail, greetingName } from "./email-html.ts";
import { answerForLabel, invitedTooLine, repeatsLabel } from "./event-invitation-text.ts";
import type { InvitationEmailBuilder } from "./event-invitations.ts";
import { answerForLink, answerLink } from "./event-reply-link.ts";
import { formatReminderDate } from "./event-time.ts";
import type { Org } from "./orgs.ts";

export function invitationEmails(org: Org, defaults: BrandingDefaults, siteUrl: string): InvitationEmailBuilder {
  const branding = resolveEmailBranding(org.branding, defaults, org.id, org.org_email_domains[0] ?? null);
  return (event, person, eventUrl) => {
    const line = invitedTooLine(person.about);
    const email = eventInvitationEmail({
      orgName: branding.orgName,
      accent: branding.accent,
      name: greetingName(person.preferred_name, person.first_name),
      groupName: event.group_name,
      title: event.title,
      dateLabel: formatReminderDate(event.starts_at, org.timezone),
      location: event.location,
      replyByLabel: event.reply_by ? formatReminderDate(event.reply_by, org.timezone) : null,
      repeatsLabel: repeatsLabel(event.recurrence_frequency, event.recurrence_interval),
      repeats: event.recurrence_frequency !== null,
      answers: event.asks
        ? [
          { label: "Going", url: answerLink(eventUrl, "yes") },
          { label: "Maybe", url: answerLink(eventUrl, "maybe") },
          { label: "Can't go", url: answerLink(eventUrl, "no") },
        ]
        : [],
      eventUrl,
      household: line
        ? { line, linkLabel: answerForLabel(person.about), url: answerForLink(eventUrl, person.about.map((p) => p.id)) }
        : null,
      settingsUrl: `${siteUrl}/settings`,
    });
    // Raw REST body, so the Reply-To field is snake_case `reply_to`.
    return {
      from: formatFromHeader(branding.orgName, branding.fromAddress),
      to: person.email,
      subject: email.subject,
      html: email.html,
      ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
    };
  };
}
