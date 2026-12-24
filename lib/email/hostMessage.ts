import { formatFromHeader, type EmailBranding } from "@/lib/email/identity";
import { sendEmail, type SendDeps } from "@/lib/email/send";
import { eventHostMessageEmail } from "@/supabase/functions/_shared/email-html";

export interface HostMessageEmail {
  to: string;
  /** The reader's greeting name. */
  name: string | null;
  title: string;
  dateLabel: string;
  host: string | null;
  /** The host's own address, which a reply goes to. */
  replyTo: string;
  forLine: string | null;
  message: string;
  eventUrl: string;
  branding: EmailBranding;
}

/** Whom the email is for, so it waits, lapses and goes with their account, and goes once. */
export interface HostMessageTarget {
  orgId: string;
  messageId: string;
  readerId: string;
  /** Set only for a message sent before its date ended. */
  expiresAt?: Date;
}

/** Sends a host's message to one reader. True when it waits for the daily limit to reset. */
export async function sendHostMessageEmail(
  email: HostMessageEmail,
  target: HostMessageTarget,
  deps: SendDeps = {},
): Promise<boolean> {
  const b = email.branding;
  const { subject, html } = eventHostMessageEmail({
    orgName: b.orgName,
    accent: b.accent,
    name: email.name,
    title: email.title,
    dateLabel: email.dateLabel,
    host: email.host,
    forLine: email.forLine,
    message: email.message,
    eventUrl: email.eventUrl,
    settingsUrl: `${b.baseUrl}/settings`,
  });
  const { error, queued } = await sendEmail(
    { from: formatFromHeader(b.orgName, b.fromAddress), to: email.to, replyTo: email.replyTo, subject, html },
    {
      ...deps,
      idempotencyKey: `event-message/${target.messageId}/${target.readerId}`,
      queue: { orgId: target.orgId, profileId: target.readerId, expiresAt: target.expiresAt },
    },
  );
  if (error) throw error;
  return queued === true;
}
