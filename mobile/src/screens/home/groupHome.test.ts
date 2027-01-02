// The web Home's own cases, run against the app's port of its rules.
import { NOT_CANCELLED } from "@/data/cancelledEvents";
import type { AnsweredPrayerRow, GroupHomeReads, LessonRow, ServingSignupRow } from "@/data/homeReads";
import { hiddenDirectoryRow } from "@/data/hiddenPeople";
import { hiddenPerson } from "@/data/testing/hiddenPeopleRpc";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import type { Announcement, DirectoryHouseholdFull, DirectoryPerson, Event, PrayerWallRow } from "@/data/types";
import type { ReplyRow } from "@/shared/replies";
import { NO_SPOTS_READ } from "@/shared/spots";

import {
  announcementText,
  buildGroupHome,
  dateNotices,
  isLimited,
  joinedNames,
  namesLine,
  newTiles,
  tileAge,
  withReply,
  type HomeContext,
} from "./groupHome";

const ZONE = "America/New_York";
// Tuesday, Nov 3, 2026, 9:00 AM in New York.
const NOW = new Date("2026-11-03T14:00:00Z");
const TODAY = "2026-11-03";
const GROUP = "g1";
const USER = "me";

const ctx = (over: Partial<HomeContext> = {}): HomeContext => ({ groupId: GROUP, userId: USER, timeZone: ZONE, now: NOW, ...over });

function event(over: Partial<Event> & { id: string; start_time: string }): Event {
  return {
    group_id: GROUP,
    title: over.id,
    description: null,
    location: null,
    end_time: null,
    calendar_id: null,
    is_rsvp_enabled: true,
    show_attendee_list: true,
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    series_home_date: null,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: true,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
    ask_food_needs: false,
    chat_enabled: false,
    spot_limit: null,
    reply_by: null,
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
    ...NO_HEAD_COUNT_SETTINGS,
    ...NOT_CANCELLED,
    ...over,
  };
}

// Sundays at 9:30 AM New York, anchored on Oct 4.
const SUNDAYS = event({
  id: "sundays",
  title: "Sunday morning",
  start_time: "2026-10-04T13:30:00Z",
  location: "Room 204",
  recurrence_frequency: "weekly",
  recurrence_end_mode: "never",
});
const NOV_8 = "2026-11-08T14:30:00.000Z";
const NOV_15 = "2026-11-15T14:30:00.000Z";

const cancelled = (start: string, over: Partial<Event> = {}) =>
  event({
    id: `cancelled-${start}`,
    title: "Sunday morning",
    start_time: start,
    series_id: "sundays",
    series_occurrence_date: start,
    is_cancelled: true,
    ...over,
  });

const moved = (original: string, over: Partial<Event>) =>
  event({
    id: `moved-${original}`,
    title: "Sunday morning",
    start_time: original,
    location: "Room 204",
    series_id: "sundays",
    series_occurrence_date: original,
    ...over,
  });

function reads(over: Partial<GroupHomeReads> = {}): GroupHomeReads {
  return {
    events: [],
    removals: [],
    rsvps: [],
    formEventIds: [],
    spots: NO_SPOTS_READ,
    lessonCount: 0,
    people: [],
    households: [],
    roster: [],
    signups: [],
    lessons: [],
    announcements: [],
    answeredPrayers: [],
    hasOpenPrayer: false,
    openPrayers: [],
    failed: {},
    ...over,
  };
}

const person = (over: Partial<DirectoryPerson> & { id: string }) =>
  ({
    first_name: over.id,
    last_name: "Alvarez",
    preferred_name: null,
    family_id: null,
    birth_month: null,
    birth_day: null,
    avatar_url: null,
    ...over,
  }) as DirectoryPerson;

const signup = (teamId: string, date: string, attendees: string[] = ["someone"]): ServingSignupRow => ({
  team_id: teamId,
  service_date: date,
  teams: { name: teamId },
  serving_signup_attendees: attendees.map((profile_id) => ({ profile_id })),
});

const eventPage = (id: string, start: string) => ({ app: `/g/${GROUP}/calendar/${id}?occurrence=${encodeURIComponent(start)}` });

