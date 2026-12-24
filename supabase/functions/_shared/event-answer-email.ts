// The Resend request bodies of the emails that tell a host about answers, in the
// church's branding. Kept out of the two entry points that send them, which no
// test can import.

import { type BrandingDefaults, formatFromHeader, resolveEmailBranding } from "./branding.ts";
import { eventAnswerEmail, eventAnswerSummaryEmail, type RenderedEmail } from "./email-html.ts";
import type { AnswerEmailBuilder } from "./event-answer-notices.ts";
import type { Org } from "./orgs.ts";

export function answerEmails(org: Org, defaults: BrandingDefaults): AnswerEmailBuilder {
  const branding = resolveEmailBranding(org.branding, defaults, org.id, org.org_email_domains[0] ?? null);
  const { orgName, accent } = branding;
  // Raw REST body, so the Reply-To field is snake_case `reply_to`.
  const body = (to: string, email: RenderedEmail) => ({
    from: formatFromHeader(orgName, branding.fromAddress),
    to,
    subject: email.subject,
    html: email.html,
    ...(branding.replyTo ? { reply_to: branding.replyTo } : {}),
  });
  return {
    each: (to, content) => body(to, eventAnswerEmail({ orgName, accent, ...content })),
    summary: (to, content) => body(to, eventAnswerSummaryEmail({ orgName, accent, ...content })),
  };
}
