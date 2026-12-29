// The reads behind a one-group Home, each reporting its own failure so a section fails alone, as on the web.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { Removal } from "@/shared/cancelled";
import { fetchAll } from "@/shared/fetchAll";
import { ENDED_GRACE_MS } from "@/shared/meetings";
import { REPLY_COLUMNS, type ReplyRow } from "@/shared/replies";
import { NO_SPOTS_READ, spotDays, type SpotsRead } from "@/shared/spots";
import { dayKey } from "@/shared/zone";

import { ReadError } from "./backend";
import { readRemovals } from "./cancelledEvents";
import { withCovers } from "./coverPhoto";
import { readFormEventIds } from "./eventDetails";
import { readSpots } from "./eventSpots";
import type { Announcement, DirectoryHouseholdFull, DirectoryPerson, DirectoryRead, Event, PrayerBoard, PrayerWallRow, Viewer } from "./types";

const ROUTE = "/g/[groupId]";
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 500;

/** How far back "New in the group" reaches. */
export const NEW_WINDOW_MS = 14 * DAY_MS;
/** How far back the events read reaches, so a date already under way can hold the join panel. */
export const EVENTS_LOOKBACK_MS = DAY_MS;

const ANNOUNCEMENT_COLUMNS = "id, group_id, title, content, published_at, created_at";

export type RosterRow = { profile_id: string; joined_at: string };

export type ServingSignupRow = {
  team_id: string;
  service_date: string;
  teams: { name: string };
  serving_signup_attendees: { profile_id: string }[];
};

export type LessonRow = {
  id: string;
  title: string;
  video_url: string;
  lecture_date: string | null;
  scripture_reference: string | null;
  created_at: string;
};

export type AnsweredPrayerRow = PrayerWallRow & { answered_at: string };

/** The reads a Home section can fail on, each with the reference its failure was logged under. */
export type HomeReadName =
  | "events"
  | "rsvps"
  | "directory"
  | "roster"
  | "signups"
  | "lessons"
  | "announcements"
  | "prayer"
  | "answered";

/** Every list is null when its read failed, so a section can tell failed from empty. */
export type GroupHomeReads = {
  events: Event[] | null;
  /** What the member took off their own calendar; empty when it couldn't be read. */
  removals: readonly Removal[];
  rsvps: ReplyRow[] | null;
  /** The events whose quick Going opens their page; null when they couldn't be read, and then every one does. */
  formEventIds: string[] | null;
  /** The spots and the household's waiting places of the week's events. */
  spots: SpotsRead;
  /** Null when the count failed, which drops the recording link and the ended panel. */
  lessonCount: number | null;
  people: DirectoryPerson[] | null;
  households: DirectoryHouseholdFull[] | null;
  roster: RosterRow[] | null;
  signups: ServingSignupRow[] | null;
  lessons: LessonRow[] | null;
  announcements: Announcement[] | null;
  answeredPrayers: AnsweredPrayerRow[] | null;
  /** The newest open request the viewer neither wrote nor prays for, or none. */
  openPrayers: PrayerWallRow[] | null;
  /** Any open request at all, the viewer's own and ones they pray for included. */
  hasOpenPrayer: boolean | null;
  failed: Partial<Record<HomeReadName, string>>;
};

type Result = { data: unknown; error: unknown };

/** What Home reads through the rest of the backend: the directory, and the prayer route that opens prayer text. */
export type HomeSources = {
  directory: () => Promise<Pick<DirectoryRead, "people" | "households">>;
  prayerBoard: () => Promise<Pick<PrayerBoard, "requests">>;
};

