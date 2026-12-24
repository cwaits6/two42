import { formatFromHeader, type EmailBranding } from "@/lib/email/identity";
import { sendEmail, type SendResult } from "@/lib/email/send";
import { noticeEmailText, type Notice, type NoticeReader } from "@/lib/events/noticeText";
import { groupPath } from "@/lib/groups/active";
import { eventNoticeEmail, greetingName } from "@/supabase/functions/_shared/email-html";

/** When a kept email is no use any more: the start of the date it shows, or of the one the reader had. */
export function noticeExpiry({ facts }: Pick<NoticeReader, "facts">): Date | undefined {
  const at = facts.starts ?? facts.was_starts;
  return at ? new Date(at) : undefined;
}

function eventUrl(baseUrl: string, groupId: string, { event_id: eventId, occurrence }: NoticeReader["facts"]): string | null {
  if (!eventId) return null;
  const query = occurrence ? `?occurrence=${encodeURIComponent(new Date(occurrence).toISOString())}` : "";
  return `${baseUrl}${groupPath(groupId, `/calendar/${eventId}${query}`)}`;
}

/**
 * One reader's email that an event changed, was cancelled or is back on. Over the daily limit it is kept
 * until the reset, or refused when its date starts first. The key makes Resend send it once.
 */
export function sendEventNoticeEmail(
  notice: Notice,
  noticeId: string,
  reader: NoticeReader & { email: string },
  branding: EmailBranding & { orgId: string },
): Promise<SendResult> {
  const { subject, html } = eventNoticeEmail({
    ...noticeEmailText(notice, reader),
    orgName: branding.orgName,
    accent: branding.accent,
    name: greetingName(reader.preferred_name, reader.first_name),
    eventUrl: eventUrl(branding.baseUrl, notice.group_id, reader.facts),
    settingsUrl: `${branding.baseUrl}/settings`,
  });
  return sendEmail(
    {
      from: formatFromHeader(branding.orgName, branding.fromAddress),
      to: reader.email,
      ...(branding.replyTo ? { replyTo: branding.replyTo } : {}),
      subject,
      html,
    },
    {
      idempotencyKey: `event-notice/${noticeId}/${reader.profile_id}`,
      queue: { orgId: branding.orgId, profileId: reader.profile_id, expiresAt: noticeExpiry(reader) },
    },
  );
}