describe("dateNotices", () => {
  it("names a deleted date and the next one in the church's time zone", () => {
    const [notice] = dateNotices([SUNDAYS, cancelled(NOV_8)], ctx());
    expect(notice).toMatchObject({
      kind: "skipped",
      title: "No Sunday morning on Nov 8",
      detail: "The next one is Sun, Nov 15 at 9:30 AM.",
    });
    expect(notice.open).toEqual(eventPage("sundays", NOV_15));
  });

  it("leaves out the second line and opens the series when there is no later date", () => {
    const ended = event({ ...SUNDAYS, recurrence_end_mode: "until", recurrence_until: "2026-11-08T23:00:00Z" });
    const [notice] = dateNotices([ended, cancelled(NOV_8)], ctx());
    expect(notice.detail).toBeNull();
    expect(notice.open).toEqual({ app: `/g/${GROUP}/calendar/sundays` });
  });

  it("drops a deleted date that has passed or is more than 7 days away", () => {
    const passed = cancelled("2026-11-01T14:30:00.000Z");
    expect(dateNotices([SUNDAYS, passed, cancelled(NOV_15)], ctx())).toEqual([]);
  });

  it("says nothing about a deleted moved date whose day still has one", () => {
    const movedOntoNext = { ...cancelled(NOV_8), start_time: NOV_15 };
    const nextWeek = ctx({ now: new Date("2026-11-10T12:00:00Z") });
    expect(dateNotices([SUNDAYS, movedOntoNext], nextWeek)).toEqual([]);
  });

  it("names the day an edited date stood on before its event moved, never the stand-in", () => {
    const row = moved(NOV_8, { location: "Fellowship Hall", series_occurrence_date: "2054-11-08T14:30:00.000Z", series_home_date: "2026-11-08" });
    const [notice] = dateNotices([SUNDAYS, row], ctx());
    expect(notice.title).toBe("Sunday morning on Nov 8 moves");
    expect(notice.detail).not.toContain("2054");
  });

  it("says where a moved date went", () => {
    const [notice] = dateNotices([SUNDAYS, moved(NOV_8, { location: "Fellowship Hall" })], ctx());
    expect(notice).toMatchObject({
      kind: "moved",
      title: "Sunday morning on Nov 8 moves",
      detail: "It's in Fellowship Hall, not Room 204.",
      open: eventPage(`moved-${NOV_8}`, NOV_8),
    });
  });

  it("says when a moved date's time changed, and its place as well", () => {
    const later = "2026-11-08T15:30:00.000Z";
    expect(dateNotices([SUNDAYS, moved(NOV_8, { start_time: later })], ctx())[0].detail).toBe("It's at 10:30 AM, not 9:30 AM.");
    expect(dateNotices([SUNDAYS, moved(NOV_8, { start_time: later, location: "Hall" })], ctx())[0].detail).toBe(
      "It's at 10:30 AM in Hall, not 9:30 AM in Room 204.",
    );
  });

  it("names the date when a moved date lands on another day", () => {
    const monday = "2026-11-09T14:30:00.000Z";
    expect(dateNotices([SUNDAYS, moved(NOV_8, { start_time: monday })], ctx())[0].detail).toBe(
      "It's on Mon, Nov 9 at 9:30 AM, not Sun, Nov 8.",
    );
  });

  it("says so when a moved date loses its place", () => {
    expect(dateNotices([SUNDAYS, moved(NOV_8, { location: null })], ctx())[0].detail).toBe("It's no longer in Room 204.");
  });

  it("does not call a title-only edit a move", () => {
    expect(dateNotices([SUNDAYS, moved(NOV_8, { title: "Harvest Sunday" })], ctx())).toEqual([]);
  });

  it("reads a move's time across the clock change, keeping the series' wall clock", () => {
    // The anchor sits in daylight time; Nov 8 at 9:30 AM New York is in standard time.
    expect(dateNotices([SUNDAYS, moved(NOV_8, {})], ctx())).toEqual([]);
  });

  it("keeps a moved date on notice while its old date is still ahead, even when the new one is far off", () => {
    const farOff = "2026-12-06T14:30:00.000Z";
    expect(dateNotices([SUNDAYS, moved(NOV_8, { start_time: farOff })], ctx())).toHaveLength(1);
  });

  it("shows a moved date whose new date is in the window but old date is not", () => {
    const notices = dateNotices([SUNDAYS, moved("2026-11-15T14:30:00.000Z", { start_time: "2026-11-05T14:30:00.000Z" })], ctx());
    expect(notices).toHaveLength(1);
  });

  it("gives no notice for a date more than 7 days away either way", () => {
    const notices = dateNotices([SUNDAYS, moved("2026-11-22T14:30:00.000Z", { location: "Hall" })], ctx());
    expect(notices).toEqual([]);
  });
});

