// What a one-group Home shows, built from its reads with the web Home's rules and words.
// Pure: `now` and the church's zone come in.
import type { DateTime } from "luxon";

import { EVENTS_LOOKBACK_MS, NEW_WINDOW_MS, type AnsweredPrayerRow, type GroupHomeReads, type LessonRow, type RosterRow, type ServingSignupRow } from "@/data/homeReads";
import type { Announcement, DirectoryHouseholdFull, DirectoryPerson, Event, PrayerWallRow, RsvpStatus } from "@/data/types";
import { anniversaryEntries, birthdayEntries, churchToday } from "@/screens/celebrationEntries";
import { announcementParagraphs } from "@/shared/announcementText";
import { dateState, isCancelledDate, type Removal } from "@/shared/cancelled";
import { cancelledNotices } from "@/shared/cancelledNotices";
import { celebrationSections } from "@/shared/celebrations";
import { coverOf, type Cover } from "@/shared/coverPhoto";
import { scopeFamilies, scopeMembers } from "@/shared/directoryScope";
import { ENDED_GRACE_MS, getJoinState, hasMeeting, meetingEndMs } from "@/shared/meetings";
import { displayName } from "@/shared/names";
import { prayerAuthorLabel } from "@/shared/prayer";
import { opensForm, withGoingPicked } from "@/shared/questions";
import { expandUpcomingEvents } from "@/shared/recurrence";
import { isWaiting, replyFor, replyKey, type ReplyKey, type ReplyRow } from "@/shared/replies";
import { dateSpots, placeLines, replyRules, type DateSpots, type PlaceLines, type SpotsRead } from "@/shared/spots";
import { dayKey, formatEventTime, formatInZone, localToUTCISO, zoned } from "@/shared/zone";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const MAX_NEW_TILES = 3;

export type HomeContext = {
  groupId: string;
  userId: string;
  timeZone: string;
  now: Date;
};

/**
 * Where a row or tile goes: a screen of the app, or a page of the web app for an area the app does not hold.
 * `anchored` is for a screen inside another tab, so Back there reaches that tab's first screen.
 */
export type HomeOpen = { app: string; anchored?: true } | { web: string };

export type HomeNotice = {
  kind: "skipped" | "moved" | "cancelled";
  key: string;
  title: string;
  detail: string | null;
  open: HomeOpen;
};

export type StartingNowEvent = {
  title: string;
  open: HomeOpen;
  meetingUrl: string | null;
  meetingId: string | null;
  passcode: string | null;
  startTime: string;
  endTime: string | null;
  leadMinutes: number;
  /** Where "Watch the recording" goes once the event ends; null when the group has no lesson. */
  recordings: HomeOpen | null;
};

export type WeekReply = {
  event: Event;
  eventId: string;
  date: string;
  status: RsvpStatus | null;
  spots: DateSpots;
  /** Under the answer: the member's place on a full date's list, and their household's. */
  place: PlaceLines;
  /** The answer came from the member's answer for every date. */
  fromSeries: boolean;
  /** The answers that can't be picked now. */
  off: readonly RsvpStatus[];
  /** Where Going goes instead of saving, when the event needs its page first. */
  form: string | null;
  /** The same page, for an event found to need it only when Going is tapped. */
  page: string;
};

export type WeekRow = {
  key: string;
  weekday: string;
  day: string;
  title: string;
  /** The time, or null on a date that has no event. */
  time: string | null;
  /** Shown only on one-time, monthly and yearly events. */
  place: string | null;
  serving: boolean;
  cover: Cover | null;
  open: HomeOpen;
  /** Set when the event asks for a reply here. */
  reply: WeekReply | null;
};

export type CelebrationRow = {
  kind: "birthday" | "anniversary";
  title: string;
  names: string;
  open: HomeOpen;
};

export type NewTile =
  | { kind: "lesson"; key: string; at: string; title: string; detail: string | null; open: HomeOpen }
  | { kind: "announcement"; key: string; at: string; title: string; text: string; open: HomeOpen }
  | { kind: "prayer"; key: string; at: string; body: string; name: string | null; open: HomeOpen }
  | { kind: "joined"; key: string; at: string; names: string; open: HomeOpen };

