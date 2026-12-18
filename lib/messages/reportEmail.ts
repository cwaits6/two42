import { createServiceClient } from "@/lib/supabase/server";
import { resolveEmailBranding } from "@/lib/email/identity";
import { sendMessageReportEmail } from "@/lib/email/resend";
import { logError } from "@/lib/log";

/**
 * Emails the church's admins that a message was reported. Best effort: the
 * report row is the record. `orgId` must come from the report row the
 * reporter's own request client read back, never from the request body.
 * There is no switch to turn it off yet, so every church admin with an
 * address gets it.
 */
export async function notifyChurchAdminsOfReport(orgId: string, reportId: string): Promise<void> {
  try {
    // A member can't read admins' addresses, so this read needs the service
    // client; the org_id filter is the only thing keeping it to one church.
    const service = await createServiceClient();
    const { data: admins, error } = await service
      .from("profiles")
      .select("email")
      .eq("role", "admin")
      .eq("org_id", orgId)
      .not("email", "is", null);
    if (error) {
      logError("Failed to read church admins for a message report", error, { ids: { org: orgId, report: reportId } });
      return;
    }
    const emails = (admins ?? []).map((a) => a.email).filter((e): e is string => Boolean(e));
    if (emails.length === 0) return;

    const branding = await resolveEmailBranding(orgId);
    // Keyed on the report, so two overlapping requests for one report send one email.
    await sendMessageReportEmail(emails, new URL("/admin/reports", branding.baseUrl).href, branding, reportId);
  } catch (error) {
    logError("Failed to email church admins about a message report", error, { ids: { org: orgId, report: reportId } });
  }
}