describe("the Starting now panel", () => {
  const CALL = { meeting_url: "https://zoom.us/j/1", meeting_lead_minutes: 15, title: "Call" };

  it("opens at the event's lead time and not before", () => {
    const call = event({ id: "call", start_time: "2026-11-03T14:10:00Z", ...CALL });
    const before = buildGroupHome(reads({ events: [event({ ...call, start_time: "2026-11-03T14:20:00Z" })] }), ctx());
    expect(before.startingNow).toBeNull();
    expect(buildGroupHome(reads({ events: [call] }), ctx()).startingNow).toMatchObject({
      meetingUrl: "https://zoom.us/j/1",
      open: eventPage("call", "2026-11-03T14:10:00Z"),
    });
  });

  const ended = (hoursAgo: number) =>
    event({
      id: "call",
      start_time: new Date(NOW.getTime() - (hoursAgo + 1) * 3_600_000).toISOString(),
      end_time: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
      ...CALL,
    });

  it("stays through the ended grace period when there is a lesson to open, then goes", () => {
    const withLesson = (hoursAgo: number) => buildGroupHome(reads({ events: [ended(hoursAgo)], lessonCount: 1 }), ctx());
    expect(withLesson(2).startingNow).toMatchObject({ title: "Call", recordings: { app: "/g/g1/lessons" } });
    expect(withLesson(4).startingNow).toBeNull();
  });

  it("keeps a long event that started before the lookback while its end is within the grace", () => {
    const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
    const long = event({ id: "retreat", start_time: hoursAgo(25), end_time: hoursAgo(1), ...CALL, title: "Retreat" });
    expect(buildGroupHome(reads({ events: [long], lessonCount: 1 }), ctx()).startingNow).toMatchObject({ title: "Retreat" });
    // The same length on a weekly series: the date that began yesterday morning is produced and kept.
    const weekly = event({
      ...long,
      id: "weekly",
      start_time: hoursAgo(25 + 7 * 24),
      end_time: hoursAgo(1 + 7 * 24),
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
    });
    expect(buildGroupHome(reads({ events: [weekly], lessonCount: 1 }), ctx()).startingNow).toMatchObject({ title: "Retreat" });
  });

  it("goes as soon as the event ends when there is no lesson to open", () => {
    const home = buildGroupHome(reads({ events: [ended(2)], lessonCount: 0 }), ctx());
    expect(home.startingNow).toBeNull();
    expect(home.nothingAtAll).toBe(true);
  });

  it("shows a live event whether or not there is a lesson", () => {
    const live = event({ id: "call", start_time: "2026-11-03T14:10:00Z", ...CALL });
    expect(buildGroupHome(reads({ events: [live], lessonCount: 0 }), ctx()).startingNow).toMatchObject({
      title: "Call",
      recordings: null,
    });
  });

  it("shows only an event set to show on Home, and only one with meeting details", () => {
    const start = "2026-11-03T14:10:00Z";
    const hidden = event({ id: "c", start_time: start, ...CALL, meeting_show_on_dashboard: false });
    const noMeeting = event({ id: "c", start_time: start });
    expect(buildGroupHome(reads({ events: [hidden] }), ctx()).startingNow).toBeNull();
    expect(buildGroupHome(reads({ events: [noMeeting] }), ctx()).startingNow).toBeNull();
  });

  it("takes the meeting from the series for a moved date", () => {
    const series = event({ ...SUNDAYS, meeting_url: "https://meet.google.com/a", recurrence_frequency: "monthly" });
    const exception = moved("2026-11-08T14:30:00.000Z", { start_time: "2026-11-03T14:10:00.000Z" });
    const home = buildGroupHome(reads({ events: [series, exception] }), ctx());
    expect(home.startingNow?.meetingUrl).toBe("https://meet.google.com/a");
  });

  it("prefers a live event to one that has ended, and takes it out of This week", () => {
    const over = event({ id: "ended", start_time: "2026-11-03T11:00:00Z", end_time: "2026-11-03T12:00:00Z", ...CALL, title: "Ended" });
    const live = event({ id: "live", start_time: "2026-11-03T14:10:00Z", ...CALL, title: "Live" });
    const home = buildGroupHome(reads({ events: [over, live] }), ctx());
    expect(home.startingNow?.title).toBe("Live");
    expect(home.weekRows?.map((r) => r.title)).toEqual([]);
  });
});

