import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import type { ContactPerson, GettingThere, GettingThereValues } from "@/shared/gettingThere";

import { ReadError, unreadParts, type WriteResult } from "./backend";
import { fetchHiddenPeople, fillPerson, hiddenById } from "./hiddenPeople";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/[id]";
const EDIT_ROUTE = "/g/[groupId]/calendar/[id]/edit";
const VALUE_COLUMNS = "parking, entrance, accessibility, contact_profile_id";
const CONTACT_COLUMNS = "id, first_name, last_name, preferred_name, suffix";

/** What an event's page and form read; `contactId` is stored even when the viewer can't be shown the name. */
export type EventGettingThere = GettingThere & { contactId: string | null };

/** An event's "Getting there". `rootEventId` is always the event itself or its series, never one date of it. */
export type GettingThereBackend = {
  /**
   * The four values with, for `date`, the contact's mobile number when the database gives it to this
   * viewer. Throws ReadError when the values couldn't be read; a number that couldn't be read is null.
   */
  eventGettingThere(viewer: Viewer, groupId: string, rootEventId: string, date: string): Promise<EventGettingThere>;
  /** Who can be the contact: the event's hosts, or with no event the hosts a new one in the group would have. */
  eventContactChoices(viewer: Viewer, groupId: string, rootEventId: string | null): Promise<ContactPerson[]>;
  /** Saves the changed values to the whole event. */
  saveGettingThere(viewer: Viewer, groupId: string, rootEventId: string, change: Partial<GettingThereValues>): Promise<WriteResult>;
};

export async function readGettingThere(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  rootEventId: string,
  date: string,
): Promise<EventGettingThere> {
  const [{ data, error }, phone, hiddenPeople] = await Promise.all([
    client
      .from("events")
      .select(`${VALUE_COLUMNS}, contact:profiles!events_contact_fkey(${CONTACT_COLUMNS})`)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", rootEventId)
      .maybeSingle(),
    // The only read of the number: the database decides who gets it, and on which day.
    client.rpc("event_contact_phone", { _event_id: rootEventId, _occurrence_date: date }),
    fetchHiddenPeople(client),
  ]);
  if (error || !data) {
    throw new ReadError(logError("Getting there read failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "events" }), error ?? { code: "no_rows" });
  }
  if (phone.error) logError("Contact number read failed", phone.error, { route: ROUTE, step: "event_contact_phone" });
  if (hiddenPeople.error) logError("Getting there read failed", hiddenPeople.error, { route: ROUTE, step: "hidden_group_people" });
  const row = data as unknown as GettingThereValues & { contact: ContactPerson | null };
  const contact = row.contact_profile_id ? fillPerson(row.contact, row.contact_profile_id, hiddenById(hiddenPeople.data)) : null;
  return {
    parking: row.parking,
    entrance: row.entrance,
    accessibility: row.accessibility,
    contact,
    contactId: row.contact_profile_id,
    phone: contact && !phone.error ? ((phone.data as string | null) ?? null) : null,
    // Kept together: a number belongs to the person it was read for.
    ...unreadParts([phone.error ?? hiddenPeople.error, "contact", "contactId", "phone"]),
  };
}

export async function readContactChoices(client: SupabaseClient, groupId: string, rootEventId: string | null): Promise<ContactPerson[]> {
  const { data, error } = await client.rpc("event_host_choices", {
    _group_id: groupId,
    ...(rootEventId ? { _event_id: rootEventId } : {}),
  });
  if (error) throw new ReadError(logError("Contact choices read failed", error, { route: EDIT_ROUTE, step: "event_host_choices" }), error);
  return (data ?? []) as ContactPerson[];
}

export async function saveGettingThere(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  rootEventId: string,
  change: Partial<GettingThereValues>,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("events")
    .update(change)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", rootEventId)
    .select("id");
  // An update that matched no row reports no error.
  if (!error && (data ?? []).length > 0) return { ok: true };
  logError("Getting there save failed", error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "events", ids: { event: rootEventId } });
  return { ok: false, message: failureMessage("save the event") };
}

export function createSupabaseGettingThere(client: SupabaseClient): GettingThereBackend {
  return {
    eventGettingThere: (viewer, groupId, rootEventId, date) => readGettingThere(client, viewer, groupId, rootEventId, date),
    eventContactChoices: (_viewer, groupId, rootEventId) => readContactChoices(client, groupId, rootEventId),
    saveGettingThere: (viewer, groupId, rootEventId, change) => saveGettingThere(client, viewer, groupId, rootEventId, change),
  };
}
