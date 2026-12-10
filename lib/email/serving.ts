/**
 * Serving signup emails. Email is the front door for this feature — every
 * message deep-links straight to the action it asks for.
 */
import {
  formatFromHeader,
  resolveRequestEmailBranding,
  type EmailBranding,
} from "@/lib/email/identity";
import { formatServiceDateWithYear } from "@/lib/serving/dates";
import {
  button,
  cancelTurn,
  emailLayout,
  escapeHtml,
  factLines,
  greeting,
  heading,
  openDateRows,
  panel,
  paragraph,
  stopServingEmails,
  strong,
  viewSchedule,
} from "@/supabase/functions/_shared/email-html";
import type { ServingUnsubscribe } from "@/supabase/functions/_shared/serving-unsubscribe";
import { logError } from "@/lib/log";
import { queueUnder, sendEmail } from "@/lib/email/send";
import type { CreateEmailOptions } from "resend";

export async function sendServingConfirmationEmail(opts: {
  to: string;
  name: string | null;
  teamName: string;
  serviceDate: string;
  attendeesLabel: string;
  cancelUrl: string;
  icsContent: string;
  branding?: EmailBranding;
}) {
  const b = opts.branding ?? (await resolveRequestEmailBranding());
  const dateLabel = formatServiceDateWithYear(opts.serviceDate);
  const { error } = await sendEmail({
    from: formatFromHeader(b.orgName, b.fromAddress),
    to: opts.to,
    ...(b.replyTo ? { replyTo: b.replyTo } : {}),
    subject: `You're signed up: ${opts.teamName}, ${dateLabel}`,
    html: emailLayout(
      b.orgName,
      `${heading("You're signed up")}
${paragraph(`${greeting(opts.name)} thank you for serving with ${strong(opts.teamName)}.`)}
${panel(factLines([["When", dateLabel], ["Who", opts.attendeesLabel]]))}
${paragraph("A calendar file is attached so you can add this date to your calendar.")}
${cancelTurn(opts.cancelUrl, b.accent)}`,
    ),
    attachments: [
      {
        filename: `serving-${opts.serviceDate}.ics`,
        content: Buffer.from(opts.icsContent).toString("base64"),
      },
    ],
  }, queueUnder(b));

  if (error) {
    logError("Failed to send serving confirmation email", error);
    throw error;
  }
}

