import { createServiceClient } from "@/lib/supabase/server";
import type { NamedProfile } from "@/lib/serving/server";
import { logError } from "@/lib/log";

/** What decides whether a serving email may go to someone. */
export interface Addressed {
  email: string | null;
  /** Null when the read failed; callers that check it treat that as not sendable. */
  role: string | null;
  email_announcements: boolean | null;
  /** False for a member without an account; null when the read failed. */
  has_login: boolean | null;
}

/**
 * Adds each person's address, role, serving-email switch and whether they can sign in. The request
 * client does not read profiles.email, and a person may hide theirs from the
 * directory, so this is a service-role read. `orgId` comes from a team or
 * signup row the caller read under RLS, or that a definer function returned.
 * A failed read leaves the addresses out, which skips the email and keeps
 * the booking.
 */
export async function withAddresses<T extends NamedProfile>(
  people: T[],
  orgId: string
): Promise<Array<T & Addressed>> {
  const byId = new Map<string, Addressed>();
  if (people.length > 0) {
    try {
      const service = await createServiceClient();
      const { data, error } = await service
        .from("profiles")
        .select("id, email, role, email_announcements, has_login")
        .eq("org_id", orgId)
        .in("id", people.map((p) => p.id));
      if (error) logError("Serving address read failed", error, { ids: { org: orgId } });
      for (const row of data ?? []) {
        byId.set(row.id, {
          email: row.email,
          role: row.role,
          email_announcements: row.email_announcements,
          has_login: row.has_login,
        });
      }
    } catch {
      logError("Serving address read failed: no service client", undefined, { ids: { org: orgId } });
    }
  }
  return people.map((p) => ({
    ...p,
    ...(byId.get(p.id) ?? { email: null, role: null, email_announcements: null, has_login: null }),
  }));
}
