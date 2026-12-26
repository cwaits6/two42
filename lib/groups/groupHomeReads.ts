import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { readList } from "@/lib/supabase/readList";
import type { PrayerKeys } from "@/lib/prayer/crypto";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import { openWallRows } from "@/lib/prayer/wall";
import { withHiddenAuthor } from "@/lib/prayer/wallRow";
import { hiddenById, type HiddenById, type HiddenPerson } from "@/lib/people/hiddenPeople";
import { todayIn } from "@/lib/serving/dates";
import { dayKey } from "@/lib/time/zone";
import {
  EVENTS_LOOKBACK_MS,
  NEW_WINDOW_MS,
  type AnnouncementRow,
  type AnsweredPrayerRow,
  type DraftRow,
  type GroupHomeReads,
  type LessonRow,
  type RosterRow,
  type ServingSignupRow,
  type ServingTeamRow,
} from "@/lib/groups/groupHome";
import type { DirectoryProfile, Event, FamilyDirectoryFull, PrayerWallRow, Rsvp } from "@/lib/types";
import { logError } from "@/lib/log";

// All columns rather than a list: the app deploys before the migration that
// adds the sealed-text columns, and naming a missing column fails the read.
// A list is safe again once that migration is everywhere.
const PRAYER_WALL_COLUMNS = "*";
const OPEN_PRAYER_PAGE = 10;

type PrayerReader = { client: SupabaseClient<Database>; orgId: string; groupId: string; userId: string; keys: PrayerKeys; hidden: HiddenById };

/** Null, logged, when the keys are missing or any text fails to open, which Home shows as its prayer failure. */
async function withPrayerKeys<T>(
  keys: PrayerKeys | null,
  read: (keys: PrayerKeys) => Promise<T | null>,
): Promise<T | null> {
  if (!keys) return null;
  try {
    return await read(keys);
  } catch (err) {
    logError("Prayer requests could not be opened for Home", err);
    return null;
  }
}

/**
 * Newly answered requests, read from the wall, which masks an anonymous author.
 * Editing an answered request moves its time.
 */
async function loadAnsweredPrayers(
  { client, orgId, groupId, userId, keys, hidden }: PrayerReader,
  since: string,
): Promise<AnsweredPrayerRow[] | null> {
  const wall = readList(
    await client
      .from("prayer_wall")
      .select(PRAYER_WALL_COLUMNS)
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .eq("is_answered", true)
      .gte("updated_at", since)
      .order("updated_at", { ascending: false })
      .limit(3),
    "answered prayer requests",
  );
  if (!wall) return null;
  const answeredAt = new Map(wall.map((row) => [row.id, row.updated_at]));
  return openWallRows(wall, { viewerId: userId, keys, hidden }).map((row) => ({
    ...withHiddenAuthor(row),
    answered_at: answeredAt.get(row.id) ?? "",
  }));
}

/**
 * The newest open request the viewer neither wrote nor prays for. The view
 * cannot tell the viewer's own anonymous requests, so they are dropped here; a
 * further page is read only when a whole page was the viewer's own.
 */
async function loadOpenPrayer({ client, orgId, groupId, userId, keys, hidden }: PrayerReader): Promise<PrayerWallRow[] | null> {
  for (let from = 0; ; from += OPEN_PRAYER_PAGE) {
    const page = readList(
      await client
        .from("prayer_wall")
        .select(PRAYER_WALL_COLUMNS)
        .eq("org_id", orgId)
        .eq("group_id", groupId)
        .eq("is_answered", false)
        .eq("mine", false)
        .eq("i_am_praying", false)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + OPEN_PRAYER_PAGE - 1),
      "Home's prayer request",
    );
    if (!page) return null;
    const other = openWallRows(page, { viewerId: userId, keys, hidden }).find((row) => !row.mine);
    if (other) return [withHiddenAuthor(other)];
    if (page.length < OPEN_PRAYER_PAGE) return [];
  }
}

/**
 * The group's events since `since`, and the series of every date saved on its own, however long ago it
 * ended: the date's notice, its join panel and its reply all come from its series.
 */