export type GroupHome = {
  notices: HomeNotice[];
  startingNow: StartingNowEvent | null;
  /** Null when a read it needs failed. */
  weekRows: WeekRow[] | null;
  celebrations: CelebrationRow[] | null;
  newTiles: NewTile[] | null;
  prayer: PrayerWallRow | null;
  prayerFailed: boolean;
  /**
   * Every read succeeded, nothing on the page has anything to show, and the
   * group has no upcoming event, published announcement or open prayer request
   * outside the page's windows either: the empty states say so in those words.
   */
  nothingAtAll: boolean;
  /** The reference each failed section shows. */
  references: { week: string | null; celebrations: string | null; fresh: string | null; prayer: string | null };
};

/** Today's date in `zone`, "YYYY-MM-DD". */
export function todayIn(zone: string, now: Date): string {
  return dayKey(now.toISOString(), zone);
}

const dateMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Whole days from the calendar date `today` to `date`. */
export function daysUntil(date: string, today: string): number {
  return Math.round((dateMs(date) - dateMs(today)) / DAY_MS);
}

/** "Sun, Nov 8", with the year added when it differs from `today`'s. */
export function formatServingDate(date: string, today: string): string {
  const withYear = date.slice(0, 4) !== today.slice(0, 4);
  return new Date(dateMs(date)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

const hasEnded = (occurrence: Event, now: Date) => meetingEndMs(occurrence.start_time, occurrence.end_time) <= now.getTime();

function inNextWeek(iso: string, now: Date): boolean {
  const ms = new Date(iso).getTime();
  return ms >= now.getTime() && ms < now.getTime() + WEEK_MS;
}

const monthDay = (iso: string, zone: string) => formatInZone(iso, zone, { month: "short", day: "numeric" });

const shortDate = (iso: string, zone: string) => formatInZone(iso, zone, { weekday: "short", month: "short", day: "numeric" });

function anchorsOf(events: Event[]): Map<string, Event> {
  return new Map(events.filter((e) => !e.series_id).map((e) => [e.id, e]));
}

/** The event's screen, on this date of it. */
const occurrencePath = (groupId: string, e: Event) => `/g/${groupId}/calendar/${e.id}?occurrence=${encodeURIComponent(e.start_time)}`;

function occurrenceOpen(groupId: string, e: Event): HomeOpen {
  return { app: occurrencePath(groupId, e) };
}

/** The day a date saved on its own was moved from, at some time on it, or null when its row does not say. */
function movedFrom(row: Event, zone: string): string | null {
  return row.series_home_date ? localToUTCISO(`${row.series_home_date}T12:00`, zone) : row.series_occurrence_date;
}

/** The anchor's time of day on the exception's own date, as an instant. */
function originalStart(row: Event, anchor: Event, zone: string): DateTime {
  const seriesTime = zoned(anchor.start_time, zone);
  return zoned(movedFrom(row, zone) ?? row.start_time, zone).set({
    hour: seriesTime.hour,
    minute: seriesTime.minute,
    second: seriesTime.second,
    millisecond: 0,
  });
}

/** "It's in the Fellowship Hall, not Room 204.", or null when neither time nor place differs. */
function movedDetail(row: Event, anchor: Event, zone: string): string | null {
  const start = row.start_time;
  const original = originalStart(row, anchor, zone);
  const originalIso = original.toUTC().toISO() ?? start;
  const place = row.location?.trim() || null;
  const oldPlace = anchor.location?.trim() || null;
  const timeMoved = original.toMillis() !== new Date(start).getTime();
  const placeMoved = place !== oldPlace;
  if (!timeMoved && !placeMoved) return null;

  const sameDay = dayKey(start, zone) === dayKey(originalIso, zone);
  const newWhen = !timeMoved
    ? ""
    : sameDay
      ? `at ${formatEventTime(start, zone)}`
      : `on ${shortDate(start, zone)} at ${formatEventTime(start, zone)}`;
  const oldWhen = !timeMoved ? "" : sameDay ? formatEventTime(originalIso, zone) : shortDate(originalIso, zone);
  const newWhere = placeMoved && place ? `in ${place}` : "";
  if (!timeMoved && !newWhere) return `It's no longer in ${oldPlace}.`;
  const oldWhere = !placeMoved || !oldPlace ? "" : timeMoved ? `in ${oldPlace}` : oldPlace;

  const after = [newWhen, newWhere].filter(Boolean).join(" ");
  const before = [oldWhen, oldWhere].filter(Boolean).join(" ");
  return before ? `It's ${after}, not ${before}.` : `It's ${after}.`;
}

/**
 * Cancelled dates, and deleted and moved dates of repeating events, in the next
 * 7 days, soonest first. A moved date counts when either its old or its new date is in that
 * window: moving this Sunday to next month is still news this week.
 */
export function dateNotices(events: Event[], ctx: HomeContext, removals: readonly Removal[] = []): HomeNotice[] {
  const { groupId, timeZone: zone, now } = ctx;
  const anchors = anchorsOf(events);
  const upcoming = expandUpcomingEvents(events, zone, now);
  const dated: { at: number; notice: HomeNotice }[] = cancelledNotices(events, removals, { now, timeZone: zone }).map(
    ({ key, at, title, detail, occurrence }) => ({
      at,
      notice: { kind: "cancelled", key, title, detail, open: occurrenceOpen(groupId, occurrence) },
    }),
  );

  for (const row of events) {
    if (!row.series_id) continue;
    const anchor = anchors.get(row.series_id);
    const title = anchor?.title ?? row.title;

    // A cancelled date is in the notices above, and only there.
    const state = dateState(row, row.start_time);
    if (isCancelledDate(state)) continue;

    if (state === "deleted") {
      // With every date cancelled, one deleted before is no news.
      if (anchor?.event_cancelled_at || row.event_cancelled_at) continue;
      if (!inNextWeek(row.start_time, now)) continue;
      const ofSeries = (o: Event) => o.id === row.series_id || o.series_id === row.series_id;
      // A deleted moved date can share its day with another date of the series.
      const day = dayKey(row.start_time, zone);
      if (upcoming.some((o) => ofSeries(o) && dayKey(o.start_time, zone) === day)) continue;
      const after = new Date(row.start_time).getTime();
      const next = upcoming.find(
        (o) => ofSeries(o) && new Date(o.start_time).getTime() > after,
      );
      dated.push({
        at: after,
        notice: {
          kind: "skipped",
          key: row.id,
          title: `No ${title} on ${monthDay(row.start_time, zone)}`,
          detail: next
            ? `The next one is ${shortDate(next.start_time, zone)} at ${formatEventTime(next.start_time, zone)}.`
            : null,
          open: next ? occurrenceOpen(groupId, next) : { app: `/g/${groupId}/calendar/${row.series_id}` },
        },
      });
      continue;
    }

    const from = movedFrom(row, zone);
    if (!anchor || !from) continue;
    const detail = movedDetail(row, anchor, zone);
    if (!detail) continue;
    if (!inNextWeek(row.start_time, now) && !inNextWeek(from, now)) continue;
    dated.push({
      at: new Date(from).getTime(),
      notice: {
        kind: "moved",
        key: row.id,
        title: `${title} on ${monthDay(from, zone)} moves`,
        detail,
        open: occurrenceOpen(groupId, row),
      },
    });
  }

  return dated.sort((a, b) => a.at - b.at).map((d) => d.notice);
}

/**
 * The event for the Clay join panel: one set to show on Home, from its join
 * window opening until the ended grace period runs out. Meeting fields live on
 * the series anchor; an exception row inherits them. A live event outranks one
 * that has ended. An ended event stays only while there is a lesson to send
 * people to: without one its panel has nothing but the title.
 */
function startingNowEvent(occurrences: Event[], anchors: Map<string, Event>, ctx: HomeContext, hasLessons: boolean) {
  const { now, groupId } = ctx;
  // Lessons are a page of the web app.
  const recordings: HomeOpen | null = hasLessons ? { web: `/g/${groupId}/lectures` } : null;
  const candidates = occurrences.flatMap((occurrence) => {
    const meeting = (occurrence.series_id && anchors.get(occurrence.series_id)) || occurrence;
    return hasMeeting(meeting) && meeting.meeting_show_on_dashboard ? [{ occurrence, meeting }] : [];
  });
  const stateOf = ({ occurrence: o, meeting: m }: (typeof candidates)[number]) =>
    getJoinState(now, o.start_time, o.end_time, m.meeting_lead_minutes);
  const chosen =
    candidates.find((c) => stateOf(c) === "live") ??
    candidates.find(
      (c) =>
        recordings !== null &&
        stateOf(c) === "ended" &&
        meetingEndMs(c.occurrence.start_time, c.occurrence.end_time) + ENDED_GRACE_MS > now.getTime(),
    );
  if (!chosen) return null;
  const { occurrence, meeting } = chosen;
  const panel: StartingNowEvent = {
    title: occurrence.title,
    open: occurrenceOpen(groupId, occurrence),
    meetingUrl: meeting.meeting_url,
    meetingId: meeting.meeting_id,
    passcode: meeting.meeting_passcode,
    startTime: occurrence.start_time,
    endTime: occurrence.end_time,
    leadMinutes: meeting.meeting_lead_minutes,
    recordings,
  };
  return { occurrence, panel };
}

/** Daily and weekly events, at any interval, are the regulars: they never ask for a reply here. */
function repeatsOften(event: Event, anchors: Map<string, Event>): boolean {
  if (event.series_id && !anchors.has(event.series_id)) return true;
  const frequency = event.series_id ? anchors.get(event.series_id)?.recurrence_frequency : event.recurrence_frequency;
  return frequency === "daily" || frequency === "weekly";
}

function dateReply(
  o: Event,
  anchors: Map<string, Event>,
  rsvps: readonly ReplyRow[],
  formEventIds: readonly string[] | null,
  spotsRead: SpotsRead,
  { groupId, userId, timeZone, now }: HomeContext,
): WeekReply {
  const key = replyKey(o, timeZone);
  const own = replyFor(rsvps, key, userId);
  const status = own?.status ?? null;
  // A date edited on its own follows its series' limit.
  const spots = dateSpots((o.series_id && anchors.get(o.series_id)) || o, key, spotsRead, { now, timeZone });
  const page = withGoingPicked(occurrencePath(groupId, o));
  return {
    event: o,
    eventId: key.eventId,
    date: key.date,
    status,
    spots,
    place: placeLines(spots, { status, isWaiting: isWaiting(own), fromSeries: own?.from_series }, userId),
    fromSeries: own?.from_series ?? false,
    off: replyRules(spots, userId, [userId], status).off,
    form: opensForm(formEventIds, key.eventId) ? page : null,
    page,
  };
}

/**
 * This week's rows in date order. serving_signups has no link to events, so a
 * serving date matches on the calendar date in the church's zone, on that
 * day's earliest listed event. A date with none listed gets its own row, unless
 * all of that day's events have ended.
 */
export function weekRows(
  occurrences: Event[],
  anchors: Map<string, Event>,
  rsvps: readonly ReplyRow[],
  formEventIds: readonly string[] | null,
  spotsRead: SpotsRead,
  signups: ServingSignupRow[],
  skip: Event | null,
  ctx: HomeContext,
): WeekRow[] {
  const { groupId, userId, timeZone: zone, now } = ctx;
  const today = todayIn(zone, now);
  const mine = signups.filter((s) => s.serving_signup_attendees.some((a) => a.profile_id === userId));
  const myDates = new Set(mine.map((s) => s.service_date));

  const listed = occurrences.filter(
    (o) => o !== skip && !hasEnded(o, now) && new Date(o.start_time).getTime() < now.getTime() + WEEK_MS,
  );
  const earliestListed = new Map<string, Event>();
  for (const o of listed) {
    const day = dayKey(o.start_time, zone);
    if (!earliestListed.has(day)) earliestListed.set(day, o);
  }

  const dated: { at: number; row: WeekRow }[] = listed.map((o) => {
    const quiet = repeatsOften(o, anchors);
    const day = dayKey(o.start_time, zone);
    return {
      at: new Date(o.start_time).getTime(),
      row: {
        key: `${o.id}-${o.start_time}`,
        weekday: formatInZone(o.start_time, zone, { weekday: "short" }),
        day: formatInZone(o.start_time, zone, { day: "numeric" }),
        title: o.title,
        time: formatEventTime(o.start_time, zone),
        place: quiet ? null : o.location,
        serving: myDates.has(day) && earliestListed.get(day) === o,
        cover: coverOf(o),
        open: occurrenceOpen(groupId, o),
        reply: !quiet && o.is_rsvp_enabled ? dateReply(o, anchors, rsvps, formEventIds, spotsRead, ctx) : null,
      },
    };
  });

  for (const s of mine) {
    if (earliestListed.has(s.service_date) || daysUntil(s.service_date, today) >= 7) continue;
    const onDay = occurrences.filter((o) => dayKey(o.start_time, zone) === s.service_date);
    if (onDay.length > 0 && onDay.every((o) => hasEnded(o, now))) continue;
    const date = zoned(s.service_date, zone);
    dated.push({
      at: date.toMillis(),
      row: {
        key: `serving-${s.team_id}-${s.service_date}`,
        weekday: date.toFormat("ccc"),
        day: date.toFormat("d"),
        title: s.teams.name,
        time: null,
        place: null,
        serving: true,
        cover: null,
        open: { app: `/g/${groupId}/group/serving/${s.team_id}`, anchored: true },
        reply: null,
      },
    });
  }

  return dated.sort((a, b) => a.at - b.at).map((d) => d.row);
}

/** "Grace Chen", "Grace Chen and Elena Park", "Grace Chen, Elena Park and 3 more". */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** Who has a birthday or anniversary this week, as the group's Directory lists them, nearest first. */
function celebrationRows(
  people: DirectoryPerson[],
  households: DirectoryHouseholdFull[],
  roster: RosterRow[],
  ctx: HomeContext,
): CelebrationRow[] {
  const { groupId, timeZone, now } = ctx;
  const today = churchToday(timeZone, now);
  const scope = { kind: "group", groupId } as const;
  const rosters = { [groupId]: new Set(roster.map((r) => r.profile_id)) };
  const inGroup = scopeMembers(people, scope, rosters, [groupId]);
  const householdsInGroup = scopeFamilies(households, scope, rosters, [groupId]);
  const thisWeek = <T extends { month: number; day: number }>(entries: T[]) =>
    celebrationSections(entries, "week", today)[0]?.entries ?? [];
  const birthdays = thisWeek(birthdayEntries(inGroup, householdsInGroup, false));
  const anniversaries = thisWeek(anniversaryEntries(householdsInGroup, today));
  // The Directory's birthday and anniversary lists are views inside its tab, which is where both rows go.
  const open: HomeOpen = { app: `/g/${groupId}/directory` };
  const rows: CelebrationRow[] = [];
  if (birthdays.length > 0) {
    rows.push({
      kind: "birthday",
      title: birthdays.length === 1 ? "Birthday this week" : "Birthdays this week",
      names: namesLine(birthdays.map((b) => b.name)),
      open,
    });
  }
  if (anniversaries.length > 0) {
    rows.push({
      kind: "anniversary",
      title: anniversaries.length === 1 ? "Anniversary this week" : "Anniversaries this week",
      names: namesLine(anniversaries.map((a) => a.coupleName)),
      open,
    });
  }
  return rows;
}

/** "Sam & Priya Alvarez", or each full name when the last names differ. */
export function joinedNames(people: readonly DirectoryPerson[]): string {
  const lastNames = new Set(people.map((p) => p.last_name?.trim() || ""));
  const [only] = lastNames;
  const parts =
    lastNames.size === 1
      ? people.map((p) => p.preferred_name?.trim() || p.first_name?.trim() || "")
      : people.map((p) => displayName(p));
  const present = parts.filter(Boolean);
  const list = present.length > 1 ? `${present.slice(0, -1).join(", ")} & ${present[present.length - 1]}` : (present[0] ?? "");
  return lastNames.size === 1 && only ? `${list} ${only}`.trim() : list;
}

/**
 * Who joined, excluding the viewer. A roster row with no directory row is
 * someone who can't be named, who stays out. People from one household who joined on the
 * same day in the church's zone share a tile.
 */
function joinedTiles(roster: RosterRow[], people: DirectoryPerson[], cutoff: number, ctx: HomeContext): NewTile[] {
  const { groupId, userId, timeZone: zone } = ctx;
  const byId = new Map(people.map((m) => [m.id, m]));
  const groups = new Map<string, { at: string; people: DirectoryPerson[] }>();
  for (const row of roster) {
    const person = byId.get(row.profile_id);
    if (!person || person.id === userId || new Date(row.joined_at).getTime() < cutoff) continue;
    const key = person.family_id ? `${person.family_id}-${dayKey(row.joined_at, zone)}` : person.id;
    const entry = groups.get(key);
    if (entry) {
      entry.people.push(person);
      if (row.joined_at > entry.at) entry.at = row.joined_at;
    } else {
      groups.set(key, { at: row.joined_at, people: [person] });
    }
  }
  return [...groups.entries()].map(([key, { at, people: joined }]) => ({
    kind: "joined" as const,
    key: `joined-${key}`,
    at,
    names: joinedNames(joined),
    open: { app: `/g/${groupId}/directory` },
  }));
}

/** Plain text from announcement content, which may be JSON blocks or HTML, cut to the preview's length. */
export function announcementText(content: string): string {
  return announcementParagraphs(content)
    .map((p) => p.text)
    .join(" ")
    .slice(0, 140);
}

/** A lesson is as new as its date; an undated one, as new as when it was added. */
function lessonInstant(lesson: LessonRow, zone: string): string {
  return lesson.lecture_date ? (zoned(lesson.lecture_date, zone).toUTC().toISO() ?? lesson.created_at) : lesson.created_at;
}

/** The newest 3 things from the last 14 days, across lessons, announcements, answered prayers and joins. */
export function newTiles(
  lessons: LessonRow[],
  announcements: Announcement[],
  answered: AnsweredPrayerRow[],
  roster: RosterRow[],
  people: DirectoryPerson[],
  ctx: HomeContext,
): NewTile[] {
  const { groupId, timeZone: zone, now } = ctx;
  const cutoff = now.getTime() - NEW_WINDOW_MS;
  const today = todayIn(zone, now);

  const tiles: NewTile[] = [
    ...lessons.map(
      (l): NewTile => ({
        kind: "lesson",
        key: `lesson-${l.id}`,
        at: lessonInstant(l, zone),
        title: l.title,
        detail:
          [l.scripture_reference, l.lecture_date && formatServingDate(l.lecture_date, today)].filter(Boolean).join(" · ") || null,
        open: { web: `/g/${groupId}/lectures/${l.id}` },
      }),
    ),
    ...announcements.map(
      (a): NewTile => ({
        kind: "announcement",
        key: `announcement-${a.id}`,
        at: a.published_at || a.created_at,
        title: a.title,
        text: announcementText(a.content),
        open: { app: `/g/${groupId}/announcements/${a.id}` },
      }),
    ),
    ...answered.map(
      (p): NewTile => ({
        kind: "prayer",
        key: `prayer-${p.id}`,
        at: p.answered_at,
        body: p.body,
        name: p.is_anonymous ? null : prayerAuthorLabel(p),
        open: { app: `/g/${groupId}/group/prayer`, anchored: true },
      }),
    ),
    ...joinedTiles(roster, people, cutoff, ctx),
  ];

  return tiles
    .filter((tile) => new Date(tile.at).getTime() >= cutoff && new Date(tile.at) <= now)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, MAX_NEW_TILES);
}

/** "Today", "Yesterday", "3 days ago", "Last week", counted in calendar days in the church's zone. */
export function tileAge(iso: string, zone: string, now: Date): string {
  const days = daysUntil(todayIn(zone, now), dayKey(iso, zone));
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return days < 14 ? "Last week" : "2 weeks ago";
}

/** The viewer's replies with the one for `key` set to `status`, or cleared. */
export function withReply(
  rsvps: readonly ReplyRow[],
  key: Pick<ReplyKey, "eventId" | "date">,
  userId: string,
  status: RsvpStatus | null,
): ReplyRow[] {
  const others = rsvps.filter(
    (row) => !(row.user_id === userId && row.event_id === key.eventId && row.occurrence_date === key.date),
  );
  return status ? [...others, { event_id: key.eventId, user_id: userId, status, occurrence_date: key.date, waiting_order: null, from_series: false }] : others;
}

/** Whether a reply to this event's dates is known only from a new read: one with a limit may have put it on the waiting list. */
export const isLimited = (events: readonly Event[] | null, eventId: string): boolean =>
  !!events?.some((e) => e.id === eventId && e.spot_limit !== null);

/**
 * Dates from the lookback on, and any date that started earlier but ended within the grace, which can
 * still hold the join panel. Expansion reaches back by the longest event so such a date is produced at all.
 */
function recentOccurrences(events: Event[], ctx: HomeContext): Event[] {
  const { timeZone, now } = ctx;
  const since = now.getTime() - EVENTS_LOOKBACK_MS;
  const longest = Math.max(0, ...events.map((e) => meetingEndMs(e.start_time, e.end_time) - new Date(e.start_time).getTime()));
  return expandUpcomingEvents(events, timeZone, new Date(since - longest)).filter(
    (o) => new Date(o.start_time).getTime() >= since || meetingEndMs(o.start_time, o.end_time) + ENDED_GRACE_MS > now.getTime(),
  );
}

export function buildGroupHome(reads: GroupHomeReads, ctx: HomeContext): GroupHome {
  const { now } = ctx;
  const { events, rsvps, people, households, roster, signups, failed } = reads;

  let notices: HomeNotice[] = [];
  let starting: ReturnType<typeof startingNowEvent> = null;
  let rows: WeekRow[] | null = null;
  let eventsAhead = false;
  if (events) {
    const anchors = anchorsOf(events);
    const occurrences = recentOccurrences(events, ctx);
    notices = dateNotices(events, ctx, reads.removals);
    starting = startingNowEvent(occurrences, anchors, ctx, reads.lessonCount > 0);
    eventsAhead = occurrences.some((o) => !hasEnded(o, now));
    // Replies pick the chosen button and signups the serving mark, so the rows fail with either.
    rows =
      rsvps && signups
        ? weekRows(occurrences, anchors, rsvps, reads.formEventIds, reads.spots, signups, starting?.occurrence ?? null, ctx)
        : null;
  }

  const celebrations = people && households && roster ? celebrationRows(people, households, roster, ctx) : null;

  // Answered requests fail with the prayer read, which is the prayer section's
  // failure; the rest of the feed does not depend on them.
  const tiles =
    reads.lessons && reads.announcements && roster && people
      ? newTiles(reads.lessons, reads.announcements, reads.answeredPrayers ?? [], roster, people, ctx)
      : null;

  const prayer = reads.openPrayers?.[0] ?? null;
  const prayerFailed =
    reads.openPrayers === null || reads.answeredPrayers === null || (prayer === null && reads.hasOpenPrayer === null);

  const nothingAtAll =
    notices.length === 0 &&
    !starting &&
    rows?.length === 0 &&
    celebrations?.length === 0 &&
    tiles?.length === 0 &&
    !eventsAhead &&
    reads.announcements?.length === 0 &&
    reads.openPrayers?.length === 0 &&
    reads.hasOpenPrayer === false &&
    !prayerFailed;

  return {
    notices,
    startingNow: starting?.panel ?? null,
    weekRows: rows,
    celebrations,
    newTiles: tiles,
    prayer,
    prayerFailed,
    nothingAtAll,
    references: {
      week: failed.events ?? failed.rsvps ?? failed.signups ?? null,
      celebrations: failed.directory ?? failed.roster ?? null,
      fresh: failed.lessons ?? failed.announcements ?? failed.roster ?? failed.directory ?? null,
      prayer: failed.prayer ?? failed.answered ?? null,
    },
  };
}