/** Tells someone a leader or team lead put them on a date. */
export async function sendServingAssignedEmail(opts: {
  to: string;
  name: string | null;
  teamName: string;
  serviceDate: string;
  /** Who filled the date; null reads as "a leader". */
  assignedByName: string | null;
  /** Null for someone who could not open it: they are told who to ask instead. */
  cancelUrl: string | null;
  icsContent: string;
  /** For a member without an account: the link and headers that stop serving emails. */
  unsubscribe?: ServingUnsubscribe | null;
  branding?: EmailBranding;
}) {
  const b = opts.branding ?? (await resolveRequestEmailBranding());
  const dateLabel = formatServiceDateWithYear(opts.serviceDate);
  const by = opts.assignedByName ? escapeHtml(opts.assignedByName) : "a leader";
  const { error } = await sendEmail({
    from: formatFromHeader(b.orgName, b.fromAddress),
    to: opts.to,
    ...(b.replyTo ? { replyTo: b.replyTo } : {}),
    subject: `You're serving: ${opts.teamName}, ${dateLabel}`,
    ...(opts.unsubscribe ? { headers: opts.unsubscribe.headers } : {}),
    html: emailLayout(
      b.orgName,
      `${heading("You're serving")}
${paragraph(`${greeting(opts.name)} ${by} added you to serve with ${strong(opts.teamName)}.`)}
${panel(factLines([["When", dateLabel]]))}
${paragraph("A calendar file is attached so you can add this date to your calendar.")}
${
  opts.cancelUrl
    ? cancelTurn(opts.cancelUrl, b.accent)
    : paragraph(`If you can't serve that day, tell ${by}.`)
}${opts.unsubscribe ? `\n${stopServingEmails(opts.unsubscribe.url)}` : ""}`,
    ),
    attachments: [
      {
        filename: `serving-${opts.serviceDate}.ics`,
        content: Buffer.from(opts.icsContent).toString("base64"),
      },
    ],
  }, queueUnder(b));

  if (error) {
    // A provider's message can echo the address.
    logError("Failed to send serving assigned email", error);
    throw error;
  }
}

/** Quiet heads-up to a team leader when a signup is cancelled. */
export async function sendServingCancelNoticeEmail(opts: {
  to: string;
  leaderName: string | null;
  memberLabel: string;
  teamName: string;
  serviceDate: string;
  servingUrl: string;
  branding?: EmailBranding;
}) {
  const b = opts.branding ?? (await resolveRequestEmailBranding());
  const dateLabel = formatServiceDateWithYear(opts.serviceDate);
  const { error } = await sendEmail({
    from: formatFromHeader(b.orgName, b.fromAddress),
    to: opts.to,
    ...(b.replyTo ? { replyTo: b.replyTo } : {}),
    subject: `${opts.teamName}: ${dateLabel} is open again`,
    html: emailLayout(
      b.orgName,
      `${heading("A date opened up")}
${paragraph(`${greeting(opts.leaderName)} ${strong(opts.memberLabel)} can no longer serve with ${strong(opts.teamName)} on ${strong(dateLabel)}, so that date is open again.`)}
${button(opts.servingUrl, "View schedule", b.accent)}`,
    ),
  }, queueUnder(b));

  if (error) {
    // A provider's message can echo the address.
    logError("Failed to send serving cancel notice", error);
    throw error;
  }
}

export interface ServingBroadcastEmail {
  to: string;
  name: string | null;
  teamName: string;
  fromName: string;
  message?: string;
  openDates: { date: string; url: string }[];
  scheduleUrl: string;
  /** For a member without an account: the link and headers that stop serving emails. */
  unsubscribe?: ServingUnsubscribe | null;
  branding?: EmailBranding;
}

/** Leader broadcast listing the open dates, each with its own action link. */
export async function servingBroadcastPayload(opts: ServingBroadcastEmail): Promise<CreateEmailOptions> {
  const b = opts.branding ?? (await resolveRequestEmailBranding());
  return {
    from: formatFromHeader(b.orgName, b.fromAddress),
    to: opts.to,
    ...(b.replyTo ? { replyTo: b.replyTo } : {}),
    subject: `${opts.teamName}: dates that still need someone`,
    ...(opts.unsubscribe ? { headers: opts.unsubscribe.headers } : {}),
    html: emailLayout(
      b.orgName,
      `${heading("Can you take one of these dates?")}
${paragraph(`${greeting(opts.name)} ${escapeHtml(opts.fromName)} is looking for someone from ${strong(opts.teamName)} to take the dates below. Choose a date to sign up.`)}
${opts.message ? paragraph(escapeHtml(opts.message)) : ""}
${openDateRows(
  opts.openDates.map(({ date, url }) => ({ dateLabel: formatServiceDateWithYear(date), url })),
  b.accent
)}
${viewSchedule(opts.scheduleUrl)}${opts.unsubscribe ? `\n${stopServingEmails(opts.unsubscribe.url)}` : ""}`,
    ),
  };
}

/**
 * Sends the broadcast, or keeps it for after the quota resets: answers true
 * when it was kept. Throws when it was neither.
 */
export async function sendServingBroadcastEmail(
  opts: ServingBroadcastEmail,
  target: { profileId: string; expiresAt: Date } | undefined = undefined,
): Promise<boolean> {
  const b = opts.branding ?? (await resolveRequestEmailBranding());
  const payload = await servingBroadcastPayload({ ...opts, branding: b });
  const { error, queued } = await sendEmail(payload, queueUnder(b, target));

  if (error) {
    logError("Failed to send serving broadcast email", error);
    throw error;
  }
  return queued === true;
}
