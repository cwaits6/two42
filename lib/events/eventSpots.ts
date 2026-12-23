import { NO_SPOTS_READ, repliesClosed, spotDays, type PositionRow, type SpotsRead, type SpotsRow } from "@/lib/events/spots";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import type { Event } from "@/lib/types";

/** The settings of an event as stored on its own row or its series, never on a date edited on its own. */
type SpotEvent = Pick<Event, "id" | "series_id" | "is_rsvp_enabled" | "spot_limit" | "reply_by"> &
  Partial<Pick<Event, "start_time" | "series_occurrence_date">>;

/**
 * The spots, the household's waiting positions and the host checks that the
 * dates from `from` to `to` are shown with, read as the signed-in person. A
 * date edited on its own that shows in those days brings the spots of the day
 * it stood on, however far away. A host check that fails says nothing, so its
 * event is a member's; spots that couldn't be read are null and show no line.
 */
export async function getSpotsRead(
  events: readonly SpotEvent[],
  opts: {
    /** Church-zone days. */
    from: string;
    to: string;
    now: Date;
    /** Whether the viewer hosts the event, where the caller knows; null asks the database. */
    isHost: (eventId: string) => boolean | null;
  },
): Promise<SpotsRead> {
  const roots = events.filter((e) => !e.series_id);
  const limited = roots.filter((e) => e.spot_limit != null).map((e) => e.id);
  const closed = roots.filter((e) => e.is_rsvp_enabled && repliesClosed(e, opts.now)).map((e) => e.id);
  if (limited.length === 0 && closed.length === 0) return NO_SPOTS_READ;

  const moved = events.flatMap(({ start_time, series_occurrence_date }) =>
    start_time && series_occurrence_date ? [{ start_time, series_occurrence_date }] : [],
  );
  const days = moved.length > 0 ? spotDays(moved, opts, await getOrgTimeZone()) : opts;
  const supabase = await createClient();
  const [spots, positions, hosted] = await Promise.all([
    limited.length === 0
      ? { data: [], error: null }
      : fetchAll((from, to) =>
          supabase
            .rpc("event_spots", { _event_ids: limited, _from: days.from, _to: days.to })
            .order("event_id")
            .order("occurrence_date")
            .range(from, to),
        ),
    limited.length === 0
      ? { data: [], error: null }
      : fetchAll((from, to) =>
          supabase
            .rpc("my_waiting_positions", { _event_ids: limited })
            .order("event_id")
            .order("occurrence_date")
            .order("profile_id")
            .range(from, to),
        ),
    Promise.all(
      closed.map(async (id) => {
        const known = opts.isHost(id);
        if (known !== null) return known ? id : null;
        const { data, error } = await supabase.rpc("can_manage_event", { _event_id: id });
        if (error) logError("Failed to check who hosts an event with closed replies", error, { ids: { event: id } });
        return data === true ? id : null;
      }),
    ),
  ]);
  if (spots.error) logError("Failed to load the spots left", spots.error);
  if (positions.error) logError("Failed to load the household's places on the waiting lists", positions.error);
  return {
    spots: spots.error ? null : (spots.data as SpotsRow[]),
    positions: positions.error ? [] : (positions.data as PositionRow[]),
    hostedIds: hosted.filter((id) => id !== null),
  };
}