export async function readGroupHome(
  client: SupabaseClient,
  eventColumns: string,
  viewer: Viewer,
  groupId: string,
  sources: HomeSources,
  now: Date = new Date(),
): Promise<GroupHomeReads> {
  const failed: GroupHomeReads["failed"] = {};
  const fail = (name: HomeReadName, error: unknown) => {
    failed[name] = error instanceof ReadError ? error.reference : logError("Home read failed", error, { route: ROUTE, step: name });
    return null;
  };
  /** The rows, or null with the failure logged under `name`. */
  async function rows<T>(name: HomeReadName, read: PromiseLike<Result>): Promise<T[] | null> {
    try {
      const { data, error } = await read;
      return error ? fail(name, error) : ((data ?? []) as T[]);
    } catch (error) {
      return fail(name, error);
    }
  }
  async function attempt<T>(name: HomeReadName, read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      return fail(name, error);
    }
  }

  const zone = viewer.timeZone;
  const today = dayKey(now.toISOString(), zone);
  const nowIso = now.toISOString();
  const eventsSince = new Date(now.getTime() - EVENTS_LOOKBACK_MS).toISOString();
  const newSinceIso = new Date(now.getTime() - NEW_WINDOW_MS).toISOString();
  const newSinceDay = dayKey(newSinceIso, zone);
  // "This week" lists a serving date up to six days out.
  const lastServingDate = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * DAY_MS).toISOString().slice(0, 10);

  /**
   * Every row of a read too long for one response. `page` returns up to PAGE rows after the row `after`, in a
   * unique order: a cursor, unlike an offset, cannot skip a row when an earlier one is deleted between pages.
   */
  async function paged<T>(name: HomeReadName, page: (after: T | null) => PromiseLike<Result>): Promise<T[] | null> {
    const all: T[] = [];
    let after: T | null = null;
    for (;;) {
      const got: T[] | null = await rows<T>(name, page(after));
      if (!got) return null;
      all.push(...got);
      if (got.length < PAGE) return all;
      after = got[got.length - 1];
    }
  }

  // A date under way since before the lookback still holds the join panel until its grace runs out.
  const eventsWindow =
    `start_time.gte.${eventsSince},` +
    `end_time.gte.${new Date(now.getTime() - ENDED_GRACE_MS).toISOString()},` +
    `and(recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${eventsSince})),` +
    `series_occurrence_date.gte.${eventsSince}`;

  /** The group's events in the window, and the series of every date edited on its own, however long ago it ended. */
  async function readEvents(): Promise<Event[] | null> {
    const loaded = await paged<Event>("events", (after) =>
      client
        .from("events")
        .select(eventColumns)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        // A date moved to before the window still replaces the one it stood on, so it is read by that date too.
        .or(
          after
            ? `and(or(${eventsWindow}),or(start_time.gt."${after.start_time}",and(start_time.eq."${after.start_time}",id.gt.${after.id})))`
            : eventsWindow,
        )
        .order("start_time")
        .order("id")
        .limit(PAGE),
    );
    if (!loaded) return null;
    const held = new Set(loaded.filter((e) => !e.series_id).map((e) => e.id));
    const missing = [...new Set(loaded.flatMap((e) => (e.series_id && !held.has(e.series_id) ? [e.series_id] : [])))];
    if (missing.length === 0) return withCovers(loaded);
    const anchors = await rows<Event>(
      "events",
      client.from("events").select(eventColumns).eq("org_id", viewer.orgId).eq("group_id", groupId).in("id", missing),
    );
    return anchors ? withCovers([...loaded, ...anchors]) : null;
  }

  async function countLessons(): Promise<number | null> {
    try {
      const { count, error } = await client
        .from("lectures")
        .select("id", { count: "exact", head: true })
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId);
      if (!error) return count ?? 0;
      logError("Lesson count failed", error, { route: ROUTE, step: "lectures" });
      return null;
    } catch (error) {
      logError("Lesson count failed", error, { route: ROUTE, step: "lectures" });
      return null;
    }
  }

  const eventsRead = readEvents();

  const [events, spots, rsvps, formEventIds, lessonCount, directory, roster, signups, lessons, announcements, answeredAt, board, removals] = await Promise.all([
    eventsRead,
    eventsRead.then((loaded) =>
      loaded
        ? readSpots(
            client,
            loaded.filter((e) => !e.series_id),
            ROUTE,
            spotDays(loaded, { from: dayKey(eventsSince, zone), to: lastServingDate }, zone),
          )
        : NO_SPOTS_READ,
    ),
    // A moved date keeps the replies of the day it stood on, however long ago, so no date bounds this read.
    paged<ReplyRow>("rsvps", (after) => {
      const query = client
        .from("rsvps")
        .select(REPLY_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("user_id", viewer.userId);
      const next = !after
        ? query
        : after.occurrence_date
          ? query.or(`event_id.gt.${after.event_id},and(event_id.eq.${after.event_id},occurrence_date.gt.${after.occurrence_date})`)
          : query.gt("event_id", after.event_id);
      return next.order("event_id").order("occurrence_date").limit(PAGE);
    }),
    readFormEventIds(client, [groupId]),
    countLessons(),
    attempt("directory", sources.directory),
    paged<RosterRow>("roster", (after) => {
      const query = client.from("group_members").select("profile_id, joined_at").eq("org_id", viewer.orgId).eq("group_id", groupId);
      return (after ? query.gt("profile_id", after.profile_id) : query).order("profile_id").limit(PAGE);
    }),
    rows<ServingSignupRow>(
      "signups",
      fetchAll((from, to) =>
        client
          .from("serving_signups")
          .select("team_id, service_date, teams!inner(name, group_id), serving_signup_attendees(profile_id)")
          .eq("org_id", viewer.orgId)
          .eq("teams.group_id", groupId)
          .gte("service_date", today)
          .lte("service_date", lastServingDate)
          .order("service_date")
          .order("id")
          .range(from, to),
      ),
    ),
    rows<LessonRow>(
      "lessons",
      client
        .from("lectures")
        .select("id, title, video_url, lecture_date, scripture_reference, created_at")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .or(
          `and(lecture_date.gte.${newSinceDay},lecture_date.lte.${today}),` +
            `and(lecture_date.is.null,created_at.gte.${newSinceIso})`,
        )
        .order("lecture_date", { ascending: false, nullsFirst: true })
        .limit(20),
    ),
    // Not limited to the new window: an empty result has to mean the group has none.
    rows<Announcement>(
      "announcements",
      client
        .from("announcements")
        .select(ANNOUNCEMENT_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("is_published", true)
        .lte("published_at", nowIso)
        .order("published_at", { ascending: false })
        .limit(3),
    ),
    // When each newly answered request was answered. The text is sealed and comes from the web's route,
    // so this names the two columns it needs and never the body.
    rows<{ id: string; updated_at: string }>(
      "answered",
      client
        .from("prayer_wall")
        .select("id, updated_at")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("is_answered", true)
        .gte("updated_at", newSinceIso)
        .order("updated_at", { ascending: false })
        .limit(3),
    ),
    attempt("prayer", sources.prayerBoard),
    readRemovals(client, viewer),
  ]);

  const requests = board?.requests ?? null;
  const open = requests?.filter((request) => !request.is_answered) ?? null;
  const pick = open?.find((request) => !request.mine && !request.i_am_praying);

  return {
    events,
    removals,
    rsvps,
    formEventIds,
    spots,
    lessonCount,
    people: directory?.people ?? null,
    households: directory?.households ?? null,
    roster,
    signups,
    lessons,
    announcements,
    answeredPrayers:
      requests && answeredAt
        ? answeredAt.flatMap(({ id, updated_at }) => {
            const request = requests.find((r) => r.id === id);
            return request ? [{ ...request, answered_at: updated_at }] : [];
          })
        : null,
    openPrayers: open ? (pick ? [pick] : []) : null,
    hasOpenPrayer: open ? open.length > 0 : null,
    failed,
  };
}

/** Published announcements per group, for the All groups cards. */
export async function readAnnouncementCounts(
  client: SupabaseClient,
  viewer: Viewer,
  groupIds: string[],
  now: Date = new Date(),
): Promise<Record<string, number>> {
  if (groupIds.length === 0) return {};
  const nowIso = now.toISOString();
  // Counted by the database, one group at a time: counting returned rows would stop at the response's row cap.
  const results = await Promise.all(
    groupIds.map((groupId) =>
      client
        .from("announcements")
        .select("id", { count: "exact", head: true })
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("is_published", true)
        .lte("published_at", nowIso),
    ),
  );
  const counts: Record<string, number> = {};
  results.forEach(({ count, error }, index) => {
    if (error) throw new ReadError(logError("Announcement counts read failed", error, { route: ROUTE, step: "announcements" }), error);
    if (count) counts[groupIds[index]] = count;
  });
  return counts;
}

/**
 * Open prayer requests per group, for the All groups cards. Counted by the database under the same row
 * rules as the prayer route's wall read, so the count never stops at the response's row cap; the text
 * stays sealed and is never read.
 */
export async function readOpenPrayerCounts(
  client: SupabaseClient,
  viewer: Viewer,
  groupIds: string[],
): Promise<Record<string, number>> {
  const results = await Promise.all(
    groupIds.map((groupId) =>
      client
        .from("prayer_wall")
        .select("id", { count: "exact", head: true })
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("is_answered", false),
    ),
  );
  const counts: Record<string, number> = {};
  results.forEach(({ count, error }, index) => {
    if (error) throw new ReadError(logError("Prayer counts read failed", error, { route: ROUTE, step: "prayer_wall" }), error);
    if (count) counts[groupIds[index]] = count;
  });
  return counts;
}

/**
 * Open prayer requests posted in the group within the window Home calls new, for the Group tab's Prayer
 * row. Counted by the database, so no request's text is read; null when it couldn't be counted.
 */
export async function readNewPrayerCount(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  now: Date = new Date(),
): Promise<number | null> {
  const { count, error } = await client
    .from("prayer_wall")
    .select("id", { count: "exact", head: true })
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("is_answered", false)
    .gte("created_at", new Date(now.getTime() - NEW_WINDOW_MS).toISOString());
  if (error) {
    logError("New prayer count read failed", error, { route: "/g/[groupId]/group", step: "prayer_wall" });
    return null;
  }
  return count ?? 0;
}

/** Whether the church lists groups a member may ask to join, which shows Find a group. */
export async function readDiscoveryOn(client: SupabaseClient, viewer: Viewer): Promise<boolean> {
  const { data, error } = await client.from("organizations").select("group_discovery").eq("id", viewer.orgId).maybeSingle();
  if (error || !data) {
    const cause = error ?? { code: "no_rows" };
    throw new ReadError(logError("Group discovery setting read failed", cause, { route: ROUTE, step: "organizations" }), cause);
  }
  return (data as { group_discovery?: unknown }).group_discovery === true;
}
