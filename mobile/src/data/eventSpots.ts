import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { eventRootId } from "@/shared/coHosts";
import { fetchAll } from "@/shared/fetchAll";
import { NO_SPOTS_READ, type PositionRow, type SpotSettings, type SpotsRead, type SpotsRow } from "@/shared/spots";
import type { PartRead } from "@/shared/unreadParts";
import { dayKey } from "@/shared/zone";

import { unreadParts } from "./backend";
import type { Event, Viewer } from "./types";

/** An event's settings as stored on its own row or its series, never on a date edited on its own. */
type SpotEvent = Pick<Event, "id" | "is_rsvp_enabled" | "spot_limit" | "reply_by">;

/** The spots of a list of dates, with each one-off's or series' own settings, which a date edited on its own doesn't carry. */
export type ListSpots = { settings: Readonly<Record<string, SpotSettings>>; read: SpotsRead & PartRead } & PartRead;

export const NO_LIST_SPOTS: ListSpots = { settings: {}, read: NO_SPOTS_READ };

/**
 * The spots, the household's waiting positions and the host checks that the dates from `from` to `to`
 * are shown with. A host check that fails says nothing, so its event is a member's; spots that couldn't
 * be read are null and show no line. Whoever sets a reply-by date is checked before it passes too, since
 * a screen can stay open past it.
 */
export async function readSpots(
  client: SupabaseClient,
  events: readonly SpotEvent[],
  route: string,
  opts: {
    /** Church-zone days. */
    from: string;
    to: string;
    /** Whether the viewer hosts these events, where the caller knows; left out, the database is asked. */
    isHost?: boolean;
  },
): Promise<SpotsRead & PartRead> {
  const limited = events.filter((e) => e.spot_limit != null).map((e) => e.id);
  const closing = events.filter((e) => e.is_rsvp_enabled && e.reply_by).map((e) => e.id);
  if (limited.length === 0 && closing.length === 0) return NO_SPOTS_READ;
  const none = { data: [], error: null };
  let hostError: unknown = null;
  const [spots, positions, hosted] = await Promise.all([
    limited.length === 0
      ? none
      : fetchAll((from, to) =>
          client
            .rpc("event_spots", { _event_ids: limited, _from: opts.from, _to: opts.to })
            .order("event_id")
            .order("occurrence_date")
            .range(from, to),
        ),
    limited.length === 0
      ? none
      : fetchAll((from, to) =>
          client
            .rpc("my_waiting_positions", { _event_ids: limited })
            .order("event_id")
            .order("occurrence_date")
            .order("profile_id")
            .range(from, to),
        ),
    Promise.all(
      closing.map(async (id) => {
        if (opts.isHost !== undefined) return opts.isHost ? id : null;
        const { data, error } = await client.rpc("can_manage_event", { _event_id: id });
        if (error) {
          logError("Event host check failed", error, { route, step: "can_manage_event", ids: { event: id } });
          hostError = error;
        }
        return data === true ? id : null;
      }),
    ),
  ]);
  if (spots.error) logError("Event spots read failed", spots.error, { route, step: "event_spots" });
  if (positions.error) logError("Waiting list places read failed", positions.error, { route, step: "my_waiting_positions" });
  return {
    spots: spots.error ? null : ((spots.data ?? []) as SpotsRow[]),
    positions: positions.error ? [] : ((positions.data ?? []) as PositionRow[]),
    hostedIds: hosted.filter((id) => id !== null),
    ...unreadParts([spots.error, "spots"], [positions.error, "positions"], [hostError, "hostedIds"]),
  };
}

/** What List shows beside each of `dates`. With its series' settings unread, an edited date shows no spots. */
export async function readListSpots(client: SupabaseClient, viewer: Viewer, dates: readonly Event[]): Promise<ListSpots> {
  const route = "/g/[groupId]/calendar";
  const asking = dates.filter((e) => e.is_rsvp_enabled && !isCancelledOccurrence(e));
  if (asking.length === 0) return NO_LIST_SPOTS;
  const roots = new Map<string, SpotEvent>(asking.filter((e) => !e.series_id).map((e) => [e.id, e]));
  const missing = [...new Set(asking.map(eventRootId))].filter((id) => !roots.has(id));
  let seriesError: unknown = null;
  if (missing.length > 0) {
    const { data, error } = await client
      .from("events")
      .select("id, is_rsvp_enabled, spot_limit, reply_by")
      .eq("org_id", viewer.orgId)
      .in("id", missing);
    if (error) logError("Event series read failed", error, { route, step: "events" });
    seriesError = error;
    for (const series of (data ?? []) as SpotEvent[]) roots.set(series.id, series);
  }
  const days = asking.map((e) => dayKey(e.series_occurrence_date ?? e.start_time, viewer.timeZone)).sort();
  return {
    settings: Object.fromEntries([...roots].map(([id, { spot_limit, reply_by }]) => [id, { spot_limit, reply_by }])),
    read: await readSpots(client, [...roots.values()], route, { from: days[0], to: days[days.length - 1] }),
    ...unreadParts([seriesError, "settings", "read"]),
  };
}
