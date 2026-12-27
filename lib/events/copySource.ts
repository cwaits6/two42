import { dateState } from "@/lib/events/cancelled";
import type { CoHost } from "@/lib/events/coHosts";
import { copiedCoHosts, type CopiedItem } from "@/lib/events/copyEvent";
import { coverOf, type CoverShape } from "@/lib/events/coverPhoto";
import type { ContactPerson } from "@/lib/events/gettingThere";
import { getContactChoices } from "@/lib/events/gettingThereRead";
import { getEventHosts } from "@/lib/events/hosts";
import { getEventItems } from "@/lib/events/itemsRead";
import { QUESTION_COLUMNS, questionsFrom, type EventQuestion, type QuestionRow } from "@/lib/events/questions";
import { replyKey } from "@/lib/events/replies";
import { seriesDateOn } from "@/lib/events/seriesDate";
import { isUuid, type ActiveGroup } from "@/lib/groups/active";
import { getGroupSettings } from "@/lib/groups/settings";
import { logError } from "@/lib/log";
import { mintSignedUrl } from "@/lib/storage/read";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import { dayKey } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

/** Everything the form of a copy starts from, read once when it opens. */
export interface EventCopySource {
  /** The whole event's settings with the title, place, times and Ask for RSVPs of the date copied. */
  event: Event;
  /** Who is making the copy, and will be its maker. */
  viewerId: string;
  showAsHost: boolean;
  membersAddItems: boolean;
  coHosts: CoHost[];
  questions: EventQuestion[];
  items: CopiedItem[];
  /** `src` is a signed link to the first event's file, whose bytes the form then holds. */
  cover: { src: string; shape: CoverShape; description: string | null } | null;
  /** Who can host for the group. */
  contactChoices: ContactPerson[];
  messagesOn: boolean;
  settings: Awaited<ReturnType<typeof getGroupSettings>>;
}

interface CopyAsk {
  eventId: string;
  /** The start of the date the page showed, for a repeating event. */
  occurrence: string | undefined;
  viewer: { id: string; orgId: string };
  timeZone: string;
}

type ShownDate = Pick<Event, "start_time" | "end_time"> & { own: Event | null };

/**
 * An event as a copy starts from it. "gone" when the group has no such event or the date was deleted, and
 * "failed" when any part couldn't be read: a form never opens with a part missing.
 */
export async function getEventCopy(
  group: ActiveGroup,
  { eventId, occurrence, viewer, timeZone }: CopyAsk,
): Promise<EventCopySource | "gone" | "failed"> {
  if (!isUuid(eventId)) return "gone";
  const supabase = await createClient();
  const readRow = async (id: string) => {
    const { data, error } = await supabase.from("events").select("*").eq("id", id).eq("group_id", group.id).maybeSingle();
    if (error) logError("Failed to load the event to copy", error, { route: "/g/[groupId]/calendar/new", ids: { event: id } });
    return { row: data as (Event & { members_add_items: boolean }) | null, failed: !!error };
  };
  const asked = await readRow(eventId);
  if (asked.failed) return "failed";
  if (!asked.row || dateState(asked.row, asked.row.start_time) === "deleted") return "gone";
  const own = asked.row;
  const root = own.series_id ? (await readRow(own.series_id)).row : own;
  if (!root) return "failed";
  const date: ShownDate | "gone" | "failed" = own.series_id
    ? { start_time: own.start_time, end_time: own.end_time, own: own.cancel_placeholder ? null : own }
    : root.recurrence_frequency
      ? await seriesDate(root, occurrence, group.id, timeZone)
      : { start_time: own.start_time, end_time: own.end_time, own: null };
  if (typeof date === "string") return date;

  const key = replyKey(date.own ?? (own.series_id ? own : { ...root, start_time: date.start_time }), timeZone);
  const stored = coverOf(root);
  const [hosts, asks, list, contactChoices, messages, settings, src] = await Promise.all([
    getEventHosts(group, root),
    supabase.from("event_questions").select(QUESTION_COLUMNS).eq("event_id", root.id),
    getEventItems(key.eventId, key.date),
    getContactChoices(group.id, null),
    supabase.from("organizations").select("messages_enabled").eq("id", viewer.orgId).maybeSingle(),
    getGroupSettings(supabase, viewer.orgId, group.id).catch(() => null),
    stored ? mintSignedUrl(stored.url) : null,
  ]);
  if (asks.error) logError("Failed to load the questions to copy", asks.error, { route: "/g/[groupId]/calendar/new", ids: { event: root.id } });
  if (messages.error || !messages.data) {
    logError("Failed to load the Messages setting for a copy", messages.error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/new" });
  }
  if (!hosts || asks.error || !list || list === "failed" || !contactChoices || !messages.data || !settings || (stored && !src)) {
    return "failed";
  }

  const { title, description, location, is_rsvp_enabled } = date.own ?? root;
  return {
    event: { ...root, title, description, location, is_rsvp_enabled, start_time: date.start_time, end_time: date.end_time },
    viewerId: viewer.id,
    showAsHost: root.created_by === viewer.id ? root.show_maker_as_host : true,
    membersAddItems: root.members_add_items,
    coHosts: copiedCoHosts(hosts, viewer.id),
    questions: questionsFrom(asks.data as QuestionRow[]).map(withNewIds),
    items: list.items.map(({ id, name, needed, is_every_date }) => ({ id, name, needed, everyDate: is_every_date })),
    cover: stored && src ? { src, shape: stored.shape, description: stored.description } : null,
    contactChoices,
    messagesOn: messages.data.messages_enabled === true,
    settings,
  };
}

/** The save refuses a question id another event holds. Made on the server, so the form's first render matches. */
const withNewIds = (question: EventQuestion): EventQuestion => ({
  ...question,
  id: crypto.randomUUID(),
  choices: question.choices.map((choice) => ({ ...choice, id: crypto.randomUUID() })),
});

/** The date of a repeating event the page showed, as that page finds it. */
async function seriesDate(
  series: Event,
  occurrence: string | undefined,
  groupId: string,
  timeZone: string,
): Promise<ShownDate | "gone" | "failed"> {
  const supabase = await createClient();
  const { data, error } = await fetchAll((from, to) =>
    supabase
      .from("events")
      .select("*")
      .eq("series_id", series.id)
      .eq("group_id", groupId)
      .order("is_cancelled")
      .order("date_cancelled_at", { nullsFirst: false })
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  if (error) {
    logError("Failed to load the dates of the event to copy", error, { route: "/g/[groupId]/calendar/new", ids: { event: series.id } });
    return "failed";
  }
  const start = occurrence && !isNaN(Date.parse(occurrence)) ? new Date(occurrence).toISOString() : series.start_time;
  const day = dayKey(start, timeZone);
  const rows = (data ?? []) as Event[];
  const match =
    rows.find((e) => e.series_occurrence_date && dayKey(e.series_occurrence_date, timeZone) === day) ??
    (seriesDateOn(series, start, timeZone) ? undefined : rows.find((e) => e.series_home_date === day));
  if (match) {
    if (dateState(match, match.start_time) === "deleted") return "gone";
    return { start_time: match.start_time, end_time: match.end_time, own: match.cancel_placeholder ? null : match };
  }
  const date = seriesDateOn(series, start, timeZone);
  return date ? { start_time: date.start_time, end_time: date.end_time, own: null } : "gone";
}
