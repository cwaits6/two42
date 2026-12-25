import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { eventRootId, type CoHost, type EventHosts, type HostPerson } from "@/lib/events/coHosts";
import type { ActiveGroup } from "@/lib/groups/active";
import { can } from "@/lib/groups/permissions";
import { fillPerson, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { logError } from "@/lib/log";

const HOST_COLUMNS = "id, first_name, last_name, preferred_name, suffix, avatar_url";

export interface EventAccess {
  /** Edits the event and uses its host tools. */
  canManage: boolean;
  /** Deletes the event or its dates, and changes its co-hosts. */
  canDelete: boolean;
}

/** What the viewer may do to one event; "failed" when it couldn't be checked, which allows nothing. */
export async function getEventAccess(
  group: Pick<ActiveGroup, "permissions">,
  eventId: string,
): Promise<EventAccess | "failed"> {
  if (can(group, "calendar")) return { canManage: true, canDelete: true };
  const supabase = await createClient();
  const [manage, remove] = await Promise.all([
    supabase.rpc("can_manage_event", { _event_id: eventId }),
    supabase.rpc("can_delete_event", { _event_id: eventId }),
  ]);
  const error = manage.error ?? remove.error;
  if (error) {
    logError("Failed to check who can change the event", error, { ids: { event: eventId } });
    return "failed";
  }
  return { canManage: manage.data === true, canDelete: remove.data === true };
}

/** The event's hosts, with photos ready to show; null when they couldn't be read. */
export async function getEventHosts(
  group: Pick<ActiveGroup, "id">,
  event: { id: string; series_id: string | null },
): Promise<EventHosts | null> {
  const supabase = await createClient();
  const read = supabase
    .from("events")
    .select(
      `created_by, show_maker_as_host, maker:profiles!events_created_by_fkey(${HOST_COLUMNS}), event_hosts(profile_id, person:profiles!event_hosts_profile_fkey(${HOST_COLUMNS}))`,
    )
    .eq("id", eventRootId(event))
    .eq("group_id", group.id)
    .order("created_at", { referencedTable: "event_hosts" })
    .order("profile_id", { referencedTable: "event_hosts" })
    .maybeSingle();
  const [{ data, error }, hiddenPeople] = await Promise.all([read, readHiddenPeople()]);
  if (!hiddenPeople) return null;
  if (error || !data) {
    logError("Failed to load the event's hosts", error ?? { code: "no_rows" }, { ids: { event: event.id } });
    return null;
  }
  // The to-one embeds read as arrays in the inferred type.
  const row = data as unknown as {
    created_by: string | null;
    show_maker_as_host: boolean;
    maker: HostPerson | null;
    event_hosts: { profile_id: string; person: HostPerson | null }[];
  };
  const hidden = hiddenById(hiddenPeople);
  const hosts: CoHost[] = [
    ...(row.created_by ? [{ id: row.created_by, person: fillPerson(row.maker, row.created_by, hidden) }] : []),
    ...row.event_hosts.map((h) => ({ id: h.profile_id, person: fillPerson(h.person, h.profile_id, hidden) })),
  ];
  const photos = await mintSignedUrls(hosts.map((h) => h.person?.avatar_url));
  const signed = hosts.map((h, i) => ({ ...h, person: h.person && { ...h.person, avatar_url: photos[i] } }));
  const makerShown = row.show_maker_as_host;
  return row.created_by
    ? { maker: signed[0], makerShown, coHosts: signed.slice(1) }
    : { maker: null, makerShown, coHosts: signed };
}
