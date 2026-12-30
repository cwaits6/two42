import { socialProfileLinks } from "@/shared/socialProfiles";
import { DateTime } from "luxon";

import type { AuthEvent, AuthPort } from "@/auth/session";
import { ENTRY_REMOVED, NOT_A_MEMBER, type AboutPerson } from "@/data/about";
import type { Backend, WriteResult } from "@/data/backend";
import { NOT_CANCELLED } from "@/data/cancelledEvents";
import { withCovers } from "@/data/coverPhoto";
import { eventDate, hasDateToCome, isFirstDateDeleted } from "@/data/eventDate";
import type { GroupPermission } from "@/data/groupPermissions";
import { currentAndUpcomingEvents } from "@/data/currentEvents";
import { hiddenDirectoryRow } from "@/data/hiddenPeople";
import { NEW_WINDOW_MS, type GroupHomeReads } from "@/data/homeReads";
import { occurrencesBetween } from "@/data/eventRange";
import type { HouseholdMatch } from "@/data/setupWrites";
import type { PeopleBackend } from "@/data/peopleBackend";
import type { HouseholdPersonRow } from "@/data/householdMembers";
import type { SuggestedChild } from "@/data/profileRecords";
import { phoneOwner } from "@/data/supabaseBackend";
import type {
  Announcement,
  DirectoryHouseholdFull,
  DirectoryPerson,
  Event,
  FamilyMemberRelationship,
  HouseholdPerson,
  NewHouseholdPerson,
  OwnHousehold,
  OwnProfile,
  PrayerComment,
  PrayerTeam,
  PrayerWallRow,
  ReplySummary,
  RsvpStatus,
  ManagedAnnouncement,
  Viewer,
} from "@/data/types";
import type { LeaderEntry } from "@/shared/aboutChanges";
import { CANCELLED_ANSWER, dateState, isCancelledDate, isRemoved } from "@/shared/cancelled";
import { cancelledNotices, withoutRemoved } from "@/shared/cancelledNotices";
import { byLastName, eventRootId } from "@/shared/coHosts";
import { failureMessage } from "@/shared/errorCopy";
import { creationActionFor, groupCreationErrorMessage } from "@/shared/groupCreation";
import { joinErrorMessage, type DiscoverableGroup } from "@/shared/joining";
import { displayName, initials } from "@/shared/names";
import type { HideableField, LiveDirectory } from "@/shared/livePlan";
import { buildExceptionMap, expandOccurrences, shownException } from "@/shared/recurrence";
import { attendeeLists } from "@/shared/attendees";
import {
  askedCounts,
  countErrors,
  NO_COUNTS,
  NO_HEAD_COUNT_SETTINGS,
  settledCounts,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/shared/headCounts";
import type { EventQuestion } from "@/shared/questions";
import { meetingEndMs } from "@/shared/meetings";
import { replyKey, replyOpen } from "@/shared/replies";
import { repliesClosed, waitingList, type SpotsRead } from "@/shared/spots";
import { dayKey } from "@/shared/zone";

import {
  DEMO_GRADUATION_YEARS,
  DEMO_HIDDEN_PERSON,
  DEMO_RECORDS_HOUSEHOLD,
  DEMO_RECORDS_MEMBER,
  DEMO_SUGGESTED_CHILD,
  DEMO_TEAMS,
  DEMO_UNAVAILABLE_GRADE,
  demoGender,
} from "./directoryExtras";
import { DEMO_ADMIN_ID, DEMO_ORG, demoMessagePhoto, demoPhotoLinks, demoStoredHouseholdPhoto, demoStoredPhoto } from "./photos";
import { DEMO_ANNIVERSARIES } from "./seedAnniversaries";
import { createDemoGiving } from "./seedGiving";
import { createDemoLessons } from "./seedLessons";
import { DEMO_GROUPS, DEMO_HOUSEHOLDS, DEMO_PEOPLE, SEED_PASSWORD } from "./seedPeople";
import { churchDay } from "@/shared/contactDetails";
import { buildContactList, printedDate } from "@/shared/contactList";
import { buildNameCards } from "@/shared/nameCards";
import { createDemoAccount, demoDeletionSummary, type DemoWorld } from "./account";
import { createDemoDeletions } from "./deletion";
import { createDemoMemberAccounts } from "./memberAccounts";
import { createDemoPeople, demoGroupLabels } from "./people";
import { createDemoChurchAdmin, DEMO_NO_ACCOUNT_PERSON } from "./churchAdmin";
import { createDemoChurchHouseholds } from "./churchAdminHouseholds";
import { createDemoChurchGroups } from "./churchAdminGroups";
import { createDemoChurchSettings } from "./churchSettings";
import { createDemoGroupSettingsStore } from "./groupSettings";
import { createDemoServingStore, DEMO_WELCOME_TEAM, demoTeamGroup } from "./serving";
import { createDemoTeamPages } from "./teamPage";
import { createDemoCancelledEvents } from "./cancelledEvents";
import { createDemoEventAnswers } from "./eventAnswers";
import { createDemoAnswerNotices } from "./answerNotices";
import { createDemoAttendeeList } from "./attendeeList";
import { createDemoHostMessages } from "./hostMessages";
import { createDemoEventItems, type SeededItem } from "./eventItems";
import { createDemoEventHosts } from "./eventHosts";
import { createDemoSpots } from "./eventSpots";
import { createDemoEveryDate } from "./everyDate";
import { createDemoEventLocations } from "./eventLocations";
import { createDemoFamily, type DemoFamilySeed } from "./family";
import { createDemoCoverPhoto, demoCover } from "./coverPhoto";
import { createDemoEventTell } from "./eventTell";
import { createDemoEventWrites } from "./eventWrites";
import { createDemoGettingThere } from "./gettingThere";
import { createDemoSupper, seedDemoSupper } from "./supperClub";
import { createDemoSupperLeader } from "./supperLeader";
import { createDemoAnnouncementResponses } from "./announcementResponses";
import { createDemoLinks } from "./links";
import { createDemoMessages } from "./messages";
import { createDemoSafety } from "./messagesSafety";
import { createDemoPasskeys } from "./passkeys";
import { createDemoContentReports } from "./contentReports";
import { createDemoWebSignIn } from "@/auth/webSignIn";
import { DEMO_SETUP_MEMBER } from "./setupMember";
import type { DemoGroup, DemoPerson } from "./types";

// Content from supabase/seed.sql, with its times worked out the way the seed
// does: relative to this week in the seed church's zone.
const ZONE = "America/New_York";
const ORG = DEMO_ORG;
const [GROUP_A, GROUP_B, GROUP_C] = DEMO_GROUPS.map((group) => group.id);

/** Group C has the prayer team switched off, so posting there offers only the whole group. */
const DEMO_PRAYER_TEAMS: Record<string, PrayerTeam> = {
  [GROUP_A]: { id: "b0000000-0000-0000-0000-000000000003", name: "Prayer Team" },
  [GROUP_B]: { id: "b0000000-0000-0000-0000-000000000004", name: "Prayer Team" },
};

function weekday(offset: number, time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return DateTime.now().setZone(ZONE).startOf("week").plus({ days: offset }).set({ hour, minute }).toUTC().toISO()!;
}

function daysFromToday(days: number, time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return DateTime.now().setZone(ZONE).startOf("day").plus({ days }).set({ hour, minute }).toUTC().toISO()!;
}

function event(fields: Partial<Event> & Pick<Event, "id" | "group_id" | "title" | "start_time">): Event {
  return {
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
    ...NOT_CANCELLED,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: false,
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
    ...fields,
  };
}

function seedEvents(): Event[] {
  return [
    event({
      id: WEEKLY,
      group_id: GROUP_A,
      title: "Weekly Group Meeting",
      description: "Study and prayer. Bring your questions from this week's reading.",
      location: "The Sampleton home",
      start_time: weekday(3, "19:00"),
      end_time: weekday(3, "20:30"),
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
      meeting_url: "https://example.zoom.us/j/00000000000",
      meeting_id: "000 0000 0000",
      meeting_passcode: "000000",
    }),
    event({
      id: "e0000000-0000-0000-0000-000000000002",
      group_id: GROUP_B,
      title: "Sunday Class",
      description: "Teaching hour before the service.",
      ...demoCover("e0000000-0000-0000-0000-000000000002", "card", null),
      location: "Room 242",
      start_time: weekday(6, "09:30"),
      end_time: weekday(6, "10:30"),
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
    }),
    event({
      id: POTLUCK,
      group_id: GROUP_A,
      title: "Potluck Dinner",
      description: "Bring a dish to share. Drinks and plates provided.",
      location: "Fellowship Hall",
      start_time: daysFromToday(16, "18:00"),
      end_time: daysFromToday(16, "20:00"),
      chat_enabled: true,
    }),
    event({
      id: "e0000000-0000-0000-0000-000000000004",
      group_id: GROUP_C,
      title: "Sunday Afternoon Meeting",
      description: "Discussion and prayer over coffee.",
      location: "The Demoski home",
      start_time: weekday(6, "15:00"),
      end_time: weekday(6, "16:30"),
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
    }),
    // The seed has no event that asks for others coming and childcare; the simulator flow answers this one.
    event({
      id: PICNIC,
      group_id: GROUP_B,
      title: "Harvest Picnic",
      description: "Lunch and games in the park.",
      location: "Sample Park",
      start_time: daysFromToday(10, "12:00"),
      end_time: daysFromToday(10, "15:00"),
      ask_head_counts: true,
      allow_others: true,
      others_limit: 3,
      ask_childcare: true,
      chat_enabled: true,
    }),
    // Ended more than a week ago, so its chat can only be read.
    event({
      id: CLEANUP,
      group_id: GROUP_B,
      title: "Park Cleanup",
      description: "Gloves and bags provided.",
      location: "Sample Park",
      start_time: daysFromToday(-12, "09:00"),
      end_time: daysFromToday(-12, "11:00"),
      chat_enabled: true,
    }),
    // Asks a required question and about food needs, which the seed has no event for either.
    event({
      id: DINNER,
      group_id: GROUP_B,
      title: "Harvest Dinner",
      description: "Dinner together after the service.",
      location: "Fellowship Hall",
      start_time: daysFromToday(12, "18:00"),
      end_time: daysFromToday(12, "20:00"),
      ask_head_counts: true,
      allow_others: true,
      others_limit: 3,
      ask_food_needs: true,
    }),
    // Repeats and asks for something, which the seed's repeating events don't, so an answer for every date opens its fields.
    event({
      id: LUNCH,
      group_id: GROUP_B,
      title: "Monthly Lunch",
      description: "Lunch together after class.",
      location: "Fellowship Hall",
      start_time: daysFromToday(20, "12:30"),
      end_time: daysFromToday(20, "14:00"),
      recurrence_frequency: "monthly",
      recurrence_end_mode: "never",
      ask_head_counts: true,
      allow_others: true,
      others_limit: 3,
      ask_food_needs: true,
    }),
    // Full, with two answers waiting: the seed has no event with a spot limit or a reply-by date either.
    event({
      id: CANOE,
      group_id: GROUP_B,
      title: "Canoe Trip",
      description: "A morning on the water. Life jackets provided.",
      location: "Sample Lake",
      start_time: daysFromToday(5, "09:00"),
      end_time: daysFromToday(5, "12:00"),
      spot_limit: 3,
      reply_by: daysFromToday(4, "17:00"),
      ...demoCover(CANOE, "wide", "A red canoe on a lake with hills behind it"),
    }),
    event({
      id: CRAFTS,
      group_id: GROUP_A,
      title: "Craft Morning",
      description: "Supplies are ordered by head count.",
      location: "Room 242",
      start_time: daysFromToday(6, "10:00"),
      end_time: daysFromToday(6, "12:00"),
      reply_by: daysFromToday(-1, "17:00"),
    }),
    // Runs over three days around today, so Month and Week show one event on each day it covers.
    event({
      id: "e0000000-0000-0000-0000-000000000005",
      group_id: GROUP_A,
      title: "Weekend Retreat",
      description: "Two nights away together. Bring a sleeping bag.",
      location: "Camp Sample",
      start_time: daysFromToday(-1, "18:00"),
      end_time: daysFromToday(1, "12:00"),
    }),
    ...homeEvents(),
    ...cancelledEvents(),
  ];
}

/**
 * What's needed at the two dinners, the same three items on each: one with a household on it, one that is full,
 * and a job a host gave someone.
 */
function seedItems(): SeededItem[] {
  const list = (
    n: number,
    eventId: string,
    days: number,
    host: string,
    on: { household: string; signer: string; dessert: string; setup: string },
  ): SeededItem[] => {
    const date = dayKey(daysFromToday(days, "18:00"), ZONE);
    const id = (kind: "item" | "signUp", item: number) => `${kind === "item" ? "71" : "75"}000000-0000-0000-0000-0000000000${n}${item}`;
    return [
      {
        id: id("item", 1),
        eventId,
        date,
        name: "Main dish",
        needed: 2,
        signUps: [{ id: id("signUp", 1), date, familyId: on.household, note: "Chili", signedUpBy: on.signer }],
      },
      {
        id: id("item", 2),
        eventId,
        date,
        name: "Dessert",
        needed: 1,
        signUps: [{ id: id("signUp", 2), date, profileId: on.dessert, note: "Apple pie", signedUpBy: on.dessert }],
      },
      {
        id: id("item", 3),
        eventId,
        date,
        name: "Setup crew",
        needed: 3,
        signUps: [{ id: id("signUp", 3), date, profileId: on.setup, signedUpBy: host, assignedBy: host }],
      },
    ];
  };
  return [
    ...list(1, POTLUCK, 16, DEMO_ADMIN_ID, {
      household: "f0000000-0000-0000-0000-000000000001",
      signer: "a0000000-0000-0000-0000-000000000101",
      dessert: "a0000000-0000-0000-0000-000000000105",
      setup: "a0000000-0000-0000-0000-000000000108",
    }),
    ...list(2, DINNER, 12, DEMO_ADMIN_ID, {
      household: "f0000000-0000-0000-0000-000000000009",
      signer: "a0000000-0000-0000-0000-000000000122",
      dessert: "a0000000-0000-0000-0000-000000000120",
      setup: "a0000000-0000-0000-0000-000000000118",
    }),
  ];
}

const MEETING = "e0000000-0000-0000-0000-000000000001";
const GAME_NIGHT = "e0000000-0000-0000-0000-000000000010";
const WEEKLY = "e0000000-0000-0000-0000-000000000001";
const POTLUCK = "e0000000-0000-0000-0000-000000000003";
const PICNIC = "e0000000-0000-0000-0000-00000000000a";
const DINNER = "e0000000-0000-0000-0000-00000000000b";
const CANOE = "e0000000-0000-0000-0000-00000000000c";
const CRAFTS = "e0000000-0000-0000-0000-00000000000d";
const CLEANUP = "e0000000-0000-0000-0000-00000000000f";
/** The events above with a chat, which someone has written in. */
const CHATS = [POTLUCK, PICNIC, CLEANUP];
const LUNCH = "e0000000-0000-0000-0000-00000000000e";
const MEAL: EventQuestion = {
  id: "90000000-0000-0000-0000-000000000001",
  kind: "choice",
  prompt: "Meal",
  is_required: true,
  choices: [
    { id: "90000000-0000-0000-0000-000000000011", label: "Chicken" },
    { id: "90000000-0000-0000-0000-000000000012", label: "Vegetarian" },
  ],
};
const BREAKFAST = "e0000000-0000-0000-0000-000000000006";

/** The next date of a weekly event that starts on `first`, as the series itself would place it. */
function nextDate(first: string): string {
  let date = DateTime.fromISO(first, { zone: ZONE });
  while (date.toMillis() < Date.now()) date = date.plus({ weeks: 1 });
  return date.toUTC().toISO()!;
}

/**
 * What Home's notices and join panel need, which the seed has none of: a date of the weekly meeting
 * moved to another room, a deleted date of a second weekly event, and a meeting that ended a
 * half hour ago.
 */
function homeEvents(): Event[] {
  const movedDate = nextDate(weekday(3, "19:00"));
  const breakfast = weekday(1, "07:00");
  const deletedDate = nextDate(breakfast);
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();
  return [
    event({
      id: "e0000000-0000-0000-0000-000000000007",
      group_id: GROUP_A,
      title: "Weekly Group Meeting",
      description: "Study and prayer. Bring your questions from this week's reading.",
      location: "Fellowship Hall",
      start_time: movedDate,
      end_time: DateTime.fromISO(movedDate).plus({ minutes: 90 }).toUTC().toISO()!,
      series_id: MEETING,
      series_occurrence_date: movedDate,
    }),
    event({
      id: BREAKFAST,
      group_id: GROUP_A,
      title: "Prayer Breakfast",
      location: "Room 242",
      start_time: breakfast,
      end_time: weekday(1, "08:00"),
      is_rsvp_enabled: false,
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
    }),
    event({
      id: "e0000000-0000-0000-0000-000000000008",
      group_id: GROUP_A,
      title: "Prayer Breakfast",
      start_time: deletedDate,
      series_id: BREAKFAST,
      series_occurrence_date: deletedDate,
      is_cancelled: true,
    }),
    event({
      id: "e0000000-0000-0000-0000-000000000009",
      group_id: GROUP_A,
      title: "Midweek Check-in",
      start_time: minutesAgo(90),
      end_time: minutesAgo(30),
      is_rsvp_enabled: false,
      meeting_url: "https://example.zoom.us/j/00000000001",
      meeting_show_on_dashboard: true,
    }),
  ];
}

/** An event the seed's church admin cancelled, and one cancelled date of the weekly meeting three weeks on. */
function cancelledEvents(): Event[] {
  const cancelledAt = daysFromToday(-1, "09:00");
  const date = DateTime.fromISO(nextDate(weekday(3, "19:00")), { zone: ZONE }).plus({ weeks: 3 });
  return [
    event({
      id: GAME_NIGHT,
      group_id: GROUP_A,
      title: "Game Night",
      description: "Bring a favorite board game.",
      location: "Fellowship Hall",
      start_time: daysFromToday(4, "18:30"),
      end_time: daysFromToday(4, "20:30"),
      event_cancelled_at: cancelledAt,
    }),
    event({
      id: "e0000000-0000-0000-0000-000000000011",
      group_id: GROUP_A,
      title: "Weekly Group Meeting",
      location: "The Sampleton home",
      start_time: date.toUTC().toISO()!,
      end_time: date.plus({ minutes: 90 }).toUTC().toISO()!,
      series_id: MEETING,
      series_occurrence_date: date.toUTC().toISO()!,
      is_cancelled: true,
      date_cancelled_at: cancelledAt,
      cancel_placeholder: true,
    }),
  ];
}

/**
 * Home's fixtures that are not events, for the two groups the simulator flows open on: whose birthday and
 * anniversary fall this week, who is new, which weekly event's next date the viewer serves on, and which
 * seeded lesson shows as posted this week.
 */
const HOME_FIXTURES: Record<string, { birthday: string; anniversary: string; joined: string; servingOn: string; lesson: string }> = {
  [GROUP_A]: {
    birthday: "a0000000-0000-0000-0000-000000000101",
    anniversary: "f0000000-0000-0000-0000-000000000004",
    joined: "a0000000-0000-0000-0000-000000000108",
    servingOn: MEETING,
    lesson: "1e000000-0000-0000-0000-000000000003",
  },
  [GROUP_B]: {
    birthday: "a0000000-0000-0000-0000-000000000117",
    anniversary: "f0000000-0000-0000-0000-000000000009",
    joined: "a0000000-0000-0000-0000-000000000120",
    servingOn: "e0000000-0000-0000-0000-000000000002",
    lesson: "1e000000-0000-0000-0000-000000000008",
  },
};
const HOME_ANSWERED = "b1000000-0000-0000-0000-000000000004";

function daysAhead(days: number): { month: number; day: number; date: string } {
  const date = DateTime.now().setZone(ZONE).plus({ days });
  return { month: date.month, day: date.day, date: date.toISODate()! };
}

const published = (a: ManagedAnnouncement) =>
  a.is_published && !!a.published_at && new Date(a.published_at) <= new Date();

/** The columns a member's read returns, without the publication flag. */
const asAnnouncement = ({ is_published: _published, ...rest }: ManagedAnnouncement): Announcement => rest;

function seedAnnouncements(): ManagedAnnouncement[] {
  const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return [
    {
      id: "a1000000-0000-0000-0000-000000000001",
      group_id: GROUP_A,
      title: "Potluck sign-up is open",
      content: "RSVP on the calendar so we know how many tables to set. Main dishes are the biggest need this time.",
      is_published: true,
      published_at: ago(2),
      created_at: ago(2),
    },
    {
      id: "a1000000-0000-0000-0000-000000000002",
      group_id: GROUP_B,
      title: "Parking lot repaving next week",
      content:
        "The north lot is closed Monday through Wednesday. Use the street entrance and allow a few extra minutes.",
      is_published: true,
      published_at: ago(6),
      created_at: ago(6),
    },
    {
      id: "a1000000-0000-0000-0000-000000000003",
      group_id: GROUP_A,
      title: "Christmas party plans",
      content: JSON.stringify([
        { type: "paragraph", content: [{ type: "text", text: "Bring a dessert to share.", styles: {} }] },
      ]),
      is_published: false,
      published_at: null,
      created_at: ago(1),
    },
    {
      id: "a1000000-0000-0000-0000-000000000004",
      group_id: GROUP_B,
      title: "New study starts in January",
      content: JSON.stringify([
        { type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Books", styles: {} }] },
        { type: "paragraph", content: [{ type: "text", text: "Pick up a copy at the welcome desk.", styles: { bold: true } }] },
      ]),
      is_published: true,
      published_at: ago(-10),
      created_at: ago(1),
    },
  ];
}

// Kept out of DEMO_PEOPLE, which is the seed's member list field for field: the
// seed makes this account on its own, with no household.
const ADMIN: DemoPerson = {
  id: DEMO_ADMIN_ID,
  first_name: "Local",
  last_name: "Admin",
  relationship: "primary",
  family_id: "",
  email: "admin@local.dev",
  birth_month: 1,
  birth_day: 1,
  groups: [
    { id: GROUP_A, leader: true },
    { id: GROUP_B, leader: false },
  ],
};

/** A seeded person, or the member still in setup, who has no household or birthday until setup stores them. */
type Person = Omit<DemoPerson, "family_id" | "birth_month" | "birth_day"> & {
  family_id: string | null;
  birth_month: number | null;
  birth_day: number | null;
};

const SETUP_PERSON: Person = {
  ...DEMO_SETUP_MEMBER,
  relationship: "primary",
  family_id: null,
  birth_month: null,
  birth_day: null,
};

const ACCOUNTS: Person[] = [...DEMO_PEOPLE, ADMIN, SETUP_PERSON];
/** Requests to join waiting on each group's leaders. */
const WAITING: Record<string, number> = { [GROUP_A]: 1, [GROUP_B]: 2 };

const person = (id: string): Person => ACCOUNTS.find((p) => p.id === id)!;

// The seed's groups all ask for approval. This one, which only the demo has, is open, so the
// simulator flow can join a group as well as ask to join one.
const OPEN_GROUP: DemoGroup = {
  id: "c0000000-0000-0000-0000-00000000000d",
  name: "Group D",
  description: "Meets Saturday mornings.",
};
const OPEN_GROUP_LEADER = "a0000000-0000-0000-0000-000000000124";

// The seed has no family links. Henry, whom the simulator flow signs in as, has a parent, a grown child
// and a request to answer; the last request waits for a church admin, since Rowan has no account.
const FAMILY_SEED: DemoFamilySeed = {
  links: [
    { id: "fb000000-0000-0000-0000-000000000001", parent: "a0000000-0000-0000-0000-000000000118", child: "a0000000-0000-0000-0000-000000000111" },
    { id: "fb000000-0000-0000-0000-000000000002", parent: "a0000000-0000-0000-0000-000000000111", child: "a0000000-0000-0000-0000-000000000116" },
  ],
  requests: [
    { id: "fc000000-0000-0000-0000-000000000001", asker: "a0000000-0000-0000-0000-000000000121", asked: "a0000000-0000-0000-0000-000000000111", is: "parent", reach: "shown", created_at: daysFromToday(-1, "10:00") },
    { id: "fc000000-0000-0000-0000-000000000002", asker: "a0000000-0000-0000-0000-000000000105", asked: DEMO_NO_ACCOUNT_PERSON, is: "parent", reach: "shown", created_at: daysFromToday(-1, "10:00") },
  ],
};

type DemoAbout = { summary: string | null; leaders: LeaderEntry[] };

const paragraphs = (...lines: string[]) =>
  JSON.stringify(lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] })));