describe("This week", () => {
  const replyOf = (row: { reply: { eventId: string; date: string; status: string | null } | null } | undefined) =>
    row?.reply ? { eventId: row.reply.eventId, date: row.reply.date, status: row.reply.status } : null;

  it("lists an event set to every 2 weeks in a week it has a date, and not in a week it skips", () => {
    const fortnight = event({ ...SUNDAYS, start_time: "2026-10-25T13:30:00Z", recurrence_interval: 2 });
    const rowsAt = (now: string) => buildGroupHome(reads({ events: [fortnight] }), ctx({ now: new Date(now) })).weekRows ?? [];
    expect(rowsAt("2026-11-03T14:00:00Z")).toHaveLength(1);
    expect(rowsAt("2026-11-10T14:00:00Z")).toHaveLength(0);
    expect(rowsAt("2026-11-17T14:00:00Z")).toHaveLength(1);
    const weekly = event({ ...SUNDAYS, start_time: "2026-10-25T13:30:00Z" });
    expect(buildGroupHome(reads({ events: [weekly] }), ctx({ now: new Date("2026-11-10T14:00:00Z") })).weekRows ?? []).toHaveLength(1);
  });

  it("keeps every daily and weekly event quiet, at any interval, with no place or replies", () => {
    for (const [frequency, interval] of [
      ["daily", 1],
      ["weekly", 1],
      ["weekly", 2],
    ] as const) {
      const series = event({
        ...SUNDAYS,
        start_time: "2026-10-11T13:30:00Z",
        recurrence_frequency: frequency,
        recurrence_interval: interval,
      });
      const rows = buildGroupHome(reads({ events: [series] }), ctx()).weekRows ?? [];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.reply).toBeNull();
        expect(row.place).toBeNull();
      }
    }
  });

  it("adds the place and replies to a one-time, monthly and yearly event", () => {
    const start = "2026-11-07T22:30:00Z";
    for (const frequency of [null, "monthly", "yearly"] as const) {
      const e = event({ id: "potluck", start_time: start, location: "The Okafors' home", recurrence_frequency: frequency });
      const rsvps: ReplyRow[] = [{ event_id: "potluck", user_id: USER, status: "maybe", occurrence_date: "2026-11-07", waiting_order: null, from_series: false }];
      const [row] = buildGroupHome(reads({ events: [e], rsvps }), ctx()).weekRows ?? [];
      expect(row).toMatchObject({
        weekday: "Sat",
        day: "7",
        time: "5:30 PM",
        place: "The Okafors' home",
        reply: { eventId: "potluck", date: "2026-11-07", status: "maybe" },
      });
      // The date itself rides along, which is what the reply is saved against.
      expect(row.reply?.event.id).toBe("potluck");
      expect(new Date(row.reply!.event.start_time).toISOString()).toBe("2026-11-07T22:30:00.000Z");
    }
  });

  it("shows the reply for this date of a monthly event, not one for another date", () => {
    const monthly = event({ id: "supper", start_time: "2026-10-07T22:30:00Z", recurrence_frequency: "monthly" });
    const reply = (occurrence_date: string | null, user_id = USER): ReplyRow => ({ event_id: "supper", user_id, status: "no", occurrence_date, waiting_order: null, from_series: false });
    const status = (rsvps: ReplyRow[]) => replyOf(buildGroupHome(reads({ events: [monthly], rsvps }), ctx()).weekRows?.[0]);

    expect(status([reply("2026-12-07")])).toEqual({ eventId: "supper", date: "2026-11-07", status: null });
    expect(status([reply("2026-11-07", "someone-else")])?.status).toBeNull();
    expect(status([reply("2026-11-07")])?.status).toBe("no");
    expect(status([reply(null)])?.status).toBe("no");
  });

  it("saves a moved date of a monthly event against its series and its series day", () => {
    const monthly = event({ id: "supper", start_time: "2026-10-07T22:30:00Z", recurrence_frequency: "monthly" });
    const exception = event({
      id: "moved-supper",
      title: "supper",
      start_time: "2026-11-08T23:00:00Z",
      series_id: "supper",
      series_occurrence_date: "2026-11-07T23:30:00.000Z",
    });
    const rsvps: ReplyRow[] = [{ event_id: "moved-supper", user_id: USER, status: "yes", occurrence_date: "2026-11-07", waiting_order: null, from_series: false }];
    const rows = buildGroupHome(reads({ events: [monthly, exception], rsvps }), ctx()).weekRows ?? [];
    expect(rows.map(replyOf)).toEqual([{ eventId: "supper", date: "2026-11-07", status: "yes" }]);
  });

  it("asks nothing when replies are off", () => {
    const e = event({ id: "x", start_time: "2026-11-07T22:30:00Z", is_rsvp_enabled: false });
    const [row] = buildGroupHome(reads({ events: [e] }), ctx()).weekRows ?? [];
    expect(row.reply).toBeNull();
  });

  it("keeps a moved date of a weekly event quiet, reading the frequency off its series", () => {
    const exception = moved(NOV_8, { location: "Hall" });
    const rows = buildGroupHome(reads({ events: [SUNDAYS, exception] }), ctx()).weekRows ?? [];
    const row = rows.find((r) => r.key.startsWith("moved"));
    expect(row?.reply).toBeNull();
    expect(row?.place).toBeNull();
  });

  it("covers the next 7 days and no further", () => {
    const rows = (start: string) => buildGroupHome(reads({ events: [event({ id: "e", start_time: start })] }), ctx()).weekRows ?? [];
    expect(rows("2026-11-10T13:59:00Z")).toHaveLength(1);
    expect(rows("2026-11-10T14:01:00Z")).toHaveLength(0);
  });

  it("marks only the earliest event on a date you're serving, in the church's time zone", () => {
    const early = event({ id: "early", start_time: "2026-11-08T14:30:00Z" });
    const late = event({ id: "late", start_time: "2026-11-09T01:30:00Z" });
    const rows =
      buildGroupHome(reads({ events: [early, late], signups: [signup("Greeters", "2026-11-08", [USER])] }), ctx()).weekRows ?? [];
    expect(rows.map((r) => [r.title, r.serving])).toEqual([
      ["early", true],
      ["late", false],
    ]);
  });

  describe("a date you're serving when its earliest event isn't listed", () => {
    const servingToday = [signup("Greeters", TODAY, [USER])];
    const service = event({ id: "service", start_time: "2026-11-03T14:30:00Z" });
    const finished = event({ id: "finished", start_time: "2026-11-03T13:00:00Z", end_time: "2026-11-03T13:30:00Z" });
    const call = event({
      id: "call",
      start_time: "2026-11-03T13:50:00Z",
      end_time: "2026-11-03T14:20:00Z",
      meeting_url: "https://zoom.us/j/1",
    });
    const rowsFor = (events: Event[]) =>
      (buildGroupHome(reads({ events, signups: servingToday }), ctx()).weekRows ?? []).map((r) => [r.title, r.serving]);

    it("marks the next event once an earlier one has ended", () => {
      expect(rowsFor([finished, service])).toEqual([["service", true]]);
    });

    it("marks the next event while an earlier one holds the join panel", () => {
      expect(rowsFor([call, service])).toEqual([["service", true]]);
    });

    it("gives the date its own row while its only event holds the join panel", () => {
      expect(rowsFor([call])).toEqual([["Greeters", true]]);
    });

    it("drops the date once all its events have ended", () => {
      expect(rowsFor([finished])).toEqual([]);
    });

    it("drops the date while its only event sits in the join panel's ended grace period", () => {
      const endedCall = { ...call, start_time: "2026-11-03T13:00:00Z", end_time: "2026-11-03T13:50:00Z" };
      const home = buildGroupHome(reads({ events: [endedCall], signups: servingToday, lessonCount: 1 }), ctx());
      expect(home.startingNow?.title).toBe("call");
      expect(home.weekRows).toEqual([]);
    });
  });

  it("gives a serving date with no event its own row, in date order, opening the team", () => {
    const wed = event({ id: "wed", start_time: "2026-11-04T23:00:00Z" });
    const rows = buildGroupHome(reads({ events: [wed], signups: [signup("Greeters", "2026-11-08", [USER])] }), ctx()).weekRows ?? [];
    expect(rows.map((r) => [r.title, r.time, r.serving, r.weekday, r.day])).toEqual([
      ["wed", "6:00 PM", false, "Wed", "4"],
      ["Greeters", null, true, "Sun", "8"],
    ]);
    expect(rows[1].open).toEqual({ app: `/g/${GROUP}/group/serving/Greeters`, anchored: true });
  });

  it("does not list a date someone else is serving, or a serving date past the week", () => {
    const rows =
      buildGroupHome(reads({ signups: [signup("Greeters", "2026-11-08"), signup("Greeters", "2026-11-15", [USER])] }), ctx())
        .weekRows ?? [];
    expect(rows).toEqual([]);
  });

  it("fails with the viewer's replies, not as an empty list", () => {
    const home = buildGroupHome(reads({ rsvps: null, failed: { rsvps: "ref-1" } }), ctx());
    expect(home.weekRows).toBeNull();
    expect(home.references.week).toBe("ref-1");
    expect(home.nothingAtAll).toBe(false);
  });

  it("fails with the serving dates, so someone serving never reads as not serving", () => {
    const events = [event({ id: "e", start_time: "2026-11-05T14:00:00Z" })];
    expect(buildGroupHome(reads({ events, signups: null }), ctx()).weekRows).toBeNull();
  });

  it("sets and clears the viewer's reply for one date, leaving other dates and other people", () => {
    const held: ReplyRow[] = [
      { event_id: "e", user_id: USER, status: "yes", occurrence_date: "2026-11-07", waiting_order: null, from_series: false },
      { event_id: "e", user_id: USER, status: "no", occurrence_date: "2026-12-07", waiting_order: null, from_series: false },
      { event_id: "e", user_id: "other", status: "yes", occurrence_date: "2026-11-07", waiting_order: null, from_series: false },
    ];
    const key = { eventId: "e", date: "2026-11-07" };
    expect(withReply(held, key, USER, "maybe")).toEqual([held[1], held[2], { event_id: "e", user_id: USER, status: "maybe", occurrence_date: "2026-11-07", waiting_order: null, from_series: false }]);
    expect(withReply(held, key, USER, null)).toEqual([held[1], held[2]]);
  });
});

