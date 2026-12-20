import { siteConfig } from "@/lib/config";
import { resolveEmailBranding } from "@/lib/email/identity";
import { sendGroupInviteEmail, sendInviteEmail } from "@/lib/email/resend";

/**
 * Mails a new person the link that sets up their account, naming the group it
 * puts them in when there is one. The org is the one the request row belongs
 * to, which every caller has from a database function that resolved it.
 * Throws when the email could not be sent.
 */
export async function sendSetupLinkEmail(setup: {
  orgId: string;
  email: string;
  name: string;
  groupName: string | null;
  signupToken: string;
}): Promise<void> {
  const setupLink = `${siteConfig.url}/setup-account?token=${setup.signupToken}`;
  const branding = await resolveEmailBranding(setup.orgId);
  if (setup.groupName) await sendGroupInviteEmail(setup.email, setup.name, setup.groupName, setupLink, branding);
  else await sendInviteEmail(setup.email, setup.name, setupLink, branding);
}