// The seed has no About pages; these give the simulator flow a written page, and Group C the empty one.
function seedAbout(): Map<string, DemoAbout> {
  return new Map([
    [
      GROUP_A,
      {
        summary: paragraphs(
          "We read through a book of the Bible together and pray for one another.",
          "Everyone is welcome. Come as you are and bring a friend.",
        ),
        leaders: [
          { profile_id: DEMO_ADMIN_ID, title: "Leader", bio: "Has led Group A since it started." },
          { profile_id: "a0000000-0000-0000-0000-000000000101", title: "Host", bio: "" },
        ],
      },
    ],
    [
      GROUP_B,
      {
        summary: paragraphs("A teaching hour before the service, with time for questions."),
        leaders: [{ profile_id: "a0000000-0000-0000-0000-000000000116", title: "Leader", bio: "Teaches most weeks." }],
      },
    ],
  ]);
}

function seedPrayer(): (PrayerWallRow & { authorId: string })[] {
  const row = (
    id: string,
    groupId: string,
    authorId: string,
    body: string,
    anonymous: boolean,
    hoursAgo: number,
  ): PrayerWallRow & { authorId: string } => {
    const author = person(authorId);
    return {
      id,
      group_id: groupId,
      authorId,
      body,
      is_anonymous: anonymous,
      is_answered: false,
      created_at: new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString(),
      mine: false,
      first_name: anonymous ? null : author.first_name,
      last_name: anonymous ? null : author.last_name,
      preferred_name: null,
      suffix: null,
      avatar_url: anonymous ? null : demoStoredPhoto(authorId),
      praying_count: 0,
      i_am_praying: false,
      audience: "group",
      can_moderate: false,
    };
  };
  return [
    row(
      "b1000000-0000-0000-0000-000000000001",
      GROUP_B,
      "a0000000-0000-0000-0000-000000000116",
      "Ruth has a follow-up appointment Thursday after last month's fall. Pray for a clear scan and steady steps.",
      false,
      5,
    ),
    row(
      "b1000000-0000-0000-0000-000000000002",
      GROUP_A,
      "a0000000-0000-0000-0000-000000000105",
      "Grateful that the new job came through after a long search.",
      false,
      26,
    ),
    row(
      "b1000000-0000-0000-0000-000000000005",
      GROUP_B,
      "a0000000-0000-0000-0000-000000000117",
      "Starting a new shift pattern at work next month. Pray for rest and patience at home.",
      false,
      30,
    ),
    row(
      "b1000000-0000-0000-0000-000000000003",
      GROUP_C,
      "a0000000-0000-0000-0000-000000000124",
      "Deciding whether to take a transfer out of state. Wisdom for the family.",
      true,
      50,
    ),
    {
      ...row(
        HOME_ANSWERED,
        GROUP_A,
        "a0000000-0000-0000-0000-000000000109",
        "The surgery went well and recovery is ahead of schedule. Thank you for praying.",
        false,
        96,
      ),
      is_answered: true,
    },
  ];
}

type Session = { user: { id: string } };
type AuthState = { session: Session | null; deletedAccounts: Set<string> };

function demoAuth(state: AuthState): AuthPort & { signInAs(id: string): boolean } {
  const listeners = new Set<(event: AuthEvent, session: Session | null) => void>();
  const emit = (event: AuthEvent) => listeners.forEach((listener) => listener(event, state.session));
  const ok = { error: null };
  function signInAs(id: string): boolean {
    if (state.deletedAccounts.has(id)) return false;
    state.session = { user: { id } };
    emit("SIGNED_IN");
    return true;
  }
  return {
    getUser: async () => ({
      data: { user: state.session ? { id: state.session.user.id, email: person(state.session.user.id).email ?? undefined } : null },
      error: null,
    }),
    getSession: async () => ({ data: { session: state.session }, error: null }),
    onAuthStateChange(callback) {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    },
    async signInWithPassword({ email, password }) {
      const match = ACCOUNTS.find((p) => p.email === email.toLowerCase());
      if (!match || password !== SEED_PASSWORD || !signInAs(match.id)) return { error: { code: "invalid_credentials", status: 400 } };
      return ok;
    },
    signInAs,
    async signOut(options) {
      if (options?.scope === "others") return ok;
      state.session = null;
      emit("SIGNED_OUT");
      return ok;
    },
    resetPasswordForEmail: async () => ok,
    exchangeCodeForSession: async () => ({ error: { code: "otp_expired", status: 403 } }),
    setSession: async () => ({ error: { code: "otp_expired", status: 403 } }),
    updateUser: async () => ok,
  };
}

function directoryPerson(p: Person, photo: string | null): DirectoryPerson {
  // The church admin's account has no household.
  const household = DEMO_HOUSEHOLDS.find((h) => h.id === p.family_id);
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    preferred_name: null,
    suffix: null,
    relationship: p.relationship,
    family_id: p.family_id,
    email: p.email,
    phone_mobile: null,
    phone_home: household?.phone_home ?? null,
    phone_work: null,
    address_line1: household?.address_line1 ?? null,
    address_line2: null,
    city: household?.city ?? null,
    state: household?.state ?? null,
    postal_code: household?.postal_code ?? null,
    birth_month: p.birth_month,
    birth_day: p.birth_day,
    birth_year: null,
    occupation: null,
    employer: null,
    groups: DEMO_TEAMS.filter((team) => team.members.includes(p.id)).map(({ id, name, color, icon }) => ({ id, name, color, icon })),
    avatar_url: photo,
    bio: null,
    gender: demoGender(p.first_name),
  };
}

function householdPerson(p: DemoPerson, photo: string | null): HouseholdPerson {
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    preferred_name: null,
    relationship: p.relationship,
    birth_month: p.birth_month,
    birth_day: p.birth_day,
    birth_year: null,
    graduation_year: DEMO_GRADUATION_YEARS[p.id] ?? null,
    is_class_member: !!p.email || p.relationship !== "child",
    noAccount: !p.email,
    avatar_url: photo,
  };
}

/** Fixture data for the simulator checks in CI, which have no database to sign in to. */
/** One seeded member fills in every extra detail, so the simulator runs show each row. */
const HENRY_DETAILS: Partial<OwnProfile> = {
  phonetic_first_name: "HEN-ree",
  phonetic_last_name: "MOCK-ing-um",
  work_email: "henry@springfieldlibrary.example",
  website_url: "https://www.springfieldlibrary.example",
  website_kind: "business",
  social_profiles: { instagram: "henry.mockingham", linkedin: "henry-mockingham" },
};