describe("celebrations", () => {
  it("writes two names, then a count of the rest", () => {
    expect(namesLine(["A"])).toBe("A");
    expect(namesLine(["A", "B"])).toBe("A and B");
    expect(namesLine(["A", "B", "C"])).toBe("A, B and 1 more");
    expect(namesLine(["A", "B", "C", "D", "E"])).toBe("A, B and 3 more");
  });

  const birthdayOn = (id: string, month: number, day: number) => person({ id, birth_month: month, birth_day: day });
  const directory = { app: `/g/${GROUP}/directory` };

  it("lists this group's members in the Directory's week, nearest first", () => {
    const home = buildGroupHome(
      reads({
        people: [birthdayOn("later", 11, 9), birthdayOn("sooner", 11, 4), birthdayOn("outsider", 11, 5), birthdayOn("past-the-week", 11, 10)],
        roster: ["later", "sooner", "past-the-week"].map((profile_id) => ({ profile_id, joined_at: "2020-01-01T00:00:00Z" })),
      }),
      ctx(),
    );
    expect(home.celebrations).toEqual([
      { kind: "birthday", title: "Birthdays this week", names: "sooner Alvarez and later Alvarez", open: directory },
    ]);
  });

  it("is singular for one birthday", () => {
    const home = buildGroupHome(
      reads({ people: [birthdayOn("only", 11, 4)], roster: [{ profile_id: "only", joined_at: "2020-01-01T00:00:00Z" }] }),
      ctx(),
    );
    expect(home.celebrations?.[0].title).toBe("Birthday this week");
  });

  it("leaves out someone whose date the view hides", () => {
    const home = buildGroupHome(
      reads({ people: [person({ id: "hidden" })], roster: [{ profile_id: "hidden", joined_at: "2020-01-01T00:00:00Z" }] }),
      ctx(),
    );
    expect(home.celebrations).toEqual([]);
  });

  it("is singular for one anniversary", () => {
    const household = {
      id: "f1",
      family_name: "Bell",
      anniversary_month: 11,
      anniversary_day: 5,
      anniversary_year: 2010,
      photo_url: null,
      members: [
        { id: "m", relationship: "primary", first_name: "Marcus", preferred_name: null },
        { id: "d", relationship: "spouse", first_name: "Dana", preferred_name: null },
      ],
      family_members_list: [],
      people: [],
    } as unknown as DirectoryHouseholdFull;
    const home = buildGroupHome(
      reads({ households: [household], roster: [{ profile_id: "m", joined_at: "2020-01-01T00:00:00Z" }] }),
      ctx(),
    );
    expect(home.celebrations).toEqual([
      { kind: "anniversary", title: "Anniversary this week", names: "Marcus & Dana Bell", open: directory },
    ]);
  });

  it("fails when the directory or the roster does, with the reference to show", () => {
    const home = buildGroupHome(reads({ people: null, households: null, failed: { directory: "ref-2" } }), ctx());
    expect(home.celebrations).toBeNull();
    expect(home.references.celebrations).toBe("ref-2");
    expect(buildGroupHome(reads({ roster: null }), ctx()).celebrations).toBeNull();
  });
});

