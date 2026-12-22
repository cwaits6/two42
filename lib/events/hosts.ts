import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { eventRootId, type CoHost, type EventHosts, type HostPerson } from "@/lib/events/coHosts";
import type { ActiveGroup } from "@/lib/groups/active";
import { can } from "@/lib/groups/permissions";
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
    logError("Failed to check who can change the event", error, { route: "/g/[groupId]/calendar/[id]", ids: { event: eventId } });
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
  const { data, error } = await supabase
    .from("events")
    .select(
      `created_by, maker:profiles!events_created_by_fkey(${HOST_COLUMNS}), event_hosts(profile_id, person:profiles!event_hosts_profile_fkey(${HOST_COLUMNS}))`,
    )
    .eq("id", eventRootId(event))
    .eq("group_id", group.id)
    .order("created_at", { referencedTable: "event_hosts" })
    .order("profile_id", { referencedTable: "event_hosts" })
    .maybeSingle();
  if (error || !data) {
    logError("Failed to load the event's hosts", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]", ids: { event: event.id } });
    return null;
  }
  // The to-one embeds read as arrays in the inferred type.
  const row = data as unknown as {
    created_by: string | null;
    maker: HostPerson | null;
    event_hosts: { profile_id: string; person: HostPerson | null }[];
  };
  const hosts: CoHost[] = [
    ...(row.created_by ? [{ id: row.created_by, person: row.maker }] : []),
    ...row.event_hosts.map((h) => ({ id: h.profile_id, person: h.person })),
  ];
  const photos = await mintSignedUrls(hosts.map((h) => h.person?.avatar_url));
  const signed = hosts.map((h, i) => ({ ...h, person: h.person && { ...h.person, avatar_url: photos[i] } }));
  return row.created_by ? { maker: signed[0], coHosts: signed.slice(1) } : { maker: null, coHosts: signed };
}
