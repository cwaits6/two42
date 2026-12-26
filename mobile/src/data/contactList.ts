import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logWarn } from "@/log";
import type { ContactList } from "@/shared/contactList";

import { memberHeaders } from "./memberHeaders";

const ROUTE = "/g/[groupId]/directory/print";
// A list of hundreds of people is read in parts on the server, so it takes longer than most answers.
const TIMEOUT_MS = 60_000;

/** Every refusal is the one failed read; "network" is no answer at all. */
export type ContactListRead = { ok: true; list: ContactList } | { ok: false; failure: "network" | "failed" };

/**
 * The web app's contact list of the checked groups, made once from the directory as it is now, so
 * the phone prints the list the web prints.
 */
export async function contactList(
  client: SupabaseClient,
  groupId: string,
  groupIds: string[],
  withPhotos: boolean,
): Promise<ContactListRead> {
  let response: Response;
  let body: string;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) return { ok: false, failure: "failed" };
    const query = `groups=${groupIds.map(encodeURIComponent).join(",")}${withPhotos ? "" : "&photos=0"}`;
    response = await fetch(webUrl(`/api/groups/${encodeURIComponent(groupId)}/contact-list?${query}`), {
      signal: controller.signal,
      headers: memberHeaders(token),
    });
    body = await response.text();
  } catch {
    return { ok: false, failure: "network" };
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 200) {
    try {
      const { list } = JSON.parse(body) as { list?: ContactList };
      if (list && Array.isArray(list.entries)) return { ok: true, list };
    } catch {
      // A 200 that isn't the list is the sign-in page; it is logged with the refusals below.
    }
  }
  // Only the status: a success is everyone's details.
  logWarn("Contact list refused", undefined, { route: ROUTE, step: "contact_list", ids: { status: response.status } });
  return { ok: false, failure: "failed" };
}
