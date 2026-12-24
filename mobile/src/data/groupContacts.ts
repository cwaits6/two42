import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";

import { memberHeaders } from "./memberHeaders";

const ROUTE = "/g/[groupId]/directory";
// The file carries each person's photo, so a large group takes longer than a JSON answer.
const TIMEOUT_MS = 60_000;
const ACTION = "save everyone";

export type GroupContactsFile = { ok: true; fileName: string; contents: string } | { ok: false; message: string };

/** The route's file name, kept to letters, digits and dashes, or a plain fallback. */
export function contactsFileName(disposition: string | null): string {
  const named = /filename="([^"]+)\.vcf"/.exec(disposition ?? "")?.[1]?.replace(/[^A-Za-z0-9-]/g, "");
  return `${named || "group-contacts"}.vcf`;
}

/**
 * The web app's contact file of everyone the member can see in the group, so every card is the one a
 * single save on the web makes.
 */
export async function groupContactsFile(client: SupabaseClient, groupId: string): Promise<GroupContactsFile> {
  let response: Response;
  let body: string;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) return { ok: false, message: failureMessage(ACTION, 401) };
    response = await fetch(webUrl(`/api/groups/${encodeURIComponent(groupId)}/contacts`), {
      signal: controller.signal,
      headers: memberHeaders(token),
    });
    body = await response.text();
  } catch {
    return { ok: false, message: failureMessage(ACTION, "network") };
  } finally {
    clearTimeout(timer);
  }
  const type = response.headers.get("Content-Type") ?? "";
  if (response.status === 200 && type.startsWith("text/vcard")) {
    return { ok: true, fileName: contactsFileName(response.headers.get("Content-Disposition")), contents: body };
  }
  // Only the status: a success is everyone's details.
  logWarn("Group contacts refused", undefined, { route: ROUTE, step: "group_contacts", ids: { status: response.status } });
  // A 200 that isn't a contact file is the sign-in page: the session wasn't accepted.
  return { ok: false, message: failureMessage(ACTION, response.status === 200 ? 401 : response.status) };
}