export function createDemoBackend(): Backend {
  const state: AuthState = { session: null, deletedAccounts: new Set() };
  // The one way an account is deleted, by the church admin or by the person themself.
  const deletions = createDemoDeletions();
  const events = seedEvents();
  // The seed's church admin made every event of its own.
  const eventMakers = new Map(events.filter((e) => !e.series_id).map((e) => [e.id, DEMO_ADMIN_ID]));
  const announcements = seedAnnouncements();
  // Deleting must never hand a later add an id that is still in use.
  let announcementSerial = announcements.length;
  const prayer = seedPrayer();
  // Deleting must never hand a later add an id that is still in use.
  let prayerSerial = 100;
  /** Each person's saved replies by date; null is one that was cleared, which a seeded reply must not come back over. */
  const replies = new Map<string, Map<string, RsvpStatus | null>>();
  const saveReply = (userId: string, date: string, status: RsvpStatus | null) =>
    replies.set(userId, new Map(replies.get(userId)).set(date, status));
  const replyRows = (userId: string) =>
    [...(replies.get(userId) ?? [])].flatMap(([key, status]) => {
      const [event_id, occurrence_date] = key.split(":");
      return status ? [{ event_id, user_id: userId, status, occurrence_date, waiting_order: spots.waitingOn(key).get(userId) ?? null, from_series: everyDate.isFilled(userId, key) }] : [];
    });
  /** Each household's head counts by date, under the date's reply id; a person with no household has their own. */
  const headCounts = new Map<string, Map<string, AnswerCounts>>();
  const praying = new Map<string, Set<string>>();
  const profileEdits = new Map<string, Partial<OwnProfile>>();
  const householdEdits = new Map<string, Partial<OwnHousehold>>();
  const relationshipEdits = new Map<string, FamilyMemberRelationship>();
  const personEdits = new Map<string, NewHouseholdPerson>();
  const hiddenLive = new Set<HideableField>();
  let noticeSeen = false;
  let suggestionOpen = true;
  const prayerComments: (PrayerComment & { writerId: string })[] = [];
  const addedPeople: (HouseholdPerson & { householdId: string })[] = [];
  /** Household and key of each person setup added, so a repeated save adds no one twice. */
  const setupKeys = new Set<string>();
  const removedPeople = new Set<string>();
  /** The member each listing was tied to when a church admin said they are the same person. */
  const claims = new Map<string, string>();
  const setupFinished = new Set<string>();
  const addedHouseholds = new Map<string, string>();
  /** Households a church admin deleted. */
  const deletedHouseholds = new Set<string>();
  const anniversaries = new Map<string, { month: number | null; day: number | null; year: number | null }>();
  /** A seeded household, or one added in setup, which has a name and nothing else yet. */
  const household = (id: string | null) => {
    const seeded = DEMO_HOUSEHOLDS.find((h) => h.id === id);
    if (seeded) return seeded;
    const family_name = id ? addedHouseholds.get(id) : undefined;
    if (!id || family_name === undefined) return undefined;
    return { id, family_name, address_line1: null, city: null, state: null, postal_code: null, phone_home: null };
  };

  const addedGroups: DemoGroup[] = [OPEN_GROUP];
  const joins: { personId: string; groupId: string; leader: boolean }[] = [
    { personId: OPEN_GROUP_LEADER, groupId: OPEN_GROUP.id, leader: true },
  ];
  const joinRequests = new Set<string>();
  // What Group settings saved, for the other reads of a group and its grants.
  const savedGroups = new Map<string, { name?: string; description?: string | null; color?: string; isPrivate?: boolean; policy?: "open" | "approval" }>();
  const savedGrants = new Map<string, GroupPermission[]>();
  const policyOf = (groupId: string) => savedGroups.get(groupId)?.policy ?? (groupId === OPEN_GROUP.id ? "open" : "approval");
  const groupRequests: { id: string; name: string; by: string }[] = [];
  let groupRequestSerial = 0;
  const aboutPages = seedAbout();
  const allGroups = () => [...DEMO_GROUPS, ...addedGroups];
  // What a leader's people pages change: the people they add, and who is in and leads each group.
  const newMembers: Person[] = [];
  const newAccounts = new Set<string>();
  /** Addresses a church admin changed. */
  const emailEdits = new Map<string, string | null>();
  const emailOf = (p: Person) => (emailEdits.has(p.id) ? emailEdits.get(p.id)! : p.email);
  const left = new Set<string>();
  const leads = new Map<string, boolean>();
  const labels = demoGroupLabels();
  // A deleted account leaves every roster and household with it.
  const everyone = () => [...ACCOUNTS, ...newMembers].filter((p) => !state.deletedAccounts.has(p.id));
  const anyone = (id: string): Person => newMembers.find((p) => p.id === id) ?? person(id);
  /** A person's groups: the seeded ones, then those joined or added since, less those they were removed from. */
  const groupsOf = (p: Person) =>
    [...p.groups, ...joins.filter((j) => j.personId === p.id).map((j) => ({ id: j.groupId, leader: j.leader }))]
      .filter((g) => !left.has(`${p.id}:${g.id}`))
      .map((g) => ({ id: g.id, leader: leads.get(`${p.id}:${g.id}`) ?? g.leader }));
  // Demo memberships carry no permissions, so a leader is whoever manages announcements here.
  const managesIn = (groupId: string) => groupsOf(me()).some((g) => g.id === groupId && g.leader);
  // The demo prayer teams have no members, so a prayer team request reaches its author alone and no one moderates it.
  const prayerVisible = (row: { audience: string; authorId: string }, userId: string) =>
    row.audience === "group" || row.authorId === userId;
  const moderatesPrayer = (row: { audience: string; group_id: string }) => row.audience === "group" && managesIn(row.group_id);
  const aboutPerson = (id: string): AboutPerson => ({ id, ...named(id), title: null, avatar_url: photoOf(id) });

  const me = () => person(state.session!.user.id);
  /** A person's name as a profile read returns it: the seeded name with their profile edits over it. */
  const named = (id: string) => {
    if (churchAdmin.ownAccount(id)) {
      const { first_name, last_name, preferred_name, suffix } = profileOf(id);
      return { first_name, last_name, preferred_name, suffix };
    }
    const seeded = anyone(id);
    // Spread, as ownProfile does, so a name the person cleared stays cleared.
    const { first_name, last_name, preferred_name, suffix } = {
      first_name: seeded.first_name,
      last_name: seeded.last_name,
      preferred_name: null,
      suffix: null,
      ...profileEdits.get(id),
    };
    return { first_name, last_name, preferred_name, suffix };
  };
  const NAMELESS = { first_name: null, last_name: null, preferred_name: null, suffix: null };
  /** A person's stored photo as a read returns it: the seeded one unless they changed or removed it. */
  const photoOf = (id: string) => {
    const edited = profileEdits.get(id)?.avatar_url;
    return edited !== undefined ? edited : demoStoredPhoto(id);
  };
  const eventCoHosts = new Map<string, string[]>();
  const eventMakerHidden = new Set<string>();
  const eventHosts = createDemoEventHosts({
    events,
    makers: eventMakers,
    coHosts: eventCoHosts,
    makerHidden: eventMakerHidden,
    me: () => me().id,
    manages: (groupId) => managesWith(groupId, "calendar"),
    person: (id) => ({ id, ...named(id), avatar_url: photoOf(id) }),
    members: (groupId) =>
      inGroup(groupId)
        .filter(signsIn)
        .map((p) => ({ id: p.id, ...named(p.id), avatar_url: photoOf(p.id) }))
        .sort(byLastName),
  });
  const cancels = createDemoCancelledEvents({
    events,
    zone: ZONE,
    access: (viewer, groupId, eventId) => eventHosts.eventAccess(viewer, groupId, eventId),
    groupIds: () => groupsOf(me()).map((g) => g.id),
  });
  const inGroup = (groupId: string) => everyone().filter((p) => groupsOf(p).some((g) => g.id === groupId));
  /** What a member holds in a group: their own permissions and those of the teams they are on. */
  const permissionsIn = (groupId: string, profileId: string): GroupPermission[] => [
    ...new Set([
      ...(savedGrants.get(`${groupId}:${profileId}`) ?? []),
      ...serving.teamsIn(groupId).flatMap((t) => (t.memberIds.includes(profileId) ? serving.permissionsOf(t.id) : [])),
    ]),
  ];
  /** A leader holds every permission; anyone else only those Group settings gave them or their teams. */
  const managesWith = (groupId: string, permission: GroupPermission) =>
    managesIn(groupId) || permissionsIn(groupId, me().id).includes(permission);
  // A seeded person signs in when the seed gave them an address; anyone added since, when they were given a login, address or not.
  const signsIn = (p: Person) => newAccounts.has(p.id) || (ACCOUNTS.includes(p) && !!p.email);
  const memberSignsIn = (id: string) => churchAdmin.ownAccounts().includes(id) || everyone().some((p) => p.id === id && signsIn(p));
  /** The members in a household, with and without an account: those whose profile's family_id names it now, the one record of where a member belongs. */
  const membersIn = (householdId: string) =>
    [...new Set([...everyone().filter((p) => signsIn(p) || newMembers.includes(p)).map((p) => p.id), ...churchAdmin.ownMembers()])].filter(
      (id) => profileOf(id).family_id === householdId,
    );
  /** Its members and everyone it lists, those tied to a member included. */
  const recordsIn = (householdId: string) => {
    const members = membersIn(householdId);
    return [
      ...DEMO_PEOPLE.filter((p) => (p.email ? members.includes(p.id) : p.family_id === householdId)).map((p) => ({
        ...householdPerson(p, photoOf(p.id)),
        // The demo church could not give this child's grade, so the entry shows its notice until the household sets one.
        ...(p.id === DEMO_UNAVAILABLE_GRADE ? { graduation_year: null } : {}),
      })),
      ...members
        .filter((id) => !DEMO_PEOPLE.some((p) => p.id === id))
        .map((id): HouseholdPerson => ({ id, first_name: null, last_name: null, preferred_name: null, relationship: profileOf(id).relationship, noAccount: false, is_class_member: true, avatar_url: photoOf(id) })),
      ...addedPeople.filter((p) => p.householdId === householdId).map(({ householdId: _, ...p }) => p),
    ]
      .filter((p) => !removedPeople.has(p.id) && !state.deletedAccounts.has(p.id))
      // Shown as each read returns them: a member's own profile edits, and the household's edits of the others.
      .map((p) => ({
        ...p,
        ...(p.noAccount ? personEdits.get(p.id) : shownOf(p.id)),
        relationship: relationshipEdits.get(p.id) ?? personEdits.get(p.id)?.relationship ?? p.relationship,
      }));
  };
  /** As a household read lists them: someone tied to a member is that member. */
  const peopleIn = (householdId: string) => recordsIn(householdId).filter((p) => !claims.has(p.id));
  /** Deletes a household: its members are left without one and the people listed in it go. */
  const removeHousehold = (id: string) => {
    for (const member of membersIn(id)) profileEdits.set(member, { ...profileEdits.get(member), family_id: null });
    for (const p of recordsIn(id)) if (p.noAccount) removedPeople.add(p.id);
    deletedHouseholds.add(id);
  };
  /** A member's profile as a profile read returns it: the seeded values with their edits over them. */
  const profileOf = (id: string): OwnProfile => {
    const held = churchAdmin.ownAccount(id)?.profile;
    if (held) return { ...held, relationship: relationshipEdits.get(id) ?? held.relationship, ...profileEdits.get(id) };
    const seeded = anyone(id);
    const household = DEMO_HOUSEHOLDS.find((h) => h.id === seeded.family_id);
    return {
      id: seeded.id,
      first_name: seeded.first_name,
      last_name: seeded.last_name,
      preferred_name: null,
      phone_mobile: null,
      phone_home: null,
      phone_work: null,
      address_line1: household?.address_line1 ?? null,
      address_line2: null,
      city: household?.city ?? null,
      state: household?.state ?? null,
      postal_code: household?.postal_code ?? null,
      birth_month: seeded.birth_month,
      birth_day: seeded.birth_day,
      birth_year: null,
      occupation: null,
      employer: null,
      family_id: household ? seeded.family_id : null,
      relationship: relationshipEdits.get(id) ?? seeded.relationship,
      hide_email: false,
      is_unlisted: seeded.id === DEMO_HIDDEN_PERSON,
      title: null,
      suffix: null,
      gender: demoGender(seeded.first_name),
      avatar_url: demoStoredPhoto(seeded.id),
      phonetic_first_name: null,
      phonetic_last_name: null,
      work_email: null,
      website_url: null,
      website_kind: null,
      social_profiles: null,
      ...(seeded.first_name === "Henry" && seeded.last_name === "Mockingham" ? HENRY_DETAILS : {}),
      ...profileEdits.get(id),
    };
  };
  /** Who a member can answer an event of the group for: themselves and their household's people in it, accounts or not. */
  const householdIn = (groupId: string, userId: string) => {
    const members = inGroup(groupId);
    if (!members.some((p) => p.id === userId)) return [];
    const home = profileOf(userId).family_id;
    return members
      .filter((p) => churchAdmin.roleOf(p.id) !== "pending")
      .filter((p) => p.id === userId || (!!home && profileOf(p.id).family_id === home))
      .map((p) => p.id);
  };
  /** What a household read shows of a member with an account: their name and birthday as their profile has them. */
  const shownOf = (id: string) => {
    const { birth_month, birth_day, birth_year } = profileOf(id);
    return { ...named(id), birth_month, birth_day, birth_year };
  };
  /** A person as the directory lists them: their profile's shared details over the seeded entry. */
  const listed = (p: Person): DirectoryPerson => {
    const { hide_email, is_unlisted: _, title: __, social_profiles, ...shared } = profileOf(p.id);
    return {
      ...directoryPerson(p, photoOf(p.id)),
      ...shared,
      social_profiles: socialProfileLinks(social_profiles),
      email: hide_email ? null : emailOf(p)!,
    };
  };
  /** Whether the household saved an anniversary, a cleared one included, which replaces the one shown from the church's records. */
  const anniversaryEdited = (householdId: string) => "anniversary_month" in (householdEdits.get(householdId) ?? {});
  const managesRecordsHousehold = () => me().family_id === DEMO_RECORDS_HOUSEHOLD && profileOf(me().id).relationship !== "child";
  const replyId = (e: Event) => `${e.series_id ?? e.id}:${dayKey(e.series_occurrence_date ?? e.start_time, ZONE)}`;
  /** Who said Going or Maybe to a date: three and two at the potluck, as the seed's rsvps insert sets them, and at the other events listed here, then what this phone saved. */
  const saidTo = (e: Event, date = replyId(e)) => {
    const saved = new Map([...replies].flatMap(([id, held]) => (held.has(date) ? [[id, held.get(date) ?? null] as const] : [])));
    // Seeded names never repeat the member.
    const others = inGroup(e.group_id).filter((p) => p.relationship === "primary" && p.id !== state.session?.user.id);
    const seeded = (from: number, to: number) =>
      [POTLUCK, PICNIC, DINNER, CANOE, CLEANUP].includes(e.id) ? others.slice(from, to).map((p) => p.id).filter((id) => !saved.has(id)) : [];
    const savedBy = (status: RsvpStatus) => [...saved].filter(([, held]) => held === status).map(([id]) => id);
    // Five at the canoe trip, two of them past its three spots.
    const going = e.id === CANOE ? 5 : 3;
    return { yes: [...seeded(0, going), ...savedBy("yes")], maybe: [...seeded(going, 5), ...savedBy("maybe")] };
  };
  const eventOf = (date: string) => events.find((e) => e.id === date.split(":")[0]);
  const spots = createDemoSpots({
    settings: (date) => eventOf(date) ?? { spot_limit: null, reply_by: null },
    going: (date) => {
      const e = eventOf(date);
      return e ? saidTo(e, date).yes : [];
    },
    holderOf: (id) => setKey(id),
    othersOf: (date, holder) => {
      const e = eventOf(date);
      const counts = e?.ask_head_counts && e.allow_others ? headCounts.get(date)?.get(holder) : undefined;
      return counts ? counts.others_adults + counts.others_kids : 0;
    },
    seededWaiting: (date) => {
      const e = eventOf(date);
      return e?.id === CANOE ? saidTo(e, date).yes.slice(3, 5) : [];
    },
  });
  /** The same with the waiting list told apart: `yes` is everyone with a spot. */
  const repliesTo = (e: Event, date = replyId(e)) => {
    const { yes, maybe } = saidTo(e, date);
    const waiting = spots.waitingOn(date);
    return { yes: yes.filter((id) => !waiting.has(id)), maybe, waiting };
  };
  /** The spots of every date someone is Going to, for the events in `roots`. */
  const spotsFor = async (viewer: Viewer, roots: readonly Event[]): Promise<SpotsRead> => {
    const limited = roots.filter((e) => e.spot_limit !== null);
    const held = [...replies.values()].flatMap((dates) => [...dates.keys()]);
    const dates = [...new Set([...limited.filter((e) => !e.recurrence_frequency).map((e) => replyId(e)), ...held])].filter((date) =>
      limited.some((e) => date.startsWith(`${e.id}:`)),
    );
    const closing = roots.filter((e) => e.reply_by !== null);
    const access = await Promise.all(closing.map((e) => eventHosts.eventAccess(viewer, e.group_id, e.id)));
    return {
      spots: dates.map((date) => {
        const [event_id, occurrence_date] = date.split(":");
        return { event_id, occurrence_date, taken: spots.taken(date), waiting: new Set(spots.waitingOn(date).values()).size };
      }),
      positions: dates.flatMap((date) => {
        const [event_id, occurrence_date] = date.split(":");
        return [...spots.positions(date)]
          .filter(([id]) => setKey(id) === setKey(viewer.userId))
          .map(([id, position]) => ({ event_id, occurrence_date, profile_id: id, first_name: named(id).first_name, position, from_series: everyDate.isFilled(id, date) }));
      }),
      hostedIds: closing.filter((_, i) => access[i].canEdit).map((e) => e.id),
    };
  };
  /** Each event of the group with a chat: its hosts and everyone with an account who is Going, with a spot, or Maybe. */
  const eventChatsIn = (groupId: string, groupName: string) => {
    const members = inGroup(groupId).filter(
      (p) => signsIn(p) && !state.deletedAccounts.has(p.id) && churchAdmin.roleOf(p.id) !== "pending",
    );
    return events
      .filter((e) => e.group_id === groupId && e.chat_enabled && !e.recurrence_frequency && !e.series_id)
      .map((e) => {
        const hosts = members
          .filter(
            (p) =>
              groupsOf(p).some((own) => own.id === groupId && own.leader) ||
              permissionsIn(groupId, p.id).includes("calendar") ||
              eventMakers.get(e.id) === p.id ||
              (eventCoHosts.get(e.id) ?? []).includes(p.id),
          )
          .map((p) => p.id);
        const { yes, maybe } = repliesTo(e);
        const answered = new Set([...yes, ...maybe]);
        return {
          kind: "event" as const,
          id: e.id,
          title: `${e.title} · ${groupName}`,
          on: e.is_rsvp_enabled && e.show_attendee_list,
          members: members.map((p) => p.id).filter((id) => hosts.includes(id) || answered.has(id)),
          leads: hosts,
          closesAt: meetingEndMs(e.start_time, e.end_time) + 168 * 60 * 60 * 1000,
          empty: !CHATS.includes(e.id),
        };
      });
  };
  /**
   * What two of the people going to the dinner said, so a host sees it before anyone answers. Neither is
   * an account the app is shown with, whose own form would start filled in.
   */
  const eventAnswers = (() => {
    const dinner = events.find((e) => e.id === DINNER)!;
    const [isaac, ruth] = ["isaac.seedly@example.test", "ruth.fixtureton@example.test"].map((email) => DEMO_PEOPLE.find((p) => p.email === email)!.id);
    const [chicken, vegetarian] = MEAL.choices;
    return createDemoEventAnswers({
      questions: { [DINNER]: [MEAL] },
      dates: {
        [replyId(dinner)]: {
          notes: new Map([[isaac, "We may be a few minutes late."]]),
          foodNeeds: new Map([[ruth, "No nuts, please."]]),
          choices: new Map([[isaac, { [MEAL.id]: chicken.id }], [ruth, { [MEAL.id]: vegetarian.id }]]),
        },
      },
    });
  })();
  const isKid = (id: string) => profileOf(id).relationship === "child";
  const setKey = (id: string) => (anyone(id) ? profileOf(id).family_id : null) ?? id;
  /** One seeded household brings others, so a host sees an entry with counts before anyone answers. */
  const setsFor = (e: Event) => {
    const known = headCounts.get(replyId(e));
    if (known) return known;
    const [first] = e.id === PICNIC ? repliesTo(e).yes : [];
    const held = new Map<string, AnswerCounts>(first ? [[setKey(first), { others_adults: 1, others_kids: 2, childcare_kids: 1 }]] : []);
    headCounts.set(replyId(e), held);
    return held;
  };
  /** The person a host's list shows a set under, as event_attendee_counts() picks them: someone listed, else one hidden person. */
  const shownUnder = (groupId: string, ids: string[]) => {
    const rows = inGroup(groupId).filter((p) => ids.includes(p.id) && churchAdmin.roleOf(p.id) !== "pending");
    return rows.find((p) => !profileOf(p.id).is_unlisted) ?? rows[0];
  };
  /** Where a host's list shows a household's set, for those of it going: under the household, or a hidden person alone. */
  const placeOf = (groupId: string, key: string, going: string[]) => {
    const under = shownUnder(groupId, going);
    if (!under) return null;
    if (profileOf(under.id).is_unlisted) return { family_id: null, profile_id: under.id };
    return going.includes(key) ? { family_id: null, profile_id: key } : { family_id: key, profile_id: null };
  };
  /** The food note of the member's own Supper club sign-up. */
  const supperNote = (userId: string) => {
    const own = supperStore.members.filter((m) => m.profile_id === userId).map((m) => m.party_id);
    return supperStore.notes.find((n) => own.includes(n.party_id))?.food_notes ?? null;
  };
  const formEventIds = (groupIds: string[]) =>
    events
      .filter((e) => groupIds.includes(e.group_id) && !e.series_id)
      .filter((e) => e.ask_food_needs || eventAnswers.asked(e.id).some((q) => q.is_required))
      .map((e) => e.id);
  /** The date's head counts as the database gives them: totals for everyone, childcare and each household's set for a host. */
  const headCountsFor = (e: Event, settings: HeadCountSettings, viewerId: string, host: boolean): ReplySummary["headCounts"] => {
    if (!settings.ask_head_counts) return undefined;
    const { yes, waiting } = repliesTo(e);
    const sets = [...setsFor(e)].map(([key, counts]) => {
      const placed = yes.filter((id) => setKey(id) === key);
      const queued = [...waiting.keys()].filter((id) => setKey(id) === key);
      const own = placed.length > 0 ? placed : queued;
      const family = key === viewerId || own.includes(key) ? null : key;
      return {
        going: own,
        key,
        row: { ...counts, family_id: family, profile_id: family ? null : key },
        shown: shownCounts(counts, settings, own.filter(isKid).length),
        waiting_order: placed.length > 0 ? null : Math.min(...queued.map((id) => waiting.get(id)!)),
      };
    }).filter((set) => set.going.length > 0);
    // A household still waiting brings nobody yet.
    const sum = (of: (counts: AnswerCounts) => number) => sets.filter((set) => set.waiting_order === null).reduce((total, set) => total + of(set.shown), 0);
    const kids = yes.filter(isKid).length;
    return {
      totals: {
        adults: yes.length - kids + sum((c) => c.others_adults),
        kids: kids + sum((c) => c.others_kids),
        others: sum((c) => c.others_adults + c.others_kids),
        childcare_kids: host && settings.ask_childcare ? sum((c) => c.childcare_kids) : null,
      },
      own: sets.find((set) => set.key === setKey(viewerId))?.row ?? NO_COUNTS,
      sets: host
        ? sets.flatMap(({ going, key, shown, waiting_order }) => {
            const place = placeOf(e.group_id, key, going);
            return place ? [{ ...place, ...shown, waiting_order }] : [];
          })
        : [],
    };
  };
  /** Clears or lowers a household's set, and clears what was said, once its answers have changed, as the database does. */
  const settle = (e: Event, holder: string, date = replyId(e), cleared: readonly string[] = []) => {
    const { yes, maybe } = saidTo(e, date);
    const no = [...replies].flatMap(([id, held]) => (held.get(date) === "no" ? [id] : []));
    const ids = [...new Set([...everyone().map((p) => p.id), ...cleared])].filter((id) => setKey(id) === holder);
    eventAnswers.settle(date, cleared, {
      ids,
      holder,
      answered: [...yes, ...maybe, ...no].some((id) => ids.includes(id)),
      going: yes.some((id) => ids.includes(id)),
    });
    const held = date === replyId(e) ? setsFor(e) : headCounts.get(date);
    const counts = held?.get(holder);
    if (!held || !counts) return;
    const going = yes.filter((other) => setKey(other) === holder);
    if (going.length === 0) held.delete(holder);
    else held.set(holder, settledCounts(counts, going.length, going.filter(isKid).length));
  };

  /** One answer for each of `ids`, all saved or none, with a Going answer's counts. */
  const saveFor = async (viewer: Viewer, e: Event, chosen: readonly string[], status: RsvpStatus | null, counts?: AnswerCounts): Promise<WriteResult> => {
    if (cancels.isCancelled(e)) return { ok: false, message: CANCELLED_ANSWER };
    const settings = events.find((row) => row.id === eventRootId(e)) ?? e;
    const date = replyId(e);
    const holder = setKey(viewer.userId);
    const isHostsOwn =
      repliesClosed(settings, new Date()) &&
      chosen.includes(viewer.userId) &&
      (await eventHosts.eventAccess(viewer, e.group_id, settings.id)).canEdit;
    // After the reply-by date a host's Going or Maybe is for them alone.
    const ids = isHostsOwn && (status === "yes" || status === "maybe") ? [viewer.userId] : chosen;
    const { yes, maybe } = saidTo(e);
    const held = (id: string): RsvpStatus | null =>
      yes.includes(id) ? "yes" : maybe.includes(id) ? "maybe" : (replies.get(id)?.get(date) ?? null);
    const stored = setsFor(e).get(holder) ?? NO_COUNTS;
    const next = status === "yes" && counts ? { ...stored, ...askedCounts(counts, settings) } : stored;
    if (status === "yes" && counts) {
      const going = new Set([...yes.filter((id) => setKey(id) === holder), ...ids]);
      const refused = countErrors(counts, stored, settings, [...going].filter(isKid).length);
      const message = refused.others ?? refused.childcare;
      if (message) return { ok: false, message };
    }
    const others = (set: AnswerCounts) => set.others_adults + set.others_kids;
    const message = spots.refusal(date, {
      ids,
      next: status,
      held,
      holder,
      counts: {
        othersFrom: others(stored),
        othersTo: others(next),
        rises: others(next) > others(stored) || next.childcare_kids > stored.childcare_kids,
      },
      isHostsOwn,
    });
    if (message) return { ok: false, message };
    const added = status === "yes" ? ids.filter((id) => held(id) !== "yes") : [];
    // Read before the answers change, so the people added are placed behind those already waiting.
    spots.waitingOn(date);
    if (next !== stored) setsFor(e).set(holder, next);
    for (const id of ids) {
      saveReply(id, date, status);
      everyDate.ownAnswer(id, date);
    }
    settle(e, holder, date, status ? [] : ids);
    spots.place(date, added);
    return { ok: true };
  };

  const everyDate = createDemoEveryDate({
    answers: eventAnswers,
    openDates: (e) => {
      const now = new Date();
      const end = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
      return [
        ...expandOccurrences(e, ZONE, buildExceptionMap(events, ZONE).get(e.id), end, now),
        ...events.filter((date) => date.series_id === e.id && dateState(date, date.start_time) === "on"),
      ].filter((date) => replyOpen(now, date.start_time, date.end_time));
    },
    dateId: (date) => replyId(date),
    save: saveFor,
    spotsLeft: (e, date) => Math.max((e.spot_limit ?? 0) - spots.taken(date), 0),
    holderOf: (id) => setKey(id),
    isKid,
    nameOf: (id) => named(id).preferred_name ?? named(id).first_name,
  });
  /** One date's answer from the people it is for; clearing goes back to their answer for every date. */
  const answerDate = async (viewer: Viewer, e: Event, ids: readonly string[], status: RsvpStatus | null, counts?: AnswerCounts): Promise<WriteResult> => {
    if (cancels.isCancelled(e)) return { ok: false, message: CANCELLED_ANSWER };
    if (status) return saveFor(viewer, e, ids, status, counts);
    const own = ids.filter((id) => !everyDate.isFilled(id, replyId(e)));
    if (own.length === 0) return { ok: true };
    const saved = await saveFor(viewer, e, own, null);
    if (saved.ok) await everyDate.fallBack(viewer, events.find((row) => row.id === eventRootId(e)) ?? e, e, own);
    return saved;
  };

  // What this file holds per account. Runs first, while the account's profile still names its household.
  deletions.onDelete((id) => {
    const home = profileOf(id).family_id;
    everyDate.remove(id, home ?? id);
    cancels.forget(id);
    eventItems.forget(id, home && !membersIn(home).some((other) => other !== id) ? home : null);
    state.deletedAccounts.add(id);
    for (const edits of [profileEdits, relationshipEdits, emailEdits]) edits.delete(id);
    replies.delete(id);
    for (const sets of headCounts.values()) sets.delete(id);
    for (const date of new Set([...headCounts.keys(), ...eventAnswers.datesHeld()])) {
      if (date.endsWith(":every")) continue;
      const event = events.find((e) => e.id === date.split(":")[0]);
      if (event) settle(event, home ?? id, date, [id]);
    }
    for (const [eventId, maker] of eventMakers) if (maker === id) eventMakers.delete(eventId);
    for (const people of praying.values()) people.delete(id);
    const asked = new Set(prayer.filter((r) => r.authorId === id).map((r) => r.id));
    prayer.splice(0, prayer.length, ...prayer.filter((r) => !asked.has(r.id)));
    prayerComments.splice(
      0,
      prayerComments.length,
      ...prayerComments.filter((c) => c.writerId !== id && !asked.has(c.request_id)),
    );
    joins.splice(0, joins.length, ...joins.filter((j) => j.personId !== id));
    for (const keys of [left, leads, joinRequests]) for (const key of [...keys.keys()]) if (key.startsWith(`${id}:`)) keys.delete(key);
    for (const key of [...savedGrants.keys()]) if (key.endsWith(`:${id}`)) savedGrants.delete(key);
    groupRequests.splice(0, groupRequests.length, ...groupRequests.filter((r) => r.by !== id));
    for (const [groupId, page] of aboutPages) {
      aboutPages.set(groupId, { ...page, leaders: page.leaders.filter((l) => l.profile_id !== id) });
    }
    for (const label of labels) label.members = label.members.filter((member) => member !== id);
    for (const [listing, member] of claims) if (member === id) removedPeople.add(listing);
    if (home && !membersIn(home).length) removeHousehold(home);
  });

  const supperStore = seedDemoSupper();
  const accountWorld: DemoWorld = {
    household(id) {
      const found = household(id);
      if (!found) return undefined;
      const { family_name, address_line1, city, state, postal_code, phone_home } = {
        ...found,
        ...householdEdits.get(found.id),
      };
      return { id: found.id, family_name, address_line1, city, state, postal_code, phone_home };
    },
    peopleIn,
    groupName: (id) => allGroups().find((g) => g.id === id)?.name,
    ledByAnother: (groupId, selfId) =>
      inGroup(groupId).some((p) => p.id !== selfId && groupsOf(p).some((g) => g.id === groupId && g.leader)),
    funds: (id) =>
      deletions.funds(id).map((f) => ({
        name: f.name,
        group: allGroups().find((g) => g.id === f.groupId)?.name ?? "",
        recipient: f.recipientId ? displayName(named(f.recipientId)) : null,
      })),
  };
  // Church admin's Requests list the join requests a leader's pages hold.
  let demoPeople: PeopleBackend | null = null;
  const churchAdmin = createDemoChurchAdmin(
    {
      people: () =>
        [
          ...ACCOUNTS.filter((p) => p.email && (p.id !== SETUP_PERSON.id || setupFinished.has(p.id))).map((p) => ({ p, hasLogin: true })),
          ...newMembers.filter((n) => !ACCOUNTS.some((a) => a.id === n.id)).map((p) => ({ p, hasLogin: newAccounts.has(p.id) })),
        ].map(({ p, hasLogin }) => ({ id: p.id, email: emailOf(p), name: named(p.id), hasLogin })),
      profileOf,
      saveEmail: (id, email) => emailEdits.set(id, email),
      deletedAccounts: state.deletedAccounts,
      deleteAccount: deletions.run,
      households: () =>
        [
          ...DEMO_HOUSEHOLDS.map((h) => ({ id: h.id, family_name: householdEdits.get(h.id)?.family_name ?? h.family_name })),
          ...[...addedHouseholds].map(([id, family_name]) => ({ id, family_name })),
        ]
          .filter((h) => !deletedHouseholds.has(h.id))
          .sort((a, b) => a.family_name.localeCompare(b.family_name)),
      householdAddress: (id) => {
        const found = household(id);
        return found ? { address_line1: found.address_line1, city: found.city, ...householdEdits.get(id) } : null;
      },
      saveProfile(id, { relationship, ...save }) {
        profileEdits.set(id, { ...profileEdits.get(id), ...save });
        if (relationship) relationshipEdits.set(id, relationship);
      },
      placeAsListing(id, listingId, home, relationship) {
        if (!peopleIn(home).some((p) => p.id === listingId && p.noAccount)) return false;
        claims.set(listingId, id);
        profileEdits.set(id, { ...profileEdits.get(id), family_id: home });
        relationshipEdits.set(id, relationship);
        return true;
      },
      groups: () => allGroups().map((g) => ({ id: g.id, name: savedGroups.get(g.id)?.name ?? g.name })),
      // The demo's join requests are held per group, whoever reads them.
      joinRequests: async (groupId) => (demoPeople ? (await demoPeople.joinRequests({ orgId: ORG } as Viewer, groupId)).requests : []),
      groupRequests: () => groupRequests,
      groupRequestDecided(id, approved) {
        const at = groupRequests.findIndex((r) => r.id === id);
        if (at < 0) return;
        const [request] = groupRequests.splice(at, 1);
        if (!approved) return;
        const groupId = `c3000000-0000-0000-0000-${id.slice(-12)}`;
        addedGroups.push({ id: groupId, name: request.name, description: "" });
        joins.push({ personId: request.by, groupId, leader: true });
      },
      familyRequests: () => family.waiting(),
      named,
      deletionOutcome(id) {
        const known = newMembers.find((p) => p.id === id) ?? ACCOUNTS.find((p) => p.id === id);
        const { groupContent, household } = demoDeletionSummary(
          { id, first_name: "", last_name: "", email: null, family_id: profileOf(id).family_id, groups: known ? groupsOf(known) : [], admin: false },
          accountWorld,
        );
        const count = (held: unknown[] | number) => (typeof held === "number" ? held : held.length);
        return {
          fundsPassedOn: count(groupContent.fundsPassedOn),
          fundsNeedingRecipient: count(groupContent.fundsNeedingRecipient),
          groupsLosingLeader: count(groupContent.groupsLosingLeader),
          household,
        };
      },
    },
    DEMO_ADMIN_ID,
  );
  // Joined means an account that signs in; someone a leader added without one has an address but hasn't joined.
  const churchSettings = createDemoChurchSettings({
    memberEmails: () => [
      ...everyone().filter(signsIn).map(emailOf),
      ...churchAdmin.ownAccounts().map((id) => churchAdmin.ownAccount(id)?.email ?? null),
    ],
  });

  // Held by name so the demo's Messages can ask them whose chats are on and who is on a team.
  const teamPages = createDemoTeamPages(DEMO_WELCOME_TEAM);
  const serving = createDemoServingStore(() => me().id, {
    name: named,
    household: (id) => {
      const { family_id, relationship } = profileOf(id);
      return { family_id, relationship };
    },
  }, deletions, teamPages);
  const groupSettings = createDemoGroupSettingsStore({
    me: () => me().id,
    group: (groupId) => allGroups().find((g) => g.id === groupId),
    roster: (groupId) =>
      inGroup(groupId).map((p) => ({ profileId: p.id, leader: groupsOf(p).some((g) => g.id === groupId && g.leader) })),
    named,
    hasLogin: (id) => everyone().some((p) => p.id === id && signsIn(p)),
    teams: (groupId) =>
      serving.teamsIn(groupId).map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => !state.deletedAccounts.has(id)) })),
    teamPermissions: serving.permissionsOf,
    setTeamPermissions: serving.setPermissions,
    changed: (groupId, change) => savedGroups.set(groupId, { ...savedGroups.get(groupId), ...change }),
    granted: (groupId, profileId, permissions) => savedGrants.set(`${groupId}:${profileId}`, permissions),
    grants: {
      [GROUP_B]: [{ profileId: "a0000000-0000-0000-0000-000000000111", permission: "announcements" }],
      [GROUP_A]: [{ profileId: "a0000000-0000-0000-0000-000000000101", permission: "teams" }],
    },
    deletions,
  });

  const safety = createDemoSafety();
  // As the database does: a blocked person's named posts leave the blocker's reads, unless the blocker looks after them.
  const prayerHidden = (row: { audience: string; group_id: string; is_anonymous: boolean; authorId: string }, viewer: Viewer) =>
    !row.is_anonymous &&
    safety.blocks(viewer.userId, row.authorId) &&
    !(row.audience === "group" && managesWith(row.group_id, "prayer")) &&
    viewer.role !== "admin";
  const family = createDemoFamily(
    {
      me: () => me().id,
      isAdmin: () => me().id === DEMO_ADMIN_ID,
      people: () =>
        [...new Set([...everyone().filter((p) => signsIn(p) || newMembers.includes(p)).map((p) => p.id), ...churchAdmin.ownMembers()])]
          .filter((id) => !state.deletedAccounts.has(id))
          .map((id) => {
            const { family_id, is_unlisted, gender } = profileOf(id);
            return {
              id,
              ...named(id),
              avatar_url: photoOf(id),
              gender,
              family_id,
              hidden: is_unlisted,
              pending: churchAdmin.roleOf(id) === "pending",
              has_login: memberSignsIn(id),
            };
          }),
      sees(id) {
        if (me().id === DEMO_ADMIN_ID || churchSettings.directoryOpen()) return true;
        const home = profileOf(me().id).family_id;
        if (home && profileOf(id).family_id === home) return true;
        const mine = new Set(groupsOf(me()).map((g) => g.id));
        const other = everyone().find((p) => p.id === id);
        return !!other && groupsOf(other).some((g) => mine.has(g.id));
      },
      blocks: safety.blocks,
      deletions,
    },
    FAMILY_SEED,
  );
  const announcementResponses = createDemoAnnouncementResponses({
    me: () => me().id,
    readableGroup: (announcementId) => {
      const found = announcements.find((a) => a.id === announcementId);
      if (!found || !groupsOf(me()).some((g) => g.id === found.group_id)) return null;
      return published(found) || managesWith(found.group_id, "announcements") ? found.group_id : null;
    },
    manages: (groupId) => managesWith(groupId, "announcements"),
    name: named,
    gone: (id) => state.deletedAccounts.has(id),
    hidden: (authorId, groupId) => safety.blocks(me().id, authorId) && !managesWith(groupId, "announcements") && me().id !== DEMO_ADMIN_ID,
  });
  const account = createDemoAccount(() => {
    const self = me();
    const { first_name, last_name } = named(self.id);
    return {
      ...self,
      first_name: first_name ?? "",
      last_name: last_name ?? "",
      family_id: profileOf(self.id).family_id,
      groups: groupsOf(self),
      admin: self.id === DEMO_ADMIN_ID,
    };
  }, accountWorld, deletions);
  const answerNotices = createDemoAnswerNotices({
    events,
    me: () => me().id,
    manages: async (viewer, event) => (await eventHosts.eventAccess(viewer, event.group_id, event.id)).canEdit,
    switches: account.noticeChoices,
  });
  const detailOn = async (event: Event, date: string) => {
    const viewer = await backend.viewer();
    return viewer && backend.event(viewer, event.group_id, event.id, event.recurrence_frequency ? `${date}T12:00:00Z` : null);
  };
  const hostMessages = createDemoHostMessages({
    events,
    // The seed has no messages from hosts; this one is for the member and a child of theirs.
    seeded: [
      {
        id: "f1000000-0000-0000-0000-000000000001",
        eventId: POTLUCK,
        date: dayKey(daysFromToday(16, "18:00"), ZONE),
        senderId: DEMO_ADMIN_ID,
        choice: "everyone",
        body: "We have plenty of desserts. If you can, please bring a main dish or a salad.\n\nDoors open at 5:30.",
        sentAt: daysFromToday(-1, "15:05"),
        readers: {
          "a0000000-0000-0000-0000-000000000111": { isOwn: true, about: ["d0000000-0000-0000-0000-000000000013"] },
          "a0000000-0000-0000-0000-000000000101": { isOwn: true, about: [] },
          "a0000000-0000-0000-0000-000000000105": { isOwn: true, about: [] },
        },
      },
    ],
    me: () => me().id,
    detail: detailOn,
    signsIn: memberSignsIn,
    household: (id) => {
      const home = profileOf(id).family_id;
      return home ? membersIn(home) : [id];
    },
    inGroup: (groupId, id) => inGroup(groupId).some((p) => p.id === id),
    named,
    address: (id) => emailOf(anyone(id)),
  });
  const eventItems = createDemoEventItems({
    events,
    seeded: seedItems(),
    me: () => me().id,
    detail: async (event, date) => {
      const viewer = await backend.viewer();
      return viewer && backend.event(viewer, event.group_id, event.id, event.recurrence_frequency ? `${date}T12:00:00Z` : null);
    },
    hosts: async (event) => {
      const viewer = await backend.viewer();
      return !!viewer && (await eventHosts.eventAccess(viewer, event.group_id, event.id)).canEdit;
    },
    members: (groupId) =>
      inGroup(groupId)
        .filter((p) => churchAdmin.roleOf(p.id) !== "pending")
        .map((p) => {
          const { family_id, relationship, is_unlisted } = profileOf(p.id);
          return { id: p.id, ...named(p.id), avatar_url: photoOf(p.id), family_id, relationship, is_unlisted, has_login: signsIn(p) };
        }),
    householdName: (id) => household(id)?.family_name ?? null,
  });

  const hostsOf = (groupId: string, rootEventId: string | null) =>
    inGroup(groupId)
      .filter(
        (p) =>
          signsIn(p) &&
          churchAdmin.roleOf(p.id) !== "pending" &&
          (groupsOf(p).some((own) => own.id === groupId && own.leader) ||
            permissionsIn(groupId, p.id).includes("calendar") ||
            (rootEventId ? eventMakers.get(rootEventId) === p.id || (eventCoHosts.get(rootEventId) ?? []).includes(p.id) : p.id === me().id)),
      )
      .map((p) => p.id);
  const gettingThere = createDemoGettingThere({
    events,
    values: new Map([
      [
        WEEKLY,
        {
          parking: "Park on the street. The driveway is kept clear.",
          entrance: "Side door by the garage.",
          accessibility: null,
          contact_profile_id: DEMO_ADMIN_ID,
        },
      ],
    ]),
    zone: ZONE,
    canEdit: (groupId, rootEventId) =>
      rootEventId
        ? managesWith(groupId, "calendar") || hostsOf(groupId, rootEventId).includes(me().id)
        : managesWith(groupId, "calendar"),
    hosts: hostsOf,
    person: (id) => (anyone(id) ? { id, ...named(id) } : null),
    phoneOf: (id) => profileOf(id).phone_mobile,
    isListed: (id) => !profileOf(id).is_unlisted,
    isMember: (groupId) => groupsOf(me()).some((g) => g.id === groupId),
    answered: (root, date) => {
      const key = `${root.id}:${date}`;
      const mine = replies.get(me().id)?.get(key);
      return mine === "maybe" || (mine === "yes" && !spots.waitingOn(key).has(me().id));
    },
  });
  const eventWrites = createDemoEventWrites(events, eventMakers, eventAnswers, ZONE, eventMakerHidden, gettingThere.keep);
  const coverPhoto = createDemoCoverPhoto(events, ZONE);
  /** The group's rows as they are read, each date with its event's cover photo. */
  const rowsOf = (groupId: string) => withCovers(events.filter((e) => e.group_id === groupId));
  const eventTell = createDemoEventTell({
    events,
    zone: ZONE,
    access: (viewer, groupId, eventId) => eventHosts.eventAccess(viewer, groupId, eventId),
    writes: eventWrites,
    cancels: cancels.backend,
    answered: (date) => {
      const { yes, maybe } = saidTo(date);
      return [...yes, ...maybe].filter(memberSignsIn);
    },
    name: named,
    // Seeded, so a run shows a note without signing in as two people.
    notes: [
      { eventId: GAME_NIGHT, groupId: GROUP_A, days: -1, note: "The hall's heating is being repaired.\nWe'll pick a new night soon." },
      { eventId: CANOE, groupId: GROUP_B, days: -2, note: "We start at the north landing, because the south one is closed. Park along Mill Road." },
    ].map(({ eventId, groupId, days, note }) => ({
      eventId,
      note,
      date: null,
      by: DEMO_ADMIN_ID,
      readers: new Set(inGroup(groupId).map((p) => p.id).filter((id) => id !== DEMO_ADMIN_ID)),
      toldAt: daysFromToday(days, "09:00"),
    })),
  });

  const auth = demoAuth(state);
  const passkeys = createDemoPasskeys({
    me: () => state.session?.user.id ?? null,
    signInAs: auth.signInAs,
    async backupOnHere() {
      const viewer = await backend.viewer();
      return viewer ? backend.backupOnHere(viewer) : false;
    },
  });
  const backend: Backend = {
    ...serving.backend,
    ...teamPages.backend,
    ...createDemoSupper(() => me().id, supperStore, deletions, groupSettings.aboutHosting),
    ...createDemoSupperLeader(supperStore),
    ...createDemoMessages({
      blockedBetween: safety.blockedBetween,
      name: (id) => named(id),
      photo: (id) => photoOf(id),
      accounts: () => everyone().filter(signsIn).map((p) => p.id),
      gone: (id) => state.deletedAccounts.has(id),
      samplePhoto: demoMessagePhoto,
      sharedChats: () =>
        allGroups().flatMap((g) => {
          const members = inGroup(g.id).filter((p) => !state.deletedAccounts.has(p.id));
          const groupName = savedGroups.get(g.id)?.name ?? g.name;
          return [
            {
              kind: "group" as const,
              id: g.id,
              title: groupName,
              on: groupSettings.groupChatOn(g.id),
              members: members.map((p) => p.id),
              leads: members.filter((p) => groupsOf(p).some((own) => own.id === g.id && own.leader)).map((p) => p.id),
            },
            ...serving.teamsIn(g.id).map((t) => ({
              kind: "team" as const,
              id: t.id,
              title: `${t.name} · ${groupName}`,
              on: serving.teamChatOn(t.id),
              members: t.memberIds.filter((id) => !state.deletedAccounts.has(id)),
              leads: t.leadIds,
            })),
            ...eventChatsIn(g.id, groupName),
          ];
        }),
    }),
    ...safety,
    ...createDemoContentReports({
      name: (id) => (newMembers.some((p) => p.id === id) || ACCOUNTS.some((p) => p.id === id) ? named(id) : undefined),
      authorOf: (report) =>
        report.kind === "profile"
          ? report.id
          : report.kind === "prayer_request"
            ? (prayer.find((r) => r.id === report.id)?.authorId ?? null)
            : report.kind === "prayer_comment"
              ? (prayerComments.find((c) => c.id === report.id)?.writerId ?? null)
              : report.kind === "announcement_comment"
                ? announcementResponses.announcementCommentAuthor(report.id)
                : null,
      exists: (report) =>
        report.kind === "prayer_request"
          ? prayer.some((r) => r.id === report.id)
          : report.kind === "prayer_comment"
            ? prayerComments.some((c) => c.id === report.id)
            : report.kind === "announcement_comment"
              ? announcementResponses.announcementCommentAuthor(report.id) !== null
              : true,
    }),
    ...createDemoWebSignIn(),
    ...announcementResponses,
    ...eventWrites,
    ...eventTell,
    ...coverPhoto.backend,
    ...cancels.backend,
    ...eventHosts,
    ...answerNotices,
    ...hostMessages,
    ...createDemoAttendeeList({ events, detail: detailOn }),
    ...eventItems.backend,
    ...createDemoEventLocations(),
    eventGettingThere: gettingThere.eventGettingThere,
    eventContactChoices: gettingThere.eventContactChoices,
    saveGettingThere: gettingThere.saveGettingThere,
    ...createDemoLessons({ me: () => me().id, manages: managesWith, deletions }),
    ...createDemoGiving({
      me: () => me().id,
      timeZone: ZONE,
      manages: managesWith,
      steward: (id) => ({ id, ...named(id), avatar_url: photoOf(id) }),
      members: (groupId) =>
        inGroup(groupId)
          .filter((p) => !!p.email)
          .map((p) => ({ p, name: named(p.id) }))
          .sort((a, b) => (a.name.last_name ?? "").localeCompare(b.name.last_name ?? "") || (a.name.first_name ?? "").localeCompare(b.name.first_name ?? ""))
          .map(({ p, name }) => ({ id: p.id, name: displayName(name), initials: initials(name), photo: photoOf(p.id) })),
      deletions,
    }),
    ...family.backend,
    ...createDemoLinks(
      {
        signedIn: () => !!state.session,
        householdOf: () => profileOf(me().id).family_id,
        joinHousehold(householdId) {
          profileEdits.set(me().id, { ...profileEdits.get(me().id), family_id: householdId });
        },
        inGroup: (groupId) => groupsOf(me()).some((g) => g.id === groupId),
        join(groupId, open) {
          if (open) joins.push({ personId: me().id, groupId, leader: false });
          else joinRequests.add(`${me().id}:${groupId}`);
        },
        groupName: (groupId) => allGroups().find((g) => g.id === groupId)?.name,
        teamGroup: demoTeamGroup,
      },
      { open: OPEN_GROUP.id, approval: DEMO_GROUPS[2].id },
      { id: DEMO_HOUSEHOLDS[0].id, name: DEMO_HOUSEHOLDS[0].family_name },
    ),
    ...(demoPeople = createDemoPeople({
      me: () => me().id,
      roster: (groupId) =>
        inGroup(groupId).map((p) => ({ profileId: p.id, leader: groupsOf(p).some((g) => g.id === groupId && g.leader) })),
      hidden: (profileId) => profileOf(profileId).is_unlisted === true,
      pending: (profileId) => churchAdmin.roleOf(profileId) === "pending",
      signsIn: (profileId) => memberSignsIn(profileId),
      manages: (groupId) => managesWith(groupId, "members"),
      groupsOf: (profileId) => groupsOf(anyone(profileId)).map((g) => g.id),
      emails: (except) =>
        everyone()
          .filter((p) => p.id !== except)
          .map((p) => emailOf(p)?.toLowerCase())
          .filter((email): email is string => !!email),
      labels,
      teamRequests: (group) => serving.waitingRequests(group),
      drafts: (groupId) =>
        announcements
          .filter((a) => a.group_id === groupId && !a.is_published)
          .sort((a, b) => b.created_at.localeCompare(a.created_at)),
      join(profileId, groupId) {
        const key = `${profileId}:${groupId}`;
        left.delete(key);
        leads.set(key, false);
        if (!groupsOf(anyone(profileId)).some((g) => g.id === groupId)) joins.push({ personId: profileId, groupId, leader: false });
      },
      leave: (profileId, groupId) => {
        for (const e of events.filter((row) => row.group_id === groupId && row.recurrence_frequency)) {
          void everyDate.set({ userId: profileId } as Viewer, e, [profileId], null);
        }
        return left.add(`${profileId}:${groupId}`);
      },
      setLeader: (profileId, groupId, leader) => leads.set(`${profileId}:${groupId}`, leader),
      savePerson(profileId, { first_name, last_name, email, phone, hasLogin }) {
        const hidden = newMembers.find((p) => p.id === profileId && profileOf(p.id).is_unlisted);
        // A hidden person keeps the email and phone they have, whatever the form sends.
        if (hidden) {
          Object.assign(hidden, { first_name, last_name });
          return;
        }
        if (hasLogin) newAccounts.add(profileId);
        // The address saved last wins over an earlier church admin edit.
        emailEdits.delete(profileId);
        const held = newMembers.find((p) => p.id === profileId);
        if (held) Object.assign(held, { first_name, last_name, email });
        else {
          newMembers.push({ id: profileId, first_name, last_name, email, relationship: "primary", family_id: null, birth_month: null, birth_day: null, groups: [] });
        }
        profileEdits.set(profileId, { ...profileEdits.get(profileId), phone_mobile: phone });
      },
    })),
    ...createDemoMemberAccounts({
      isAdmin: () => churchAdmin.roleOf(me().id) === "admin",
      manages: (groupId) => managesWith(groupId, "members"),
      roster: (groupId) => inGroup(groupId).map((p) => p.id),
      hasLogin: memberSignsIn,
      groupsOf: (id) => {
        // The church admin's own people are on no roster until a group takes them in.
        const known = everyone().find((p) => p.id === id);
        return known ? groupsOf(known).map((g) => ({ id: g.id, name: savedGroups.get(g.id)?.name ?? allGroups().find((group) => group.id === g.id)!.name })) : [];
      },
      accounts: () =>
        [...new Set([...everyone().filter(signsIn).map((p) => p.id), ...churchAdmin.ownAccounts()])]
          .filter((id) => churchAdmin.roleOf(id) !== "pending")
          .map((id) => ({ id, name: displayName(named(id)) })),
      emails: () =>
        [...everyone().map((p) => ({ id: p.id, email: emailOf(p) })), ...churchAdmin.ownMembers().map((id) => ({ id, email: churchAdmin.ownAccount(id)?.email ?? null }))]
          .flatMap(({ id, email }) => (email ? [{ id, email: email.toLowerCase() }] : [])),
      saveEmail: (id, email) => emailEdits.set(id, email),
    }),
    ...groupSettings.backend,
    ...createDemoChurchGroups({
      groups: () =>
        allGroups().map((g) => {
          const saved = savedGroups.get(g.id);
          return { id: g.id, name: saved?.name ?? g.name, description: saved?.description !== undefined ? saved.description : g.description };
        }),
      roster: (groupId) =>
        inGroup(groupId).map((p) => ({ profileId: p.id, leader: groupsOf(p).some((g) => g.id === groupId && g.leader) })),
      people: () =>
        [
          ...ACCOUNTS.filter((p) => p.email && (p.id !== SETUP_PERSON.id || setupFinished.has(p.id))).map((p) => p.id),
          ...newMembers.filter((p) => newAccounts.has(p.id) && !ACCOUNTS.some((a) => a.id === p.id)).map((p) => p.id),
          ...churchAdmin.ownAccounts(),
        ].filter((id) => !state.deletedAccounts.has(id) && churchAdmin.roleOf(id) !== "pending"),
      named,
      setLeader: (profileId, groupId, leader) => leads.set(`${profileId}:${groupId}`, leader),
      joinAsLeader(profileId, groupId) {
        const held = churchAdmin.ownAccount(profileId);
        // The demo's own approved person joins the backend's people, so the group's rosters can hold them.
        if (held && !newMembers.some((p) => p.id === profileId)) {
          const { first_name, last_name } = named(profileId);
          newMembers.push({ id: profileId, first_name: first_name ?? "", last_name: last_name ?? "", email: held.email, relationship: "primary", family_id: null, birth_month: null, birth_day: null, groups: [] });
          newAccounts.add(profileId);
        }
        const key = `${profileId}:${groupId}`;
        left.delete(key);
        leads.set(key, true);
        if (!groupsOf(anyone(profileId)).some((g) => g.id === groupId)) joins.push({ personId: profileId, groupId, leader: true });
      },
    }),
    ...churchAdmin.backend,
    ...createDemoChurchHouseholds(
      {
        households: () =>
          [...DEMO_HOUSEHOLDS.map((h) => h.id), ...addedHouseholds.keys()]
            .filter((id) => !deletedHouseholds.has(id))
            .map((id) => {
              const found = household(id)!;
              const anniversary = anniversaries.get(id) ?? DEMO_ANNIVERSARIES[id];
              const { family_name, address_line1, address_line2, city, state, postal_code, phone_home, phone_profile_id, anniversary_month, anniversary_day, anniversary_year } = {
                address_line2: null,
                phone_profile_id: null,
                anniversary_month: anniversary?.month ?? null,
                anniversary_day: anniversary?.day ?? null,
                anniversary_year: anniversary?.year ?? null,
                ...found,
                ...householdEdits.get(id),
              };
              return { id, family_name, address_line1, address_line2, city, state, postal_code, phone_home, phone_profile_id, anniversary_month, anniversary_day, anniversary_year };
            }),
        membersIn: (householdId) => membersIn(householdId).map((id) => ({ id, ...named(id) })),
        listedIn: (householdId) =>
          recordsIn(householdId)
            .filter((p) => p.noAccount)
            .map((p) => ({
              id: p.id,
              first_name: p.first_name ?? "",
              last_name: p.last_name,
              preferred_name: p.preferred_name,
              relationship: (p.relationship ?? "other") as FamilyMemberRelationship,
              birth_month: p.birth_month ?? null,
              birth_day: p.birth_day ?? null,
              birth_year: p.birth_year ?? null,
              claimed_profile_id: claims.get(p.id) ?? null,
              listed_as_adult: false,
              isMemberWithoutAccount: claims.has(p.id) && !memberSignsIn(claims.get(p.id)!),
            })),
        add(payload) {
          const id = `f1000000-0000-0000-0000-${String(addedHouseholds.size + 1).padStart(12, "0")}`;
          addedHouseholds.set(id, payload.family_name ?? "");
          householdEdits.set(id, payload as Partial<OwnHousehold>);
          return id;
        },
        save(id, payload) {
          householdEdits.set(id, { ...householdEdits.get(id), ...(payload as Partial<OwnHousehold>) });
          if (addedHouseholds.has(id)) addedHouseholds.set(id, payload.family_name ?? "");
        },
        remove: removeHousehold,
        addPerson(householdId, person) {
          addedPeople.push({
            householdId,
            id: `d1000000-0000-0000-0000-${String(addedPeople.length + 1).padStart(12, "0")}`,
            ...person,
            preferred_name: null,
            graduation_year: null,
            is_class_member: false,
            noAccount: true,
            avatar_url: null,
          });
        },
        savePerson(householdId, personId, person) {
          const now = peopleIn(householdId).find((p) => p.id === personId);
          personEdits.set(personId, {
            preferred_name: now?.preferred_name ?? null,
            graduation_year: now?.graduation_year ?? null,
            is_class_member: now?.is_class_member ?? false,
            ...person,
          });
        },
        removePerson: (personId) => removedPeople.add(personId),
      },
      () => !!state.session && me().id === DEMO_ADMIN_ID,
    ),
    ...churchSettings,
    ...account,
    auth,
    passkeys,

    async viewer() {
      if (!state.session) return null;
      const self = me();
      const name = named(self.id);
      return {
        userId: self.id,
        orgId: ORG,
        role: self.id === DEMO_ADMIN_ID ? "admin" : "member",
        setupCompleted: self.id !== SETUP_PERSON.id || setupFinished.has(self.id),
        firstName: name.first_name,
        preferredName: name.preferred_name,
        lastName: name.last_name,
        suffix: name.suffix,
        timeZone: ZONE,
        churchName: "Sample Organization",
        avatarUrl: photoOf(self.id),
      };
    },

    async memberships() {
      return groupsOf(me()).map((g) => ({
        groupId: g.id,
        name: savedGroups.get(g.id)?.name ?? allGroups().find((group) => group.id === g.id)!.name,
        isLeader: g.leader,
        permissions: permissionsIn(g.id, me().id),
        color: savedGroups.get(g.id)?.color ?? "#B85C38",
      }));
    },

    async announcements(_viewer, groupId, limit) {
      const list = announcements
        .filter((a) => a.group_id === groupId && published(a))
        .sort((a, b) => b.published_at!.localeCompare(a.published_at!))
        .map(asAnnouncement);
      return limit ? list.slice(0, limit) : list;
    },

    async announcement(_viewer, groupId, id) {
      const found = announcements.find((a) => a.group_id === groupId && a.id === id && published(a));
      return found ? asAnnouncement(found) : null;
    },

    async unpublishedAnnouncements(_viewer, groupId) {
      if (!managesIn(groupId)) return [];
      return announcements
        .filter((a) => a.group_id === groupId && !published(a))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((a) => ({ ...a }));
    },

    async managedAnnouncement(_viewer, groupId, id) {
      const found = announcements.find((a) => a.group_id === groupId && a.id === id);
      if (!found || (!published(found) && !managesIn(groupId))) return null;
      return { ...found };
    },

    async addAnnouncement(_viewer, groupId, input) {
      if (!managesIn(groupId)) return { ok: false, message: failureMessage("add the announcement") };
      announcements.unshift({
        id: `a1000000-0000-0000-0000-${String(++announcementSerial).padStart(12, "0")}`,
        group_id: groupId,
        ...input,
        created_at: new Date().toISOString(),
      });
      return { ok: true };
    },

    async saveAnnouncement(_viewer, groupId, id, input) {
      const at = announcements.findIndex((a) => a.group_id === groupId && a.id === id);
      if (at < 0 || !managesIn(groupId)) return { ok: false, message: failureMessage("save the announcement") };
      announcements[at] = { ...announcements[at], ...input };
      return { ok: true };
    },

    async deleteAnnouncement(_viewer, groupId, id) {
      const at = announcements.findIndex((a) => a.group_id === groupId && a.id === id);
      if (at < 0 || !managesIn(groupId)) return { ok: false, message: failureMessage("delete the announcement") };
      announcements.splice(at, 1);
      return { ok: true };
    },

    async upcomingEvents(viewer, groupId, endedGraceMs) {
      const end = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000);
      const dates = currentAndUpcomingEvents(
        rowsOf(groupId),
        ZONE,
        new Date(),
        end,
        endedGraceMs,
        { cancelled: true },
      );
      return withoutRemoved(dates, cancels.removals(viewer), ZONE);
    },

    async homeDates(viewer, groupId, endedGraceMs) {
      const now = new Date();
      const rows = rowsOf(groupId);
      return {
        events: currentAndUpcomingEvents(rows, ZONE, now, new Date(now.getTime() + 120 * 24 * 60 * 60 * 1000), endedGraceMs),
        notices: cancelledNotices(rows, cancels.removals(viewer), { now, timeZone: ZONE }),
      };
    },

    async event(viewer, groupId, eventId, occurrence) {
      const anchor = events.find((e) => e.group_id === groupId && e.id === eventId);
      if (!anchor || dateState(anchor, anchor.start_time) === "deleted") return null;
      const now = new Date();
      const root = events.find((e) => e.id === eventRootId(anchor)) ?? anchor;
      const edited = events.filter((e) => e.series_id === root.id);
      const shown = anchor.series_id
        ? shownException(anchor, root)
        : anchor.recurrence_frequency
          ? eventDate(anchor, edited, occurrence, ZONE, now)
          : anchor;
      if (!shown) return null;
      const state = dateState(shown, shown.start_time);
      // A date edited on its own keeps its series' meeting details, whether the group sees who's coming and what
      // its answers are asked for.
      const series = shown.series_id ? events.find((e) => e.id === shown.series_id) : null;
      const dated: Event = series
        ? {
            ...shown,
            meeting_url: series.meeting_url,
            meeting_id: series.meeting_id,
            meeting_passcode: series.meeting_passcode,
            meeting_show_on_dashboard: series.meeting_show_on_dashboard,
            meeting_lead_minutes: series.meeting_lead_minutes,
            show_attendee_list: series.show_attendee_list,
            ask_head_counts: series.ask_head_counts,
            allow_others: series.allow_others,
            others_limit: series.others_limit,
            ask_childcare: series.ask_childcare,
            ask_food_needs: series.ask_food_needs,
            spot_limit: series.spot_limit,
            reply_by: series.reply_by,
            cover_photo_url: series.cover_photo_url,
            cover_photo_shape: series.cover_photo_shape,
            cover_photo_description: series.cover_photo_description,
          }
        : shown;
      const mine = replies.get(viewer.userId)?.get(replyId(shown)) ?? null;
      const { yes, maybe, waiting } = repliesTo(shown);
      const answers = new Map<string, { status: RsvpStatus; waiting_order: number | null }>([
        ...[...replies].flatMap(([id, held]) => (held.get(replyId(shown)) === "no" ? [[id, { status: "no", waiting_order: null }] as const] : [])),
        ...yes.map((id) => [id, { status: "yes", waiting_order: null }] as const),
        ...[...waiting].map(([id, waiting_order]) => [id, { status: "yes", waiting_order }] as const),
        ...maybe.map((id) => [id, { status: "maybe", waiting_order: null }] as const),
      ]);
      // As event_group_people() returns them: a hidden person's household is left out.
      const people = inGroup(groupId)
        .filter((p) => churchAdmin.roleOf(p.id) !== "pending")
        .map((p) => {
          const { family_id, is_unlisted } = profileOf(p.id);
          return { id: p.id, ...named(p.id), avatar_url: photoOf(p.id), family_id: is_unlisted ? null : family_id };
        });
      const lists = attendeeLists(answers, people);
      const access = await eventHosts.eventAccess(viewer, groupId, dated.id);
      const namesHidden = !access.canEdit && !dated.show_attendee_list;
      const counted = headCountsFor(shown, dated, viewer.userId, access.canEdit);
      const open = replyOpen(now, dated.start_time, dated.end_time);
      const own = eventAnswers.ownDetails(replyId(shown), viewer.userId, setKey(viewer.userId));
      const host = access.canEdit
        ? eventAnswers.hostDetails(replyId(shown), yes, dated.ask_head_counts && dated.allow_others, (holder) =>
            placeOf(groupId, holder, yes.filter((id) => setKey(id) === holder)),
          )
        : null;
      const wrote = new Set([...(host?.notes ?? []), ...(host?.shortAnswers ?? [])].map((row) => row.profile_id));
      return {
        event: dated,
        isDateGone: shown === anchor && isFirstDateDeleted(anchor, edited, ZONE),
        groupName: DEMO_GROUPS.find((g) => g.id === groupId)!.name,
        replies: {
          going: lists.going.count,
          maybe: lists.maybe.count,
          goingNames: namesHidden ? [] : lists.going.people,
          maybeNames: namesHidden ? [] : lists.maybe.people,
          namesHidden,
          host: access.canEdit
            ? {
                no: lists.no.count,
                noReply: lists.noReply.count,
                noNames: lists.no.people,
                noReplyNames: lists.noReply.people,
              }
            : null,
          mine,
          spots: await spotsFor(viewer, [root]),
          fromSeriesIds: open ? householdIn(groupId, viewer.userId).filter((id) => everyDate.isFilled(id, replyId(shown))) : [],
          ...(open && root.recurrence_frequency && root.is_rsvp_enabled && !root.event_cancelled_at
            ? { everyDate: everyDate.saved(viewer, root, supperNote(viewer.userId)) }
            : {}),
          waitingIds: [...waiting.keys()].filter((id) => setKey(id) === setKey(viewer.userId)),
          waiting: namesHidden
            ? { size: new Set(waiting.values()).size, entries: [] }
            : waitingList(answers, [...people].sort(byLastName), counted?.sets),
          household: (open ? householdIn(groupId, viewer.userId) : []).map((id) => ({
            id,
            ...named(id),
            avatar_url: photoOf(id),
            family_id: people.find((p) => p.id === id)?.family_id ?? null,
            relationship: profileOf(id).relationship,
            status: answers.get(id)?.status ?? null,
          })),
          ...(counted ? { headCounts: counted } : {}),
          ...(host || open
            ? {
                details: {
                  asks: { questions: eventAnswers.asked(eventRootId(dated)), foodNeeds: dated.ask_food_needs },
                  own,
                  prefill: open && dated.ask_food_needs && own.foodNeeds === null ? supperNote(viewer.userId) : null,
                  host,
                  writers: people.filter((p) => wrote.has(p.id)),
                },
              }
            : {}),
        },
        hosts: await eventHosts.eventHosts(viewer, groupId, eventRootId(dated)),
        access,
        hasDateToCome: hasDateToCome(root, edited, ZONE, now),
        removed: isCancelledDate(state) && isRemoved(cancels.removals(viewer), replyKey(shown, ZONE), state),
      };
    },

    async setReply(viewer, e, status) {
      return answerDate(viewer, e, [viewer.userId], status);
    },

    async setHouseholdReply(viewer, e, profileIds, status, counts) {
      const offered = householdIn(e.group_id, viewer.userId);
      if (profileIds.length === 0 || profileIds.some((id) => !offered.includes(id))) {
        return { ok: false, message: "Couldn't save your reply. Try again." };
      }
      return answerDate(viewer, e, profileIds, status, counts);
    },

    async saveAnswer(viewer, e, profileIds, status, form) {
      const settings = events.find((row) => row.id === eventRootId(e)) ?? e;
      const holder = setKey(viewer.userId);
      const coming = form.counts ?? setsFor(e).get(holder) ?? NO_COUNTS;
      const refused =
        status === "yes"
          ? eventAnswers.refusal(replyId(e), settings.id, viewer.userId, form, coming.others_adults + coming.others_kids)
          : null;
      if (refused) return { ok: false, message: refused };
      const saved = await this.setHouseholdReply(viewer, e, profileIds, status, form.counts);
      if (saved.ok) eventAnswers.save(replyId(e), viewer.userId, holder, settings.ask_food_needs, form);
      return saved;
    },

    async setEveryDate(viewer, e, profileIds, status, form) {
      const root = events.find((row) => row.id === eventRootId(e));
      const offered = householdIn(e.group_id, viewer.userId);
      if (!root?.recurrence_frequency || profileIds.length === 0 || profileIds.some((id) => id !== viewer.userId && !offered.includes(id))) {
        return { ok: false, message: "Couldn't save your reply. Try again." };
      }
      if (root.event_cancelled_at) return { ok: false, message: CANCELLED_ANSWER };
      return everyDate.set(viewer, root, profileIds, status, form);
    },

    async everyDateAnswers(viewer, dates) {
      return everyDate.read(viewer, events.filter((e) => !e.event_cancelled_at && dates.some((date) => eventRootId(date) === e.id)));
    },

    async formEventIds(_viewer, groupIds) {
      return formEventIds(groupIds);
    },

    async listSpots(viewer, dates) {
      const roots = events.filter((e) => dates.some((date) => eventRootId(date) === e.id));
      return {
        settings: Object.fromEntries(roots.map(({ id, spot_limit, reply_by }) => [id, { spot_limit, reply_by }])),
        read: await spotsFor(viewer, roots),
      };
    },

    async ownReplies(viewer) {
      return replyRows(viewer.userId);
    },

    async calendarLinkToken() {
      return { ok: true, token: "00000000-0000-4000-8000-000000000000" };
    },

    async calendarLinkTokenCurrent() {
      return true;
    },

    async prayerWall(viewer, groupId) {
      return prayer
        .filter((row) => row.group_id === groupId && prayerVisible(row, viewer.userId) && !prayerHidden(row, viewer))
        .map(({ authorId, ...row }) => {
          const people = praying.get(row.id) ?? new Set();
          return {
            ...row,
            // Named and pictured on each read, as the server joins the author's profile, so a later profile edit shows.
            ...(row.is_anonymous ? NAMELESS : named(authorId)),
            avatar_url: row.is_anonymous ? null : photoOf(authorId),
            // The server also knows the author of an anonymous request, so the asker still sees it as theirs.
            mine: authorId === viewer.userId,
            can_moderate: moderatesPrayer(row),
            praying_count: people.size,
            i_am_praying: people.has(viewer.userId),
          };
        });
    },

    async setPraying(viewer, request, on) {
      const people = praying.get(request.id) ?? new Set<string>();
      if (on) people.add(viewer.userId);
      else people.delete(viewer.userId);
      praying.set(request.id, people);
      return { ok: true };
    },

    async addPrayerRequest(groupId, body, anonymous, shareWith = "group") {
      const self = me();
      if (shareWith === "prayer_team" && !DEMO_PRAYER_TEAMS[groupId]) {
        return { ok: false, message: "Couldn't post your request. Try again, or post it on the web." };
      }
      const byName = !anonymous || shareWith === "prayer_team";
      prayerSerial += 1;
      prayer.unshift({
        ...seedPrayer()[0],
        id: `b1000000-0000-0000-0000-${String(prayerSerial).padStart(12, "0")}`,
        group_id: groupId,
        authorId: self.id,
        body,
        is_anonymous: !byName,
        is_answered: false,
        avatar_url: byName ? photoOf(self.id) : null,
        audience: shareWith,
        created_at: new Date().toISOString(),
      });
      return { ok: true };
    },

    async prayerTeam(_viewer, groupId) {
      return DEMO_PRAYER_TEAMS[groupId] ?? null;
    },

    async setPrayerAnswered(_groupId, requestId, answered) {
      const row = prayer.find((r) => r.id === requestId);
      if (!row || row.authorId !== me().id) return { ok: false, message: failureMessage("save that", 404) };
      row.is_answered = answered;
      return { ok: true };
    },

    async deletePrayerRequest(_groupId, requestId) {
      const at = prayer.findIndex((r) => r.id === requestId);
      const row = prayer[at];
      if (!row || (row.authorId !== me().id && !moderatesPrayer(row))) {
        return { ok: false, message: failureMessage("delete the request", 404) };
      }
      prayer.splice(at, 1);
      for (let i = prayerComments.length - 1; i >= 0; i -= 1) {
        if (prayerComments[i].request_id === requestId) prayerComments.splice(i, 1);
      }
      return { ok: true };
    },

    async deletePrayerComment(_groupId, requestId, commentId) {
      const request = prayer.find((r) => r.id === requestId);
      const at = prayerComments.findIndex((c) => c.id === commentId && c.request_id === requestId);
      const self = me().id;
      const allowed =
        !!request && at >= 0 && (prayerComments[at].writerId === self || request.authorId === self || moderatesPrayer(request));
      if (!allowed) return { ok: false, message: failureMessage("delete the comment", 404) };
      prayerComments.splice(at, 1);
      return { ok: true };
    },

    async people(_viewer, groupId) {
      return inGroup(groupId)
        .map(listed)
        .sort((a, b) => (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? ""));
    },

    async households(_viewer, groupId) {
      const ids = new Set(inGroup(groupId).map((p) => p.family_id));
      return DEMO_HOUSEHOLDS.filter((h) => ids.has(h.id) && !deletedHouseholds.has(h.id)).map((h) => ({
        ...h,
        address_line2: null,
        photo_url: demoStoredHouseholdPhoto(h.id),
        phone_profile_id: null,
        ...householdEdits.get(h.id),
        people: peopleIn(h.id),
      }));
    },

    async ownProfile() {
      const self = me();
      return { profile: profileOf(self.id), email: emailOf(self)! };
    },

    async saveProfile(viewer, update) {
      profileEdits.set(viewer.userId, { ...profileEdits.get(viewer.userId), ...update });
      return { ok: true };
    },

    async ownHousehold(viewer, profile) {
      const own = household(profile.family_id);
      if (!own) return null;
      const people = peopleIn(own.id)
        .filter((p) => p.id !== viewer.userId)
        .map((p) => (p.noAccount ? p : { ...p, gender: profileOf(p.id).gender }))
        .map((p) => (p.noAccount || memberSignsIn(p.id) ? p : { ...p, noAccount: true, isMember: true }));
      const anniversary = anniversaries.get(own.id) ?? DEMO_ANNIVERSARIES[own.id];
      const details = {
        ...own,
        address_line2: null,
        photo_url: demoStoredHouseholdPhoto(own.id),
        phone_profile_id: null,
        anniversary_month: anniversary?.month ?? null,
        anniversary_day: anniversary?.day ?? null,
        anniversary_year: anniversary?.year ?? null,
        ...householdEdits.get(own.id),
      };
      return {
        ...details,
        phoneOwner: phoneOwner(
          details.phone_profile_id,
          viewer.userId,
          profile,
          people.map((p) => (p.noAccount ? p : { ...p, phone_mobile: profileOf(p.id).phone_mobile })),
        ),
        people,
        canEdit: profile.relationship === "primary" || profile.relationship === "spouse",
      };
    },

    async saveHousehold(_viewer, householdId, update) {
      householdEdits.set(householdId, { ...householdEdits.get(householdId), ...update });
      return { ok: true };
    },

    async eventsBetween(viewer, groupId, from, to) {
      return occurrencesBetween(
        events.filter((e) => e.group_id === groupId),
        ZONE,
        from,
        to,
        cancels.removals(viewer),
      );
    },

    async prayerBoard(viewer, groupId) {
      const requests = await this.prayerWall(viewer, groupId);
      const comments: Record<string, PrayerComment[]> = {};
      for (const { writerId, ...comment } of prayerComments) {
        const request = prayer.find((r) => r.id === comment.request_id);
        if (!request || request.group_id !== groupId || !prayerVisible(request, viewer.userId)) continue;
        const mine = writerId === viewer.userId;
        if (comment.only_asker && !mine && request.authorId !== viewer.userId) continue;
        if (prayerHidden(request, viewer)) continue;
        if (!comment.hide_name && prayerHidden({ ...request, is_anonymous: false, authorId: writerId }, viewer)) continue;
        (comments[comment.request_id] ??= []).push({
          ...comment,
          ...(comment.hide_name ? NAMELESS : named(writerId)),
          mine,
          can_delete: mine || request.authorId === viewer.userId || moderatesPrayer(request),
        });
      }
      return { requests, comments };
    },

    async addPrayerComment(_groupId, requestId, comment) {
      const self = me();
      prayerSerial += 1;
      const id = `c1000000-0000-0000-0000-${String(prayerSerial).padStart(12, "0")}`;
      const created_at = new Date().toISOString();
      prayerComments.push({
        ...comment,
        id,
        request_id: requestId,
        writerId: self.id,
        created_at,
        mine: true,
        can_delete: true,
        ...(comment.hide_name ? NAMELESS : named(self.id)),
      });
      return { ok: true, id, created_at };
    },

    // The seed church shows members the people who share one of their groups, until a church admin opens it to everyone.
    async directory(viewer, groupIds) {
      const settings = await churchSettings.churchSettings(viewer);
      const mine = new Set(groupsOf(me()).map((g) => g.id));
      // Groups joined, added or left since the seed count on both sides; people the leader's pages added have no email.
      const shares = (p: Person) => groupsOf(p).some((g) => mine.has(g.id));
      const visible = everyone().filter(
        (p) => (p.email || newMembers.includes(p)) && (settings.directoryOrgWide === true || shares(p)) && !profileOf(p.id).is_unlisted,
      );
      const visibleIds = new Set(visible.map((p) => p.id));
      const households = DEMO_HOUSEHOLDS.filter((h) => !deletedHouseholds.has(h.id) && visible.some((p) => p.family_id === h.id)).map(
        (h): DirectoryHouseholdFull => {
          const inHousehold = DEMO_PEOPLE.filter((p) => p.family_id === h.id);
          // The church admin's own people are on no seeded roster; one placed here still shows in this entry.
          const placed = churchAdmin.ownMembers().filter((id) => {
            const { family_id, is_unlisted } = profileOf(id);
            return family_id === h.id && !is_unlisted && churchAdmin.roleOf(id) !== "pending";
          });
          const shown = new Set([...visibleIds, ...placed]);
          const anniversary = anniversaries.get(h.id) ?? DEMO_ANNIVERSARIES[h.id];
          return {
            ...h,
            address_line2: null,
            photo_url: demoStoredHouseholdPhoto(h.id),
            phone_profile_id: null,
            anniversary_month: anniversary?.month ?? null,
            anniversary_day: anniversary?.day ?? null,
            anniversary_year: anniversary?.year ?? null,
            ...householdEdits.get(h.id),
            // This household's anniversary is the one the demo church shows live from its records.
            ...(h.id === DEMO_RECORDS_HOUSEHOLD && !anniversaryEdited(h.id)
              ? { anniversary_month: null, anniversary_day: null, anniversary_year: null }
              : {}),
            members: [...inHousehold.filter((p) => visibleIds.has(p.id)), ...placed.map((id) => ({ id, relationship: profileOf(id).relationship }))]
              .map((p) => ({
                id: p.id,
                ...named(p.id),
                avatar_url: photoOf(p.id),
                relationship: relationshipEdits.get(p.id) ?? p.relationship,
                is_class_member: true,
                phone_mobile: profileOf(p.id).phone_mobile,
                birth_month: profileOf(p.id).birth_month,
                birth_day: profileOf(p.id).birth_day,
                birth_year: profileOf(p.id).birth_year,
              })),
            family_members_list: peopleIn(h.id)
              .filter((p) => p.noAccount)
              .map((p) => ({
                id: p.id,
                first_name: p.first_name ?? "",
                last_name: p.last_name,
                preferred_name: p.preferred_name,
                avatar_url: null,
                relationship: (p.relationship ?? "other") as FamilyMemberRelationship,
                is_class_member: p.is_class_member ?? false,
                birth_month: p.birth_month ?? null,
                birth_day: p.birth_day ?? null,
                claimed_profile_id: null,
                graduation_year: p.graduation_year ?? null,
                listed_as_adult: false,
              })),
            people: peopleIn(h.id).filter((p) => shown.has(p.id) || p.noAccount),
          };
        },
      );
      // As hidden_group_people() returns them: by name and photo, and only through a group the two share.
      const hidden = everyone()
        .filter((p) => profileOf(p.id).is_unlisted && shares(p) && churchAdmin.roleOf(p.id) !== "pending")
        .map((p) =>
          hiddenDirectoryRow({
            id: p.id,
            ...named(p.id),
            avatar_url: photoOf(p.id),
            has_login: signsIn(p),
            group_ids: groupsOf(p).flatMap((g) => (mine.has(g.id) ? [g.id] : [])),
          }),
        );
      return {
        people: [
          ...visible
            .map(listed)
            .sort(
              (a, b) =>
                (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? ""),
            ),
          ...hidden,
        ],
        households,
        rosters: Object.fromEntries(groupIds.map((id) => [id, new Set(inGroup(id).map((p) => p.id))])),
        orgVisible: settings.directoryOrgWide === true,
        discoveryOn: settings.groups?.discoveryOn ?? false,
        orgName: "Sample Organization",
        viewerFamilyId: me().family_id || null,
      };
    },

    async directoryGroups() {
      const self = me();
      const own = new Map(groupsOf(self).map((g) => [g.id, g.leader ? ("leader" as const) : ("member" as const)]));
      return allGroups().map(
        (g): DiscoverableGroup => ({
          id: g.id,
          name: savedGroups.get(g.id)?.name ?? g.name,
          description: savedGroups.get(g.id)?.description !== undefined ? savedGroups.get(g.id)!.description! : g.description,
          member_count: inGroup(g.id).length,
          is_private: savedGroups.get(g.id)?.isPrivate ?? false,
          join_policy: policyOf(g.id),
          viewer_role: own.get(g.id) ?? null,
          request_status: joinRequests.has(`${self.id}:${g.id}`) ? "pending" : null,
          color: null,
        }),
      ).sort((a, b) => Number(!a.viewer_role) - Number(!b.viewer_role) || a.name.localeCompare(b.name));
    },

    photoLinks: async (stored) => new Map([...demoPhotoLinks(stored), ...coverPhoto.links(stored)]),

    async uploadOwnPhoto(viewer) {
      const stored = `https://demo.invalid/storage/v1/object/public/avatars/${ORG}/profiles/${viewer.userId}/avatar.jpg`;
      profileEdits.set(viewer.userId, { ...profileEdits.get(viewer.userId), avatar_url: stored });
      return { ok: true };
    },

    async removeOwnPhoto(viewer) {
      profileEdits.set(viewer.userId, { ...profileEdits.get(viewer.userId), avatar_url: null });
      return { ok: true };
    },

    // Every seeded member is already in a household.
    searchMembersToAdd: async () => [],

    // Name and phone only: the web route makes the real cards, and the simulator only shares the file.
    async groupContactsFile(groupId) {
      const group = allGroups().find((g) => g.id === groupId);
      if (!group) return { ok: false, message: failureMessage("save everyone", 404) };
      const text = (value: string) => value.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, "\\n");
      const cards = inGroup(groupId)
        .filter((p) => !profileOf(p.id).is_unlisted)
        .map(listed)
        .map((p) =>
          ["BEGIN:VCARD", "VERSION:3.0", `FN:${text(displayName(p))}`, `N:${text(p.last_name ?? "")};${text(p.first_name ?? "")};;;`]
            .concat(p.phone_mobile ? [`TEL;TYPE=CELL:${text(p.phone_mobile)}`] : [], ["END:VCARD"])
            .join("\r\n"),
        );
      const name = savedGroups.get(groupId)?.name ?? group.name;
      const fileName = `${name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "group"}-contacts.vcf`;
      return { ok: true, fileName, contents: cards.map((card) => `${card}\r\n`).join("") };
    },

    // Built from the demo's own directory read by the list the web route uses, so the simulator prints a real list.
    async contactList(viewer, groupId, groupIds, withPhotos) {
      const mine = new Set(groupsOf(me()).map((g) => g.id));
      if (!mine.has(groupId) || groupIds.length === 0 || groupIds.some((id) => !mine.has(id))) return { ok: false, failure: "failed" };
      const directory = await this.directory(viewer, groupIds);
      const onRoster = new Set(groupIds.flatMap((id) => inGroup(id).map((p) => p.id)));
      const list = buildContactList({
        people: directory.people.filter((p) => onRoster.has(p.id) && !p.hidden),
        households: directory.households,
        counts: new Map(directory.households.map((h) => [h.id, membersIn(h.id).length])),
        groups: allGroups()
          .filter((g) => groupIds.includes(g.id))
          .map((g) => savedGroups.get(g.id)?.name ?? g.name),
        churchName: directory.orgName,
        printedOn: printedDate(churchDay(new Date(), ZONE)),
      });
      const links = withPhotos
        ? demoPhotoLinks(list.entries.flatMap((e) => [e.householdPhoto, ...e.people.map((p) => p.photo)]).filter((v): v is string => !!v))
        : new Map<string, string>();
      for (const entry of list.entries) {
        entry.householdPhoto = (entry.householdPhoto && links.get(entry.householdPhoto)) || null;
        for (const person of entry.people) person.photo = (person.photo && links.get(person.photo)) || null;
      }
      return { ok: true, list };
    },

    // Hidden people included, as the web route includes them.
    async nameCards(viewer, groupId, groupIds) {
      const mine = new Set(groupsOf(me()).map((g) => g.id));
      if (!mine.has(groupId) || groupIds.length === 0 || groupIds.some((id) => !mine.has(id))) return { ok: false, failure: "failed" };
      const { people } = await this.directory(viewer, groupIds);
      const cards = buildNameCards({
        groups: allGroups()
          .filter((g) => groupIds.includes(g.id))
          .map((g) => ({ id: g.id, name: savedGroups.get(g.id)?.name ?? g.name })),
        rosters: new Map(groupIds.map((id) => [id, inGroup(id).map((p) => p.id)])),
        people,
      });
      const links = demoPhotoLinks(cards.flatMap((card) => (card.photo ? [card.photo] : [])));
      return { ok: true, cards: cards.map((card) => ({ ...card, photo: (card.photo && links.get(card.photo)) || null })) };
    },

    addMemberToHousehold: async () => ({ ok: false, message: "Couldn't add them to your household. Try again." }),

    async addHouseholdPerson(householdId, person) {
      addedPeople.push({
        householdId,
        id: `d1000000-0000-0000-0000-${String(addedPeople.length + 1).padStart(12, "0")}`,
        first_name: person.first_name,
        last_name: person.last_name,
        preferred_name: person.preferred_name,
        relationship: person.relationship,
        birth_month: person.birth_month,
        birth_day: person.birth_day,
        birth_year: person.birth_year,
        graduation_year: person.graduation_year,
        is_class_member: person.is_class_member,
        noAccount: true,
        avatar_url: null,
      });
      return { ok: true };
    },

    async removeHouseholdPerson(_viewer, _householdId, personId) {
      removedPeople.add(personId);
      return { ok: true };
    },

    async ownProfileRecords(viewer, profileId = viewer.userId) {
      if (profileId !== DEMO_RECORDS_MEMBER) return { settings: {}, values: {}, noticeDue: false };
      const { birth_month, birth_day } = person(DEMO_RECORDS_MEMBER);
      const now = profileOf(DEMO_RECORDS_MEMBER);
      const state =
        now.birth_month === birth_month && now.birth_day === birth_day && now.birth_year === null
          ? "records"
          : now.birth_month === null && now.birth_day === null
            ? "cleared"
            : "changed";
      return {
        settings: {},
        values: { birthday: { state, churchValue: { birth_month, birth_day, birth_year: null } } },
        noticeDue: viewer.userId === DEMO_RECORDS_MEMBER && !noticeSeen,
      };
    },

    async waitingJoinRequests(_viewer, groupId) {
      return me().groups.some((g) => g.id === groupId && g.leader) ? (WAITING[groupId] ?? 0) : 0;
    },

    async groupHome(viewer, groupId): Promise<GroupHomeReads> {
      const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const fixtures = HOME_FIXTURES[groupId];
      const directory = await this.directory(viewer, [groupId]);
      const wall = await this.prayerWall(viewer, groupId);
      const open = wall.filter((r) => !r.is_answered);
      const pick = open.find((r) => !r.mine && !r.i_am_praying);
      const lesson = fixtures ? (await this.lesson(viewer, groupId, fixtures.lesson))?.lesson : undefined;
      // The seed's birthdays and anniversaries are fixed dates, so Home gets one of each dated this
      // week and none of the others, which would show in some weeks only; the Directory keeps the seeded dates.
      const birthday = daysAhead(2);
      const anniversary = daysAhead(4);
      const served = fixtures ? events.find((e) => e.id === fixtures.servingOn) : undefined;
      return {
        events: rowsOf(groupId),
        removals: cancels.removals(viewer),
        rsvps: replyRows(viewer.userId),
        formEventIds: formEventIds([groupId]),
        spots: await spotsFor(viewer, events.filter((e) => e.group_id === groupId && !e.series_id)),
        lessonCount: fixtures ? 1 : 0,
        people: directory.people.map((p) =>
          p.id === fixtures?.birthday
            ? { ...p, birth_month: birthday.month, birth_day: birthday.day }
            : { ...p, birth_month: null, birth_day: null },
        ),
        households: directory.households.map((h) => ({
          ...h,
          anniversary_month: h.id === fixtures?.anniversary ? anniversary.month : null,
          anniversary_day: h.id === fixtures?.anniversary ? anniversary.day : null,
          family_members_list: h.family_members_list.map((m) => ({ ...m, birth_month: null, birth_day: null })),
        })),
        roster: inGroup(groupId).map((p) => ({
          profile_id: p.id,
          joined_at: p.id === fixtures?.joined ? hoursAgo(5) : hoursAgo(24 * 60),
        })),
        signups: served
          ? [
              {
                team_id: "7e000000-0000-0000-0000-000000000001",
                service_date: dayKey(nextDate(served.start_time), ZONE),
                teams: { name: "Greeters" },
                serving_signup_attendees: [{ profile_id: viewer.userId }],
              },
            ]
          : [],
        lessons: lesson
          ? [
              {
                id: lesson.id,
                title: lesson.title,
                video_url: lesson.video_url,
                lecture_date: daysAhead(-1).date,
                scripture_reference: null,
                created_at: hoursAgo(20),
              },
            ]
          : [],
        announcements: await this.announcements(viewer, groupId, 3),
        answeredPrayers: wall.filter((r) => r.is_answered).map((r) => ({ ...r, answered_at: hoursAgo(24) })),
        openPrayers: pick ? [pick] : [],
        hasOpenPrayer: open.length > 0,
        failed: {},
      };
    },

    async announcementCounts(_viewer, groupIds) {
      return Object.fromEntries(
        groupIds.map((id) => [id, announcements.filter((a) => a.group_id === id && published(a)).length]),
      );
    },

    async openPrayerCounts(viewer, groupIds) {
      return Object.fromEntries(
        groupIds.map((id) => [id, prayer.filter((r) => r.group_id === id && !r.is_answered && prayerVisible(r, viewer.userId) && !prayerHidden(r, viewer)).length]),
      );
    },

    async newPrayerCount(viewer, groupId) {
      const cutoff = Date.now() - NEW_WINDOW_MS;
      return prayer.filter(
        (r) =>
          r.group_id === groupId && !r.is_answered && prayerVisible(r, viewer.userId) && !prayerHidden(r, viewer) && Date.parse(r.created_at) >= cutoff,
      ).length;
    },

    discoveryOn: async (viewer) => (await churchSettings.churchSettings(viewer)).groups?.discoveryOn ?? false,

    // The seed names a household by its last name alone; a household added in setup is "<last name> Family".
    async findHouseholds(lastName) {
      const wanted = lastName.trim().toLowerCase();
      // Under the name a church admin last saved, including households they added.
      const current = [
        ...DEMO_HOUSEHOLDS.map((h) => ({ id: h.id, family_name: householdEdits.get(h.id)?.family_name ?? h.family_name })),
        ...[...addedHouseholds].map(([id, family_name]) => ({ id, family_name })),
      ];
      const matches = current
        .filter((h) => !deletedHouseholds.has(h.id))
        .map(
          (h): HouseholdMatch => ({
            id: h.id,
            family_name: h.family_name,
            members: DEMO_PEOPLE.filter((p) => p.family_id === h.id && p.email && !state.deletedAccounts.has(p.id)).map((p) => ({
              id: p.id,
              name: `${p.first_name} ${p.last_name}`,
              relationship: p.relationship,
              can_link: true,
              in_family: family.isLinked(me().id, p.id),
            })),
          }),
        )
        // By its own name, or the last name of someone it names.
        .filter(
          (h) => wanted && (h.family_name.toLowerCase() === wanted || h.members.some((m) => m.name.toLowerCase().endsWith(` ${wanted}`))),
        );
      return { ok: true, matches };
    },

    async addOwnHousehold(familyName) {
      const self = me();
      const id = `f1000000-0000-0000-0000-${String(addedHouseholds.size + 1).padStart(12, "0")}`;
      addedHouseholds.set(id, familyName);
      profileEdits.set(self.id, { ...profileEdits.get(self.id), family_id: id });
      relationshipEdits.set(self.id, "primary");
      return { ok: true, id };
    },

    async joinMayBeStored(viewer, householdId) {
      return profileEdits.get(viewer.userId)?.family_id === householdId;
    },

    async finishSetup(viewer, save) {
      const { relationship, ...profile } = save.profile;
      profileEdits.set(viewer.userId, { ...profileEdits.get(viewer.userId), ...profile });
      if (relationship) relationshipEdits.set(viewer.userId, relationship);
      for (const listed of save.people) {
        const stored = `${save.profile.family_id}:${listed.key}`;
        if (setupKeys.has(stored)) continue;
        setupKeys.add(stored);
        addedPeople.push({
          householdId: save.profile.family_id,
          id: `d1000000-0000-0000-0000-${String(addedPeople.length + 1).padStart(12, "0")}`,
          first_name: listed.first_name,
          last_name: listed.last_name,
          preferred_name: null,
          relationship: listed.relationship,
          birth_month: listed.birth_month,
          birth_day: listed.birth_day,
          noAccount: true,
          avatar_url: null,
        });
      }
      if (save.anniversary) {
        anniversaries.set(save.profile.family_id, {
          month: save.anniversary.anniversary_month,
          day: save.anniversary.anniversary_day,
          year: save.anniversary.anniversary_year,
        });
      }
      setupFinished.add(viewer.userId);
      return { ok: true, birthdayKept: false, familyFailed: family.askInSetup(viewer.userId, save.family) };
    },

    async groupRoster(_viewer, groupId) {
      const held = (of: { id: string; members: string[] }[]) => {
        const byProfile = new Map<string, Set<string>>();
        for (const { id, members } of of) {
          for (const profileId of members) byProfile.set(profileId, new Set([...(byProfile.get(profileId) ?? []), id]));
        }
        return byProfile;
      };
      const teams = DEMO_TEAMS.filter((team) => team.groupId === groupId).map((team) => ({
        ...team,
        members: team.members.filter((id) => !state.deletedAccounts.has(id)),
      }));
      const own = labels.filter((label) => label.groupId === groupId);
      return {
        teams: teams.map(({ id, name, color, icon }) => ({ id, name, color, icon })),
        labels: own.map(({ id, name, color }) => ({ id, name, color })),
        index: { teamsByProfile: held(teams), labelsByProfile: held(own) },
      };
    },

    // The demo church shows one household's anniversary live from its records, and could not read one child's grade.
    async liveDirectory(): Promise<LiveDirectory> {
      const anniversary = DEMO_ANNIVERSARIES[DEMO_RECORDS_HOUSEHOLD];
      const own = managesRecordsHousehold();
      const slot =
        hiddenLive.has("anniversary") || anniversaryEdited(DEMO_RECORDS_HOUSEHOLD)
          ? own && hiddenLive.has("anniversary")
            ? ({ state: "hidden" } as const)
            : undefined
          : ({ state: "shown", value: anniversary } as const);
      return {
        mode: "live",
        unavailable: false,
        people: {},
        households: slot ? { [DEMO_RECORDS_HOUSEHOLD]: { anniversary: slot } } : {},
        children: { [DEMO_UNAVAILABLE_GRADE]: { grade: { state: "unavailable" } } },
        canHide: { person: me().id, household: own ? DEMO_RECORDS_HOUSEHOLD : null },
      };
    },

    async setLiveHidden(field, hidden) {
      if (hidden) hiddenLive.add(field);
      else hiddenLive.delete(field);
      return { ok: true };
    },

    async ownDirectoryEntry(viewer) {
      const self = me();
      if (profileOf(self.id).is_unlisted) return { unlisted: true };
      const { households } = await this.directory(viewer, []);
      return { unlisted: false, person: listed(self), household: households.find((h) => h.id === self.family_id) ?? null };
    },

    ownHouseholdRecords: async () => null,

    async dismissRecordsNotice() {
      noticeSeen = true;
      return { ok: true };
    },

    async suggestedChildren(_viewer, householdId): Promise<SuggestedChild[]> {
      return suggestionOpen && householdId === DEMO_RECORDS_HOUSEHOLD && managesRecordsHousehold() ? [DEMO_SUGGESTED_CHILD] : [];
    },

    async addSuggestedChild(child) {
      suggestionOpen = false;
      return this.addHouseholdPerson(DEMO_RECORDS_HOUSEHOLD, {
        first_name: child.first_name,
        last_name: child.last_name,
        preferred_name: null,
        relationship: "child",
        birth_month: child.birth_month,
        birth_day: child.birth_day,
        birth_year: null,
        graduation_year: child.graduation_year,
        is_class_member: false,
      });
    },

    async dismissSuggestedChild() {
      suggestionOpen = false;
      return { ok: true };
    },

    async householdMemberProfile(_viewer, householdId, memberId) {
      return membersIn(householdId).includes(memberId) && !state.deletedAccounts.has(memberId) ? profileOf(memberId) : null;
    },

    async saveHouseholdMemberProfile(_viewer, memberId, update) {
      profileEdits.set(memberId, { ...profileEdits.get(memberId), ...update });
      return { ok: true };
    },

    async setMemberRelationship(_viewer, memberId, relationship) {
      relationshipEdits.set(memberId, relationship);
      return { ok: true };
    },

    clearClaimedBirthday: async () => ({ ok: true, kept: false }),

    async householdPersonForEdit(_viewer, householdId, personId): Promise<HouseholdPersonRow | null> {
      const found = peopleIn(householdId).find((p) => p.id === personId && p.noAccount);
      if (!found) return null;
      return {
        id: found.id,
        first_name: found.first_name ?? "",
        last_name: found.last_name,
        preferred_name: found.preferred_name,
        relationship: (found.relationship ?? "other") as FamilyMemberRelationship,
        birth_month: found.birth_month ?? null,
        birth_day: found.birth_day ?? null,
        birth_year: found.birth_year ?? null,
        graduation_year: found.graduation_year ?? null,
        is_class_member: found.is_class_member ?? false,
        claimed_profile_id: null,
        listed_as_adult: false,
        avatar_url: null,
      };
    },

    hasOpenInvite: async () => false,

    async saveHouseholdPerson(personId, edit) {
      personEdits.set(personId, edit);
      return { ok: true };
    },

    async findAGroup(viewer) {
      const { groups: saved } = await churchSettings.churchSettings(viewer);
      const discoveryOn = saved?.discoveryOn ?? false;
      const creation = creationActionFor(saved?.policy ?? "approval", viewer.role === "admin");
      return {
        discoveryOn,
        creation,
        groups: discoveryOn ? await this.directoryGroups(viewer) : [],
        pendingRequests:
          viewer.role !== "admin"
            ? groupRequests.filter((r) => r.by === viewer.userId).map(({ id, name }) => ({ id, name }))
            : [],
      };
    },

    async joinGroup(groupId) {
      const self = me();
      if (!allGroups().some((g) => g.id === groupId)) return { ok: false, message: joinErrorMessage("GJ001") };
      if (groupsOf(self).some((g) => g.id === groupId)) return { ok: false, message: joinErrorMessage("GJ003") };
      if (policyOf(groupId) === "open") {
        joins.push({ personId: self.id, groupId, leader: false });
        return { ok: true, outcome: "joined" };
      }
      joinRequests.add(`${self.id}:${groupId}`);
      return { ok: true, outcome: "requested" };
    },

    async addGroup(viewer, group, leaderId) {
      const admin = viewer.role === "admin";
      const { groups: saved } = await churchSettings.churchSettings(viewer);
      if (!admin && saved?.policy !== "open") return { ok: false, message: groupCreationErrorMessage("GC001") };
      const leader = (admin ? leaderId : null) ?? viewer.userId;
      const groupId = `c1000000-0000-0000-0000-${String(addedGroups.length).padStart(12, "0")}`;
      addedGroups.push({ id: groupId, name: group.name, description: group.description ?? "" });
      joins.push({ personId: leader, groupId, leader: true });
      return { ok: true, groupId, viewerIsLeader: leader === viewer.userId };
    },

    async requestGroup(viewer, group) {
      if (groupRequests.some((r) => r.by === viewer.userId && r.name === group.name)) {
        return { ok: false, message: "You already asked for a group with this name." };
      }
      const request = { id: `c2000000-0000-0000-0000-${String((groupRequestSerial += 1)).padStart(12, "0")}`, name: group.name };
      groupRequests.push({ ...request, by: viewer.userId });
      return { ok: true, request };
    },

    async leaderChoices(viewer) {
      if (viewer.role !== "admin") return [];
      return ACCOUNTS.filter(
        (p) => p.email && !state.deletedAccounts.has(p.id) && (p.id !== SETUP_PERSON.id || setupFinished.has(p.id)),
      )
        .map((p) => ({ id: p.id, ...named(p.id) }))
        .sort(
          (a, b) => (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? ""),
        )
        .map((p) => ({ id: p.id, name: [p.preferred_name || p.first_name, p.last_name].filter(Boolean).join(" ") }));
    },

    async groupAbout(_viewer, groupId) {
      const page = aboutPages.get(groupId);
      return {
        summary: page?.summary ?? null,
        meeting:
          (savedGroups.get(groupId)?.description !== undefined
            ? savedGroups.get(groupId)!.description
            : allGroups().find((g) => g.id === groupId)?.description) || null,
        leaders: (page?.leaders ?? []).map((leader) => ({ ...leader, person: aboutPerson(leader.profile_id) })),
      };
    },

    async aboutCandidates(_viewer, groupId) {
      return inGroup(groupId)
        .filter((p) => p.email)
        .map((p) => aboutPerson(p.id))
        .sort(
          (a, b) => (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? ""),
        );
    },

    async saveAbout(_viewer, groupId, changes) {
      if (!groupsOf(me()).some((g) => g.id === groupId && g.leader)) {
        return { ok: false, message: failureMessage("save the About page") };
      }
      const page = aboutPages.get(groupId) ?? { summary: null, leaders: [] };
      let leaders = page.leaders;
      if (changes.leaders) {
        const { added, edited, removed, order } = changes.leaders;
        const listed = new Set(leaders.map((l) => l.profile_id));
        if (edited.some((l) => !listed.has(l.profile_id))) return { ok: false, message: ENTRY_REMOVED };
        const members = new Set(inGroup(groupId).map((p) => p.id));
        if (added.some((l) => !listed.has(l.profile_id) && !members.has(l.profile_id))) {
          return { ok: false, message: NOT_A_MEMBER };
        }
        leaders = leaders
          .filter((l) => !removed.includes(l.profile_id))
          .map((l) => ({ ...l, ...edited.find((e) => e.profile_id === l.profile_id) }));
        leaders.push(...added.filter((l) => !listed.has(l.profile_id)));
        if (order) {
          const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
          leaders = [...leaders].sort((a, b) => place(a.profile_id) - place(b.profile_id));
        }
      }
      aboutPages.set(groupId, { summary: changes.summary ?? page.summary, leaders });
      return { ok: true };
    },
  };
  return backend;
}