describe("New in the group", () => {
  const lesson = (over: Partial<LessonRow> & { id: string }): LessonRow => ({
    title: over.id,
    video_url: "https://example.test/v",
    lecture_date: "2026-11-01",
    scripture_reference: "James 2:14–26",
    created_at: "2026-11-01T12:00:00Z",
    ...over,
  });
  const announcement = (id: string, at: string): Announcement => ({
    id,
    group_id: GROUP,
    title: id,
    content: "Text",
    published_at: at,
    created_at: at,
  });
  const answered = (over: Partial<AnsweredPrayerRow>): AnsweredPrayerRow =>
    ({
      id: "p",
      body: "Eli arrived safely.",
      is_anonymous: false,
      first_name: "David",
      last_name: "Reyes",
      preferred_name: null,
      answered_at: "2026-11-02T12:00:00Z",
      ...over,
    }) as AnsweredPrayerRow;
  const tiles = (over: {
    lessons?: LessonRow[];
    announcements?: Announcement[];
    prayers?: AnsweredPrayerRow[];
    roster?: { profile_id: string; joined_at: string }[];
    people?: DirectoryPerson[];
  }) => newTiles(over.lessons ?? [], over.announcements ?? [], over.prayers ?? [], over.roster ?? [], over.people ?? [], ctx());

  it("takes the newest 3 across kinds", () => {
    const result = tiles({
      lessons: [lesson({ id: "l", lecture_date: "2026-10-30" })],
      announcements: [announcement("new", "2026-11-03T10:00:00Z"), announcement("older", "2026-10-31T10:00:00Z")],
      prayers: [answered({})],
    });
    expect(result.map((t) => t.key)).toEqual(["announcement-new", "prayer-p", "announcement-older"]);
  });

  it("opens an announcement, a lesson and Prayer in the app", () => {
    const result = tiles({
      lessons: [lesson({ id: "l" })],
      announcements: [announcement("a", "2026-11-03T10:00:00Z")],
      prayers: [answered({})],
    });
    expect(Object.fromEntries(result.map((t) => [t.kind, t.open]))).toEqual({
      announcement: { app: "/g/g1/announcements/a" },
      prayer: { app: "/g/g1/group/prayer", anchored: true },
      lesson: { app: "/g/g1/lessons/l" },
    });
  });

  it("drops anything older than 14 days or dated ahead", () => {
    const result = tiles({
      lessons: [lesson({ id: "old", lecture_date: "2026-10-19" }), lesson({ id: "ahead", lecture_date: "2026-11-08" })],
      announcements: [announcement("old", "2026-10-20T13:59:00Z")],
      prayers: [answered({ answered_at: "2026-10-01T00:00:00Z" })],
      roster: [{ profile_id: "sam", joined_at: "2026-10-01T00:00:00Z" }],
      people: [person({ id: "sam" })],
    });
    expect(result).toEqual([]);
  });

  it("dates an undated lesson by when it was added, and writes its detail", () => {
    const [undated] = tiles({ lessons: [lesson({ id: "u", lecture_date: null, created_at: "2026-11-02T12:00:00Z" })] });
    expect(undated).toMatchObject({ kind: "lesson", detail: "James 2:14–26" });
    const [dated] = tiles({ lessons: [lesson({ id: "d" })] });
    expect(dated).toMatchObject({ detail: "James 2:14–26 · Sun, Nov 1" });
  });

  it("shows an answered prayer's name, but none when anonymous", () => {
    expect(tiles({ prayers: [answered({})] })[0]).toMatchObject({ name: "David Reyes" });
    expect(tiles({ prayers: [answered({ is_anonymous: true })] })[0]).toMatchObject({ name: null });
  });

  it("puts one household's people on one tile, and leaves others apart", () => {
    const at = "2026-10-28T15:00:00Z";
    const result = tiles({
      roster: [
        { profile_id: "sam", joined_at: at },
        { profile_id: "priya", joined_at: "2026-10-28T15:05:00Z" },
        { profile_id: "solo", joined_at: at },
      ],
      people: [
        person({ id: "sam", first_name: "Sam", family_id: "f" }),
        person({ id: "priya", first_name: "Priya", family_id: "f" }),
        person({ id: "solo", first_name: "Solo", last_name: "Chen" }),
      ],
    });
    expect(result.map((t) => t.kind === "joined" && t.names)).toEqual(["Sam & Priya Alvarez", "Solo Chen"]);
    expect(result[0].open).toEqual({ app: "/g/g1/directory" });
  });

  it("says a hidden person joined on a tile of their own", () => {
    const at = "2026-10-28T15:00:00Z";
    const result = tiles({
      people: [
        person({ id: "sam", first_name: "Sam", last_name: "Alvarez", family_id: "h1" }),
        hiddenDirectoryRow(hiddenPerson("ruth", "Ruth", "Alvarez")),
      ],
      roster: [
        { profile_id: "sam", joined_at: at },
        { profile_id: "ruth", joined_at: at },
      ],
    });
    expect(result.map((t) => t.kind === "joined" && t.names).sort()).toEqual(["Ruth Alvarez", "Sam Alvarez"]);
  });

  it("keeps household members who joined on different days apart", () => {
    const result = tiles({
      roster: [
        { profile_id: "sam", joined_at: "2026-10-28T15:00:00Z" },
        { profile_id: "priya", joined_at: "2026-10-30T15:00:00Z" },
      ],
      people: [person({ id: "sam", family_id: "f" }), person({ id: "priya", family_id: "f" })],
    });
    expect(result).toHaveLength(2);
  });

  it("leaves out the viewer and anyone the directory doesn't list", () => {
    const result = tiles({
      roster: [
        { profile_id: USER, joined_at: "2026-11-01T15:00:00Z" },
        { profile_id: "unlisted", joined_at: "2026-11-01T15:00:00Z" },
      ],
      people: [person({ id: USER })],
    });
    expect(result).toEqual([]);
  });

  it("writes full names when a household's last names differ", () => {
    expect(
      joinedNames([person({ id: "a", first_name: "Sam", last_name: "Alvarez" }), person({ id: "b", first_name: "Priya", last_name: "Chen" })]),
    ).toBe("Sam Alvarez & Priya Chen");
  });

  it("ages a tile by calendar day in the church's time zone", () => {
    // 9:00 AM Tuesday in New York; 11:30 PM Monday there is yesterday.
    expect(tileAge("2026-11-03T04:30:00Z", ZONE, NOW)).toBe("Yesterday");
    expect(tileAge("2026-11-03T13:00:00Z", ZONE, NOW)).toBe("Today");
    expect(tileAge("2026-10-31T15:00:00Z", ZONE, NOW)).toBe("3 days ago");
    expect(tileAge("2026-10-27T15:00:00Z", ZONE, NOW)).toBe("Last week");
  });

  it("reads plain text out of announcement JSON and HTML", () => {
    expect(announcementText('[{"content":[{"text":"Bring "},{"text":"a dish"}]},{"content":"Doors at six"}]')).toBe(
      "Bring a dish Doors at six",
    );
    expect(announcementText("<p>Bring <b>a dish</b></p>")).toBe("Bring a dish");
    expect(
      announcementText(
        '[{"type":"heading","props":{"level":2},"content":[{"text":"Food","styles":{"bold":true}}]},{"type":"numberedListItem","props":{"start":3},"content":[{"type":"link","href":"https://x.test","content":[{"text":"Sign up"}]}]}]',
      ),
    ).not.toMatch(/[*_#•\[\]<>]|https|3/);
    expect(announcementText("<p>Tea &amp; coffee</p>")).toBe("Tea & coffee");
    expect(announcementText(`<p>${"a".repeat(200)}</p>`)).toHaveLength(140);
  });
});

describe("a quiet or failed page", () => {
  it("calls an all-empty group nothing at all", () => {
    expect(buildGroupHome(reads(), ctx()).nothingAtAll).toBe(true);
  });

  it("doesn't call a group nothing at all when what it has falls outside the page's windows", () => {
    const quiet: Partial<GroupHomeReads>[] = [
      { events: [event({ id: "later", start_time: "2026-11-13T14:00:00Z" })] },
      {
        announcements: [
          { id: "old", group_id: GROUP, title: "Old news", content: "", published_at: "2026-10-01T14:00:00Z", created_at: "2026-10-01T14:00:00Z" },
        ],
      },
      { hasOpenPrayer: true },
    ];
    for (const over of quiet) {
      const home = buildGroupHome(reads(over), ctx());
      expect(home.nothingAtAll).toBe(false);
      expect(home.weekRows).toEqual([]);
      expect(home.newTiles).toEqual([]);
      expect(home.prayer).toBeNull();
    }
  });

  it("calls a group whose only event has passed nothing at all", () => {
    const past = event({ id: "past", start_time: "2026-11-03T12:00:00Z", end_time: "2026-11-03T13:00:00Z" });
    expect(buildGroupHome(reads({ events: [past] }), ctx()).nothingAtAll).toBe(true);
  });

  it("never calls a failed read nothing at all", () => {
    const failures: Partial<GroupHomeReads>[] = [
      { events: null },
      { rsvps: null },
      { people: null },
      { households: null },
      { roster: null },
      { signups: null },
      { lessons: null },
      { announcements: null },
      { answeredPrayers: null },
      { openPrayers: null },
      { hasOpenPrayer: null },
    ];
    for (const failed of failures) {
      expect(buildGroupHome(reads(failed), ctx()).nothingAtAll).toBe(false);
    }
  });

  it("picks the prayer read's one request and flags its failure", () => {
    const open = { id: "p" } as PrayerWallRow;
    expect(buildGroupHome(reads({ openPrayers: [open] }), ctx()).prayer).toBe(open);
    const failed = buildGroupHome(reads({ openPrayers: null, failed: { prayer: "ref-3" } }), ctx());
    expect(failed.prayerFailed).toBe(true);
    expect(failed.references.prayer).toBe("ref-3");
  });

  it("keeps the rest of the new feed, and flags prayer as failed, when answered requests fail", () => {
    const home = buildGroupHome(
      reads({
        answeredPrayers: null,
        lessons: [
          { id: "l", title: "l", video_url: "https://example.test/v", lecture_date: "2026-10-30", scripture_reference: null, created_at: "2026-10-30T12:00:00Z" },
        ],
      }),
      ctx(),
    );
    expect(home.newTiles?.map((t) => t.key)).toEqual(["lesson-l"]);
    expect(home.prayerFailed).toBe(true);
    expect(home.nothingAtAll).toBe(false);
  });

  it("flags a failed check for any request only when there is no request to show", () => {
    const open = { id: "p" } as PrayerWallRow;
    expect(buildGroupHome(reads({ hasOpenPrayer: null }), ctx()).prayerFailed).toBe(true);
    const home = buildGroupHome(reads({ hasOpenPrayer: null, openPrayers: [open] }), ctx());
    expect(home.prayerFailed).toBe(false);
    expect(home.prayer).toBe(open);
  });
});

describe("a This week row's cover photo", () => {
  const photo = { cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An invitation" };

  it("is the event's own, and none on an event without one", () => {
    const events = [event({ id: "a", start_time: "2026-11-05T14:00:00Z", ...photo }), event({ id: "b", start_time: "2026-11-05T15:00:00Z" })];
    const rows = buildGroupHome(reads({ events }), ctx()).weekRows ?? [];
    expect(rows.map((row) => row.cover)).toEqual([{ url: "u", shape: "card", description: "An invitation" }, null]);
  });
});

describe("a This week row's spots", () => {
  const start = "2026-11-07T22:30:00Z";
  const key = { event_id: "potluck", occurrence_date: "2026-11-07" };
  const row = (over: Partial<Event>, more: Partial<GroupHomeReads> = {}) =>
    buildGroupHome(reads({ events: [event({ id: "potluck", start_time: start, ...over })], ...more }), ctx()).weekRows?.[0].reply;

  it("show a member's place on the waiting list, not a spot", () => {
    const reply = row(
      { spot_limit: 3 },
      {
        rsvps: [{ ...key, user_id: USER, status: "yes", waiting_order: 4, from_series: false }],
        spots: {
          spots: [{ ...key, taken: 3, waiting: 1 }],
          positions: [{ ...key, profile_id: USER, first_name: "Henry", position: 1, from_series: false }],
          hostedIds: [],
        },
      },
    );
    expect(reply?.spots).toMatchObject({ limited: true, left: 0 });
    expect(reply?.place).toEqual({ help: null, own: "You're number 1 on the waiting list.", household: [] });
  });

  it("leave only Can't go once replies are closed", () => {
    expect(row({ reply_by: "2026-11-02T22:00:00Z" })?.off).toEqual(["yes", "maybe"]);
    expect(row({ reply_by: "2026-11-05T22:00:00Z" })?.off).toEqual([]);
  });

  it("say which events a saved reply must be read back for", () => {
    const events = [event({ id: "potluck", start_time: start, spot_limit: 3 }), event({ id: "open", start_time: start })];
    expect([isLimited(events, "potluck"), isLimited(events, "open"), isLimited(null, "potluck")]).toEqual([true, false, false]);
  });
});

describe("cancelled dates on Home", () => {
  const AT = "2026-11-02T00:00:00Z";
  const marked = { is_cancelled: true, date_cancelled_at: AT };
  const placeholder = cancelled(NOV_8, { ...marked, cancel_placeholder: true });
  const wholly = { event_cancelled_at: AT, event_cancel_shown_until: "2026-11-30T00:00:00Z" };
  const titles = (events: Event[], removals: Parameters<typeof dateNotices>[2] = []) =>
    dateNotices(events, ctx(), removals).map((n) => [n.kind, n.title]);

  it("get one notice, which opens the date by its series", () => {
    const notices = dateNotices([SUNDAYS, placeholder], ctx());
    expect(notices).toEqual([
      {
        kind: "cancelled",
        key: "cancelled-sundays-2026-11-08",
        title: "Sunday morning on Nov 8 is cancelled",
        detail: "The next one is Sun, Nov 15 at 9:30 AM.",
        open: { app: `/g/${GROUP}/calendar/sundays?occurrence=${encodeURIComponent(NOV_8)}` },
      },
    ]);
  });

  it("are not also said to have moved", () => {
    const row = moved(NOV_8, { start_time: "2026-11-07T15:00:00Z", ...marked });
    expect(titles([SUNDAYS, row])).toEqual([["cancelled", "Sunday morning on Nov 7 is cancelled"]]);
  });

  it("get one notice for a whole event, with no word of its deleted dates", () => {
    expect(titles([{ ...SUNDAYS, ...wholly }, cancelled(NOV_8, wholly), cancelled(NOV_15, wholly)])).toEqual([]);
    expect(titles([{ ...SUNDAYS, ...wholly }])).toEqual([["cancelled", "Sunday morning is cancelled"]]);
  });

  it("say nothing to someone who removed them", () => {
    expect(titles([SUNDAYS, placeholder], [{ event_id: "sundays", occurrence_date: "2026-11-08" }])).toEqual([]);
  });

  it("leave the whole Home once removed", () => {
    const events = [SUNDAYS, placeholder];
    expect(buildGroupHome(reads({ events }), ctx()).notices).toHaveLength(1);
    const removals = [{ event_id: "sundays", occurrence_date: "2026-11-08" }];
    expect(buildGroupHome(reads({ events, removals }), ctx()).notices).toEqual([]);
  });

  it("are not in this week or the join panel", () => {
    const live = event({ id: "live", start_time: "2026-11-03T14:05:00Z", meeting_url: "https://example.zoom.us/j/1", event_cancelled_at: AT });
    const home = buildGroupHome(reads({ events: [SUNDAYS, placeholder, live] }), ctx());
    expect(home.startingNow).toBeNull();
    expect(home.weekRows).toEqual([]);
    expect(home.notices.map((n) => n.kind)).toEqual(["cancelled", "cancelled"]);
  });
});
