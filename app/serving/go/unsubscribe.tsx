import { createServiceClient } from "@/lib/supabase/server";
import { ServingNotice } from "@/components/serving/ServingNotice";
import type { UnsubscribePayload } from "@/lib/serving/unsubscribe";
import { logError } from "@/lib/log";
import { StopServingEmails } from "./StopServingEmails";
import { SERVING_EMAILS_OFF } from "./stopCopy";

/**
 * What the link that stops serving emails lands on. It only reads: the write
 * is the button's POST, so a mail scanner that opens the link changes
 * nothing. Null means the link does not work, for any reason, and the caller
 * renders its one invalid-link notice.
 */
export async function unsubscribeLanding(
  token: string,
  payload: UnsubscribePayload,
): Promise<React.ReactElement | null> {
  let person: { id: string; email_announcements: boolean | null } | null;
  try {
    const service = await createServiceClient();
    // Both ids are from the HMAC-validated token; a profile in another org
    // matches no row.
    const { data, error } = await service
      .from("profiles")
      .select("id, email_announcements")
      .eq("id", payload.p)
      .eq("org_id", payload.o)
      .maybeSingle();
    if (error) {
      logError("Serving unsubscribe page: profile lookup failed", error, {
        route: "/serving/go",
        ids: { profile: payload.p, org: payload.o },
      });
      return null;
    }
    person = data;
  } catch (err) {
    logError("Serving unsubscribe page: lookup threw", err, {
      route: "/serving/go",
      ids: { profile: payload.p, org: payload.o },
    });
    return null;
  }

  if (!person) return null;
  if (person.email_announcements === false) {
    return <ServingNotice {...SERVING_EMAILS_OFF}>{null}</ServingNotice>;
  }
  return <StopServingEmails token={token} />;
}
