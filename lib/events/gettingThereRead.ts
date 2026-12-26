import { createClient } from "@/lib/supabase/server";
import { eventRootId } from "@/lib/events/coHosts";
import type { ContactPerson, GettingThere, GettingThereValues } from "@/lib/events/gettingThere";
import type { ActiveGroup } from "@/lib/groups/active";
import { fillPerson, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { logError } from "@/lib/log";

const VALUE_COLUMNS = "parking, entrance, accessibility, contact_profile_id";
const CONTACT_COLUMNS = "id, first_name, last_name, preferred_name, suffix";

/**
 * An event's "Getting there" for one date, from the event's own row; null when it couldn't be read. The
 * contact's number comes from event_contact_phone() and from nowhere else, so the database decides who
 * reads it and on which day.
 */
export async function getGettingThere(
  group: Pick<ActiveGroup, "id">,
  event: { id: string; series_id: string | null },
  key: { eventId: string; date: string },
): Promise<GettingThere | null> {
  const supabase = await createClient();
  const [{ data, error }, phoneRead, hiddenPeople] = await Promise.all([
    supabase
      .from("events")
      .select(`${VALUE_COLUMNS}, contact:profiles!events_contact_fkey(${CONTACT_COLUMNS})`)
      .eq("id", eventRootId(event))
      .eq("group_id", group.id)
      .maybeSingle(),
    supabase.rpc("event_contact_phone", { _event_id: key.eventId, _occurrence_date: key.date }),
    readHiddenPeople(),
  ]);
  if (error || !data) {
    logError("Failed to load how to get to the event", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]", ids: { event: event.id } });
    return null;
  }
  // A number that couldn't be read is a number not shown; the rest still shows.
  if (phoneRead.error) {
    logError("Failed to load the contact's number", phoneRead.error, { route: "/g/[groupId]/calendar/[id]", step: "event_contact_phone", ids: { event: event.id } });
  }
  // The to-one embed reads as an array in the inferred type.
  const row = data as unknown as GettingThereValues & { contact: ContactPerson | null };
  const contact = row.contact_profile_id
    ? fillPerson(row.contact, row.contact_profile_id, hiddenById(hiddenPeople ?? []))
    : null;
  return {
    parking: row.parking,
    entrance: row.entrance,
    accessibility: row.accessibility,
    contact,
    phone: contact && !phoneRead.error ? (phoneRead.data ?? null) : null,
  };
}

/** The four values a form starts from, read from the whole event for one of its dates; null when they couldn't be read. */
export async function getGettingThereValues(
  group: Pick<ActiveGroup, "id">,
  event: { id: string; series_id: string | null },
): Promise<GettingThereValues | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("events")
    .select(VALUE_COLUMNS)
    .eq("id", eventRootId(event))
    .eq("group_id", group.id)
    .maybeSingle();
  if (error || !data) {
    logError("Failed to load the event's getting there details", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: event.id } });
    return null;
  }
  return data;
}

/** Who can be the contact on the day: the event's hosts, or for a new event the group's; null when they couldn't be read. */
export async function getContactChoices(groupId: string, eventId: string | null): Promise<ContactPerson[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_host_choices", {
    _group_id: groupId,
    ...(eventId ? { _event_id: eventId } : {}),
  });
  if (error) {
    logError("Failed to load who can be the contact on the day", error, { step: "event_host_choices", ids: { group: groupId } });
    return null;
  }
  return data;
}