async function loadHomeEvents(
  client: SupabaseClient<Database>,
  { orgId, groupId, since }: { orgId: string; groupId: string; since: string },
): Promise<Event[] | null> {
  const events = readList(
    await client
      .from("events")
      .select("*")
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      // A date moved to before the window still replaces the one it stood on, so it is read by that date too.
      .or(
        `start_time.gte.${since},` +
          `and(recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${since})),` +
          `series_occurrence_date.gte.${since}`,
      )
      .order("start_time", { ascending: true })
      .limit(500),
    "Home events",
  ) as Event[] | null;
  if (!events) return null;
  const held = new Set(events.map((e) => e.id));
  const missing = [...new Set(events.flatMap((e) => (e.series_id && !held.has(e.series_id) ? [e.series_id] : [])))];
  if (missing.length === 0) return events;
  const series = readList(
    await client.from("events").select("*").eq("org_id", orgId).eq("group_id", groupId).in("id", missing),
    "Home events",
  ) as Event[] | null;
  return series && [...events, ...series];
}

/**
 * Every read a one-group Home makes, each reporting its own failure as null.
 * The client is a parameter and so untyped as to privilege; every chain
 * carries the caller's validated `orgId`.
 */
export async function loadGroupHomeReads(
  client: SupabaseClient<Database>,
  opts: {
    orgId: string;
    groupId: string;
    isLeader: boolean;
    userId: string;
    timeZone: string;
    now: Date;
    /** The viewer's hidden_group_people(); null when they couldn't be read. */
    hiddenPeople: HiddenPerson[] | null;
  },
): Promise<Omit<GroupHomeReads, "formEventIds" | "removals" | "spotsRead" | "teamRequests">> {
  const { orgId, groupId, isLeader, userId, timeZone, now, hiddenPeople } = opts;
  const hidden = hiddenById(hiddenPeople ?? []);
  const prayerKeys = loadPrayerKeys();
  if (!prayerKeys) logError("Prayer keys are not configured");
  const today = todayIn(timeZone, now);
  const nowIso = now.toISOString();
  const eventsSince = new Date(now.getTime() - EVENTS_LOOKBACK_MS).toISOString();
  const newSince = new Date(now.getTime() - NEW_WINDOW_MS);
  const newSinceIso = newSince.toISOString();
  const newSinceDay = dayKey(newSinceIso, timeZone);
  // A set block runs up to a year, so the signups read reaches that far.
  const lastServingDate = new Date(Date.parse(`${today}T00:00:00Z`) + 366 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const [
    events,
    rsvps,
    lessonCount,
    members,
    families,
    roster,
    servingTeams,
    myTeams,
    signups,
    pendingJoinCount,
    drafts,
    lessons,
    announcements,
    answeredPrayers,
    hasOpenPrayer,
    openPrayers,
  ] = await Promise.all([
    loadHomeEvents(client, { orgId, groupId, since: eventsSince }),
    fetchAll((from, to) =>
      client
        .from("rsvps")
        .select("*")
        .eq("org_id", orgId)
        .eq("user_id", userId)
        .order("id")
        .range(from, to),
    ).then((read) => readList(read, "the viewer's RSVPs") as Rsvp[] | null),
    // A failed count reads as no lessons, which drops the recording link and the ended panel.
    client
      .from("lectures")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .then(({ count, error, status }) => {
        // A head read has no body, so the status is the only detail an HTTP failure carries.
        if (error) logError("Failed to count lessons", error, { ids: { status } });
        return count ?? 0;
      }),
    // The Directory's reads and order, so Home's first names match its list.
    client
      .from("profiles_directory")
      .select("*")
      .eq("org_id", orgId)
      .order("last_name", { ascending: true })
      .then((read) => readList(read, "directory people") as DirectoryProfile[] | null),
    client
      .from("families_directory_full")
      .select("*")
      .eq("org_id", orgId)
      .order("family_name", { ascending: true })
      .then((read) => readList(read, "directory households") as unknown as FamilyDirectoryFull[] | null),
    fetchAll((from, to) =>
      client
        .from("group_members")
        .select("profile_id, joined_at")
        .eq("org_id", orgId)
        .eq("group_id", groupId)
        .order("profile_id")
        .range(from, to),
    ).then((read) => readList<RosterRow>(read, "the group's roster")),
    client
      .from("serving_team_settings")
      .select("team_id, schedule, window_weeks, date_from, date_to, teams!inner(name, group_id)")
      .eq("org_id", orgId)
      .eq("enabled", true)
      .eq("teams.group_id", groupId)
      .then((read) => readList(read, "serving team settings") as unknown as ServingTeamRow[] | null),
    client
      .from("team_members")
      .select("team_id, is_leader")
      .eq("org_id", orgId)
      .eq("profile_id", userId)
      .then((read) => readList(read, "the viewer's teams")),
    fetchAll((from, to) =>
      client
        .from("serving_signups")
        .select("team_id, service_date, teams!inner(name, group_id), serving_signup_attendees(profile_id)")
        .eq("org_id", orgId)
        .eq("teams.group_id", groupId)
        .gte("service_date", today)
        .lte("service_date", lastServingDate)
        .order("service_date")
        .order("id")
        .range(from, to),
    ).then((read) => readList(read, "upcoming serving dates") as unknown as ServingSignupRow[] | null),
    isLeader
      ? client
          .from("group_join_requests")
          .select("id", { count: "exact", head: true })
          .eq("org_id", orgId)
          .eq("group_id", groupId)
          .eq("status", "pending")
          .then(({ count, error }) => {
            if (error) logError("Failed to count join requests", error);
            return error ? null : (count ?? 0);
          })
      : Promise.resolve(0),
    isLeader
      ? client
          .from("announcements")
          .select("id, title")
          .eq("org_id", orgId)
          .eq("group_id", groupId)
          .eq("is_published", false)
          .order("created_at", { ascending: false })
          .then((read) => readList<DraftRow>(read, "draft announcements"))
      : Promise.resolve([] as DraftRow[]),
    client
      .from("lectures")
      .select("id, title, video_url, lecture_date, scripture_reference, created_at")
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .or(
        `and(lecture_date.gte.${newSinceDay},lecture_date.lte.${today}),` +
          `and(lecture_date.is.null,created_at.gte.${newSinceIso})`,
      )
      .order("lecture_date", { ascending: false, nullsFirst: true })
      .limit(20)
      .then((read) => readList<LessonRow>(read, "new lessons")),
    // Not limited to the new window: an empty result has to mean the group has none.
    client
      .from("announcements")
      .select("id, title, content, published_at, created_at")
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .eq("is_published", true)
      .lte("published_at", nowIso)
      .order("published_at", { ascending: false })
      .limit(3)
      .then((read) => readList<AnnouncementRow>(read, "new announcements")),
    withPrayerKeys(prayerKeys, (keys) =>
      loadAnsweredPrayers({ client, orgId, groupId, userId, keys, hidden }, newSinceIso),
    ),
    client
      .from("prayer_wall")
      .select("id")
      .eq("org_id", orgId)
      .eq("group_id", groupId)
      .eq("is_answered", false)
      .limit(1)
      .then((read) => {
        const rows = readList(read, "whether the group has a prayer request");
        return rows && rows.length > 0;
      }),
    withPrayerKeys(prayerKeys, (keys) => loadOpenPrayer({ client, orgId, groupId, userId, keys, hidden })),
  ]);

  return {
    events,
    rsvps,
    lessonCount,
    members,
    hiddenPeople,
    families,
    roster,
    servingTeams,
    myTeamIds: myTeams?.map((m) => m.team_id) ?? null,
    myLeadTeamIds: myTeams?.filter((m) => m.is_leader).map((m) => m.team_id) ?? null,
    signups,
    pendingJoinCount,
    drafts,
    lessons,
    announcements,
    answeredPrayers,
    hasOpenPrayer,
    openPrayers,
  };
}
