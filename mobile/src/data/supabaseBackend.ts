import type { SupabaseClient } from "@supabase/supabase-js";

import { createPasskeyBackend, type PasskeyDb } from "@/auth/passkeys";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, webUrl } from "@/config";
import { logError, logWarn } from "@/log";
import { attendeeLists, type AttendeePerson } from "@/shared/attendees";
import { dateState, isCancelledDate, isRemoved } from "@/shared/cancelled";
import { cancelledNotices, withoutRemoved } from "@/shared/cancelledNotices";
import { byLastName, eventRootId } from "@/shared/coHosts";
import { fetchAll } from "@/shared/fetchAll";
import { colorOrDefault } from "@/shared/groups";
import { countArgs, countRefusal, COUNTS_COLUMNS, countsFor, NO_COUNTS, type CountsRow, type HeadCountTotals } from "@/shared/headCounts";
import { moreDetailsDatabaseError } from "@/shared/moreDetailsForm";
import { shownException } from "@/shared/recurrence";
import { everyDateRow, isWaiting, repliesForDate, REPLY_COLUMNS, replyDateFilter, replyKey, replyOpen, type ReplyRow } from "@/shared/replies";
import { spotsRefusal, waitingList } from "@/shared/spots";
import { dayKey, isValidTimeZone } from "@/shared/zone";

import { memberHeaders } from "./memberHeaders";
import { aboutCandidates, groupAbout, saveAbout } from "./about";
import { ReadError, unreadParts, type Backend, type EventDetail, type WriteResult } from "./backend";
import { readAnswerDetails, readFormEventIds, saveAnswer } from "./eventDetails";
import { calendarTokenCurrent, requestCalendarToken } from "./calendarLink";
import { currentAndUpcomingEvents, lookbackStart } from "./currentEvents";
import { createSupabaseCancelledEvents, readRemovals, withCancelledSeries } from "./cancelledEvents";
import { attachCovers, createSupabaseCoverPhoto } from "./coverPhoto";
import { eventDate, hasDateToCome, isFirstDateDeleted } from "./eventDate";
import { readEventsBetween } from "./eventRange";
import { readListSpots, readSpots } from "./eventSpots";
import { readEveryDate, readEveryDateSaved, saveEveryDate } from "./everyDate";
import { createSupabaseChurchHouseholds } from "./churchAdminHouseholds";
import { createSupabaseChurchAdmin } from "./churchAdminSupabase";
import { createSupabaseChurchReports } from "./churchReports";
import { createSupabaseChurchSettings } from "./churchSettingsSupabase";
import { createSupabaseGroupSettings } from "./groupSettingsSupabase";
import { createSupabasePeople } from "./peopleSupabase";
import {
  deletePrayerComment,
  deletePrayerRequest,
  postPrayerComment,
  readPrayerBoard,
  readPrayerTeam,
  setPrayerAnswered,
} from "./prayerBoard";
import { readDirectory, readDirectoryGroups, readGroupRoster } from "./directoryReads";
import { readAnnouncementCounts, readDiscoveryOn, readGroupHome, readNewPrayerCount, readOpenPrayerCounts } from "./homeReads";
import {
  clearClaimedBirthday,
  hasOpenInvite,
  readHouseholdMemberProfile,
  readHouseholdPersonForEdit,
  saveHouseholdMemberProfile,
  saveHouseholdPerson,
  setMemberRelationship,
} from "./householdMembers";
import { saveHouseholdThroughWeb } from "./householdSave";
import { createLiveDirectory } from "./liveDirectory";
import { readOwnDirectoryEntry } from "./ownEntry";
import { readGive } from "./giving";
import { addGroup, findAGroup, joinGroup, leaderChoices, requestGroup } from "./groupFinding";
import { waitingJoinRequests } from "./joinRequests";
import { readLesson, readLessons, readSeries } from "./lessons";
import {
  addAnnouncement,
  deleteAnnouncement,
  readManagedAnnouncement,
  readUnpublishedAnnouncements,
  saveAnnouncement,
} from "./announcementWrites";
import {
  addAnnouncementComment,
  deleteAnnouncementComment,
  readAnnouncementResponses,
  saveAnnouncementComment,
  setAnnouncementReaction,
} from "./announcementResponses";
import { deleteOwnAccount, deletionReview, exportOwnData, noticeChoices, saveNoticeChoice, sendFeedback } from "./accountWrites";
import { addHouseholdPerson, addMemberToHousehold, removeHouseholdPerson, searchMembersToAdd } from "./householdWrites";
import { createSupabaseAttendeeList } from "./attendeeList";
import { contactList } from "./contactList";
import { nameCards } from "./nameCards";
import { groupContactsFile } from "./groupContacts";
import { removeOwnPhoto, signStoredPhotos, uploadOwnPhoto } from "./photos";
import {
  decideSuggestedChild,
  dismissRecordsNotice,
  ownHouseholdRecords,
  ownProfileRecords,
  readSuggestedChildren,
} from "./profileRecords";
import { readServingHome, readServingTeam, readServingTeams, servingOffered } from "./servingReads";
import { servingAssign, servingCancel, servingChange, servingSignUp } from "./servingWrites";
import { readEmailReach, readTeamNote, readPermissionTeamIds, readPrayerTeamId, readServingStats, readTeamChat, readTeamRequests, readTeamRequestsOpen, readTeamRoster, readTeamSettings, readTeamsAdmin } from "./servingTeamReads";
import { createSupabaseTeamPage } from "./teamPage";
import { answerRequest, askToJoin, cancelRequest, setTeamRequests, deleteTeam, emailTeam, moveTeam, saveLinkMode, saveTeam, saveTeamSettings, setTeamChat, setTeamLead, setTeamMember } from "./servingTeamWrites";
import { createSupabaseSupper } from "./supperWrites";
import { createSupabaseSupperLeader } from "./supperLeaderWrites";
import { createSupabaseAnswerNotices } from "./answerNotices";
import { createSupabaseHostMessages } from "./hostMessages";
import { createSupabaseEventItems } from "./eventItems";
import { createSupabaseEventHosts, readEventAccess, readEventHosts, type EventAccess } from "./eventHosts";
import { createSupabaseEventLocations } from "./eventLocations";
import { createSupabaseGettingThere } from "./gettingThere";
import { createSupabaseEventTell } from "./eventTell";
import { createSupabaseEventWrites } from "./eventWrites";
import { createSupabaseFundWrites } from "./fundWrites";
import { createSupabaseLessonWrites } from "./lessonWrites";
import { createSupabaseLinks } from "./links";
import { createSupabaseMemberAccounts } from "./memberAccounts";
import { createPhonePasskeys, createSupabaseMessages } from "./messages/supabase";
import { createNativeSafety } from "./messages/safetyNative";
import { createSupabaseContentReports } from "./contentReports";
import { createSupabaseRoleChanges } from "./roleChanges";
import { createSupabaseWebSignIn } from "@/auth/webSignIn";
import { PROFILE_COLUMNS } from "./profileColumns";
import { addOwnHousehold, findHouseholds, finishSetup, joinMayBeStored } from "./setupWrites";
import type {
  Announcement,
  DirectoryHousehold,
  DirectoryPerson,
  Event,
  Gender,
  GroupMembership,
  HouseholdPerson,
  OwnHousehold,
  OwnProfile,
  PrayerWallRow,
  ReplySummary,
  UserRole,
  Viewer,
} from "./types";

const DEFAULT_ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_PAGE = 500;

const EVENT_COLUMNS =
  "id, group_id, title, description, location, start_time, end_time, calendar_id, is_rsvp_enabled, show_attendee_list, recurrence_frequency, recurrence_interval, recurrence_end_mode, recurrence_count, recurrence_until, series_id, series_occurrence_date, series_home_date, is_cancelled, date_cancelled_at, cancel_placeholder, cancel_hidden, event_cancelled_at, event_cancel_shown_until, meeting_url, meeting_id, meeting_passcode, meeting_show_on_dashboard, meeting_lead_minutes, reminder_days_before, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, chat_enabled, spot_limit, reply_by, cover_photo_url, cover_photo_shape, cover_photo_description";

const ANNOUNCEMENT_COLUMNS = "id, group_id, title, content, published_at, created_at";

const DIRECTORY_COLUMNS =
  "id, first_name, last_name, preferred_name, suffix, relationship, family_id, email, phone_mobile, phone_home, phone_work, address_line1, address_line2, city, state, postal_code, birth_month, birth_day, birth_year, occupation, employer, avatar_url, bio, gender, groups, phonetic_first_name, phonetic_last_name, work_email, website_url, website_kind, social_profiles, has_login";

const HOUSEHOLD_COLUMNS =
  "id, family_name, phone_home, phone_profile_id, address_line1, address_line2, city, state, postal_code, photo_url";

// The household page edits the anniversary; the directory reads its own from families_directory_full.
const OWN_HOUSEHOLD_COLUMNS = `${HOUSEHOLD_COLUMNS}, anniversary_month, anniversary_day, anniversary_year`;

const MEMBER_ROLES: readonly UserRole[] = ["member", "admin"];

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

const SAVE_FAILED = "Couldn't save. Check your connection and try again.";

type JsonPerson = {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
  relationship?: string | null;
  gender?: Gender | null;
  phone_mobile?: string | null;
  birth_month?: number | null;
  birth_day?: number | null;
  birth_year?: number | null;
  graduation_year?: number | null;
  is_class_member?: boolean;
  claimed_profile_id?: string | null;
  avatar_url?: string | null;
};

export function phoneOwner(
  ownerId: string | null,
  viewerId: string,
  self: OwnProfile,
  others: { id: string; first_name: string | null; preferred_name: string | null; phone_mobile?: string | null }[],
): OwnHousehold["phoneOwner"] {
  if (!ownerId) return null;
  if (ownerId === viewerId) return { label: "Your mobile", phone_mobile: self.phone_mobile };
  const owner = others.find((p) => p.id === ownerId);
  return {
    label: `${owner?.preferred_name || owner?.first_name || "Spouse"}’s mobile`,
    phone_mobile: owner?.phone_mobile ?? null,
  };
}

export function householdPeople(members: unknown, others: unknown): HouseholdPerson[] {
  const list = (value: unknown): JsonPerson[] => (Array.isArray(value) ? (value as JsonPerson[]) : []);
  const person = (p: JsonPerson, noAccount: boolean): HouseholdPerson => ({
    id: p.id ?? "",
    first_name: p.first_name ?? null,
    last_name: p.last_name ?? null,
    preferred_name: p.preferred_name ?? null,
    relationship: p.relationship ?? null,
    phone_mobile: p.phone_mobile ?? null,
    birth_month: p.birth_month ?? null,
    birth_day: p.birth_day ?? null,
    birth_year: p.birth_year ?? null,
    graduation_year: p.graduation_year ?? null,
    is_class_member: p.is_class_member ?? false,
    noAccount,
    avatar_url: p.avatar_url ?? null,
    // A listed person has no gender to carry.
    ...(!noAccount && p.gender ? { gender: p.gender } : {}),
  });
  return [
    ...list(members).map((p) => person(p, false)),
    // A listed person who has since made an account appears among the members instead.
    ...list(others)
      .filter((p) => !p.claimed_profile_id)
      .map((p) => person(p, true)),
  ];
}

async function postedId(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    const id = body && typeof body === "object" ? (body as { id?: unknown }).id : null;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

export function createSupabaseBackend(client: SupabaseClient): Backend {
  const live = createLiveDirectory(client);

  async function groupMemberIds(viewer: Viewer, groupId: string): Promise<string[]> {
    const { data, error } = await client
      .from("group_members")
      .select("profile_id")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId);
    if (error) fail("Group roster read failed", error, "/g/[groupId]/directory", "group_members");
    return (data ?? []).map((row) => row.profile_id as string);
  }

  async function replySummary(viewer: Viewer, groupId: string, event: Event, isHost: boolean, answersEveryDate: boolean): Promise<ReplySummary> {
    const route = "/g/[groupId]/calendar/[id]";
    const key = replyKey(event, viewer.timeZone);
    const open = replyOpen(new Date(), event.start_time, event.end_time);
    const namesHidden = !isHost && !event.show_attendee_list;
    const asks = event.ask_head_counts;
    const [replyRead, offeredRead, membersRead, countsRead, totalsRead, ownSetsRead, hostSetsRead, details, spots, every] = await Promise.all([
      fetchAll((from, to) =>
        client
          .from("rsvps")
          .select(REPLY_COLUMNS)
          .eq("org_id", viewer.orgId)
          .or(replyDateFilter(key))
          .order("id")
          .range(from, to),
      ),
      open ? client.rpc("my_household_profile_ids", { _group_id: groupId }) : { data: [], error: null },
      // Names hidden members too, which their profiles don't to the rest of the group.
      fetchAll((from, to) => client.rpc("event_group_people", { _event_id: event.id }).order("id").range(from, to)),
      namesHidden
        ? client.rpc("event_reply_counts", { _event_id: key.eventId, _date: key.date }).maybeSingle()
        : { data: null, error: null },
      asks
        ? client.rpc("event_head_count_totals", { _event_id: key.eventId, _occurrence_date: key.date })
        : { data: [], error: null },
      asks
        ? client
            .from("event_answer_counts")
            .select(COUNTS_COLUMNS)
            .eq("org_id", viewer.orgId)
            .eq("event_id", key.eventId)
            .eq("occurrence_date", key.date)
        : { data: [], error: null },
      // The rows above are the viewer's own household's only, for a host too.
      asks && isHost
        ? fetchAll((from, to) =>
            client
              .rpc("event_attendee_counts", { _event_id: key.eventId, _occurrence_date: key.date })
              .order("family_id")
              .order("profile_id")
              .range(from, to),
          )
        : { data: [], error: null },
      readAnswerDetails(client, viewer, event, key, { isHost, open }),
      readSpots(client, [{ ...event, id: key.eventId }], route, { from: key.date, to: key.date, isHost }),
      open && answersEveryDate ? readEveryDateSaved(client, viewer, event) : null,
    ]);
    if (replyRead.error) fail("Event replies read failed", replyRead.error, route, "rsvps");
    if (offeredRead.error) fail("Household reply list read failed", offeredRead.error, route, "my_household_profile_ids");
    if (membersRead.error) fail("Event reply names read failed", membersRead.error, route, "event_group_people");
    if (countsRead.error) fail("Event reply counts read failed", countsRead.error, route, "event_reply_counts");
    if (totalsRead.error) fail("Event head count read failed", totalsRead.error, route, "event_head_count_totals");
    if (ownSetsRead.error) fail("Event answer counts read failed", ownSetsRead.error, route, "event_answer_counts");
    if (hostSetsRead.error) fail("Event attendee counts read failed", hostSetsRead.error, route, "event_attendee_counts");
    const forDate = repliesForDate((replyRead.data ?? []) as ReplyRow[], key);
    const members = (membersRead.data ?? []) as AttendeePerson[];
    const byId = new Map(members.map((person) => [person.id, person]));

    // Someone who answered and has left the group since is named only to a viewer who can read their profile.
    const wrote = [...(details?.host?.notes ?? []), ...(details?.host?.shortAnswers ?? [])].map((row) => row.profile_id);
    const leftIds = namesHidden ? [] : [...new Set([...forDate.keys(), ...wrote])].filter((id) => !byId.has(id));
    let left: AttendeePerson[] = [];
    if (leftIds.length > 0) {
      const { data, error } = await client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, avatar_url, family_id, is_unlisted")
        .eq("org_id", viewer.orgId)
        .in("id", leftIds);
      if (error) fail("Event reply names read failed", error, route, "profiles");
      left = ((data ?? []) as (AttendeePerson & { is_unlisted: boolean })[]).map(({ is_unlisted, ...person }) => ({
        ...person,
        family_id: is_unlisted ? null : person.family_id,
      }));
    }

    // From their own profiles: event_group_people() leaves out a hidden person's household, the viewer's own included.
    const householdIds = (offeredRead.data ?? []) as string[];
    let kin: { id: string; family_id: string | null; relationship: ReplySummary["household"][number]["relationship"] }[] = [];
    if (asks) {
      const { data, error } = await client
        .from("profiles")
        .select("id, family_id, relationship")
        .eq("org_id", viewer.orgId)
        .in("id", [...new Set([viewer.userId, ...householdIds])]);
      if (error) fail("Household read failed", error, route, "profiles");
      kin = data ?? [];
    }
    const kinOf = new Map(kin.map((person) => [person.id, person]));

    // With a limit, only a date's own row says whether a person has a spot.
    const everyStatuses = every && event.spot_limit == null ? every.statuses : {};
    const answers = repliesForDate(
      [
        ...forDate.values(),
        ...householdIds.flatMap((id) => {
          const status = everyStatuses[id];
          return status ? [everyDateRow(key.eventId, id, status)] : [];
        }),
      ],
      key,
    );

    const lists = attendeeLists(answers, members, left);
    // Going by an every-date answer on a date with no rows yet, which the database's counts leave out.
    const unfilledGoing = [...answers].filter(([id, row]) => row.status === "yes" && !forDate.has(id)).length;
    const sets = (hostSetsRead.data ?? []) as CountsRow[];
    const waiting = namesHidden
      ? { size: spots.spots?.[0]?.waiting ?? 0, entries: [] }
      : waitingList(forDate, [...members, ...left].sort(byLastName), sets);
    const counts = countsRead.data as { going: number; maybe: number } | null;
    return {
      going: namesHidden ? (counts?.going ?? 0) + unfilledGoing : lists.going.count,
      maybe: namesHidden ? (counts?.maybe ?? 0) : lists.maybe.count,
      goingNames: namesHidden ? [] : lists.going.people,
      maybeNames: namesHidden ? [] : lists.maybe.people,
      namesHidden,
      host: isHost
        ? {
            no: lists.no.count,
            noReply: lists.noReply.count,
            noNames: lists.no.people,
            noReplyNames: lists.noReply.people,
          }
        : null,
      mine: answers.get(viewer.userId)?.status ?? null,
      fromSeriesIds: householdIds.filter((id) => answers.get(id)?.from_series),
      ...(every
        ? {
            everyDate: {
              statuses: every.statuses,
              counts: countsFor(every.counts, viewer.userId, kinOf.get(viewer.userId)?.family_id ?? null) ?? NO_COUNTS,
              details: every.details,
              prefill: every.prefill,
            },
          }
        : {}),
      spots,
      waitingIds: [...new Set([viewer.userId, ...householdIds])].filter((id) => isWaiting(forDate.get(id))),
      waiting,
      household: householdIds.map((id) => {
        const person = byId.get(id);
        return {
          id,
          first_name: person?.first_name ?? null,
          last_name: person?.last_name ?? null,
          preferred_name: person?.preferred_name ?? null,
          suffix: person?.suffix ?? null,
          avatar_url: person?.avatar_url ?? null,
          family_id: person?.family_id ?? null,
          ...(asks ? { relationship: kinOf.get(id)?.relationship } : {}),
          status: answers.get(id)?.status ?? null,
        };
      }),
      ...(details
        ? { details: { ...details, writers: [...members, ...left].filter((person) => wrote.includes(person.id)) } }
        : {}),
      ...(asks
        ? {
            headCounts: {
              totals: ((totalsRead.data ?? []) as HeadCountTotals[])[0] ?? null,
              own: countsFor((ownSetsRead.data ?? []) as CountsRow[], viewer.userId, kinOf.get(viewer.userId)?.family_id ?? null) ?? NO_COUNTS,
              sets,
            },
          }
        : {}),
    };
  }

  /** Every row that can put a date from the lookback to a year ahead, with what the member removed. */
  async function upcomingRows(viewer: Viewer, groupId: string, endedGraceMs?: number) {
    const now = new Date();
    const recentFrom = lookbackStart(now, endedGraceMs).toISOString();
    const yearAhead = new Date(now.getTime() + 365 * DAY_MS);
    // Older rows are read apart so a long history can't push upcoming dates past the row limit:
    // live series anchors, and edited dates whose series date is still ahead. One moved more than a year
    // ahead is read here too, since its row takes the series date off. A series that ended
    // by count still matches, so the older read pages until it runs out rather than stopping at a limit.
    const readOlder = async (): Promise<{ data: Event[]; error: unknown }> => {
      const rows: Event[] = [];
      for (let from = 0; ; from += READ_PAGE) {
        const { data, error } = await client
          .from("events")
          .select(EVENT_COLUMNS)
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .or(`start_time.lt.${recentFrom},start_time.gt.${yearAhead.toISOString()}`)
          .or(
            `and(series_id.is.null,recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${recentFrom})),series_occurrence_date.gte.${recentFrom}`,
          )
          .order("start_time")
          .order("id")
          .range(from, from + READ_PAGE - 1);
        if (error) return { data: rows, error };
        rows.push(...((data ?? []) as Event[]));
        if (!data || data.length < READ_PAGE) return { data: rows, error: null };
      }
    };
    const readRecent = async (): Promise<{ data: Event[]; error: unknown }> => {
      const rows: Event[] = [];
      for (let from = 0; ; from += READ_PAGE) {
        const { data, error } = await client
          .from("events")
          .select(EVENT_COLUMNS)
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .gte("start_time", recentFrom)
          .lte("start_time", yearAhead.toISOString())
          .order("start_time")
          .order("id")
          .range(from, from + READ_PAGE - 1);
        if (error) return { data: rows, error };
        rows.push(...((data ?? []) as Event[]));
        if (!data || data.length < READ_PAGE) return { data: rows, error: null };
      }
    };
    const [recent, older, removals] = await Promise.all([readRecent(), readOlder(), readRemovals(client, viewer)]);
    const error = recent.error ?? older.error;
    if (error) fail("Events read failed", error, "/g/[groupId]/calendar", "events");
    const held = await withCancelledSeries(client, EVENT_COLUMNS, viewer, groupId, [...older.data, ...recent.data]);
    const rows = await attachCovers(client, viewer, groupId, held);
    return { rows, removals, now, yearAhead };
  }

  // A failed reply read still shows the event, which a reminder tap opens.
  async function repliesOrUnavailable(
    viewer: Viewer,
    groupId: string,
    event: Event,
    access: Promise<EventAccess>,
    answersEveryDate: boolean,
  ): Promise<EventDetail["replies"]> {
    if (!event.is_rsvp_enabled) return null;
    try {
      return await replySummary(viewer, groupId, event, (await access).canEdit, answersEveryDate);
    } catch (error) {
      if (error instanceof ReadError) return "unavailable";
      throw error;
    }
  }

  // Hosts that can't be read, or a check that fails, still show the event too.
  async function hostsOrUnavailable(viewer: Viewer, groupId: string, event: Event): Promise<EventDetail["hosts"]> {
    try {
      return await readEventHosts(client, viewer, groupId, eventRootId(event));
    } catch (error) {
      if (error instanceof ReadError) return "unavailable";
      throw error;
    }
  }

  async function accessOrNone(event: Event): Promise<EventAccess & { failed?: true }> {
    try {
      return await readEventAccess(client, event.id);
    } catch (error) {
      // A refusal is an answer: they may do nothing here.
      if (error instanceof ReadError) return { canEdit: false, canDelete: false, ...(error.refused ? {} : { failed: true }) };
      throw error;
    }
  }

  const passkeys = createPhonePasskeys(client);
  const messages = createSupabaseMessages(client, passkeys);

  return {
    auth: client.auth,
    passkeys: createPasskeyBackend(client as unknown as PasskeyDb, passkeys, messages, { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY }),

    async viewer() {
      const { data: auth, error: sessionError } = await client.auth.getSession();
      if (sessionError) fail("Session read failed", sessionError, "/", "auth_session");
      const userId = auth.session?.user.id;
      if (!userId) return null;
      const { data: profile, error } = await client
        .from("profiles")
        .select("org_id, role, setup_completed, first_name, preferred_name, last_name, suffix, avatar_url")
        .eq("id", userId)
        .maybeSingle();
      if (error) fail("Viewer profile read failed", error, "/", "profiles");
      if (!profile) return null;
      const { data: org, error: orgError } = await client
        .from("organizations")
        .select("name, timezone")
        .eq("id", profile.org_id)
        .maybeSingle();
      if (orgError) fail("Church read failed", orgError, "/", "organizations");
      const role = MEMBER_ROLES.includes(profile.role) ? (profile.role as UserRole) : "pending";
      const zone = org?.timezone && isValidTimeZone(org.timezone) ? org.timezone : DEFAULT_ZONE;
      return {
        userId,
        orgId: profile.org_id,
        role,
        setupCompleted: profile.setup_completed === true,
        firstName: profile.first_name,
        preferredName: profile.preferred_name,
        lastName: profile.last_name,
        suffix: profile.suffix,
        timeZone: zone,
        churchName: org?.name ?? null,
        avatarUrl: profile.avatar_url,
      };
    },

    async memberships(viewer) {
      const { data, error } = await client
        .from("group_members")
        .select("group_id, role, joined_at, groups(name)")
        .eq("profile_id", viewer.userId)
        .eq("org_id", viewer.orgId)
        .order("joined_at")
        .order("group_id");
      if (error) fail("Group memberships read failed", error, "/", "group_members");
      const rows = (data ?? []) as unknown as {
        group_id: string;
        role: string;
        groups: { name: string } | null;
      }[];
      const ids = rows.map((row) => row.group_id);
      const colors = new Map<string, string | null>();
      if (ids.length > 0) {
        const { data: calendars, error: calendarError } = await client
          .from("event_calendars")
          .select("group_id, color")
          .eq("org_id", viewer.orgId)
          .in("group_id", ids)
          .order("created_at")
          .order("id");
        // A colour is decoration; without it every group shows the default.
        if (calendarError) logWarn("Group colours read failed", calendarError, { route: "/", step: "event_calendars" });
        for (const calendar of calendars ?? []) {
          if (!colors.has(calendar.group_id)) colors.set(calendar.group_id, calendar.color);
        }
      }
      const permissions = new Map<string, string[]>();
      if (ids.length > 0) {
        const { data: granted, error: permissionError } = await client.rpc("my_group_permissions", {
          _org_id: viewer.orgId,
        });
        // Without them a member who isn't a leader is offered fewer rows, never more.
        if (permissionError) logWarn("Group permissions read failed", permissionError, { route: "/", step: "my_group_permissions" });
        for (const { group_id, permission } of (granted ?? []) as { group_id: string; permission: string }[]) {
          permissions.set(group_id, [...(permissions.get(group_id) ?? []), permission]);
        }
      }
      return rows.map(
        (row): GroupMembership => ({
          groupId: row.group_id,
          name: row.groups?.name ?? "",
          isLeader: row.role === "leader",
          permissions: permissions.get(row.group_id) ?? [],
          color: colorOrDefault(colors.get(row.group_id)),
        }),
      );
    },

    async announcements(viewer, groupId, limit) {
      let query = client
        .from("announcements")
        .select(ANNOUNCEMENT_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("is_published", true)
        .lte("published_at", new Date().toISOString())
        .order("published_at", { ascending: false });
      if (limit) query = query.limit(limit);
      const { data, error } = await query;
      if (error) fail("Announcements read failed", error, "/g/[groupId]/announcements", "announcements");
      return (data ?? []) as Announcement[];
    },

    async announcement(viewer, groupId, id) {
      const { data, error } = await client
        .from("announcements")
        .select(ANNOUNCEMENT_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .eq("id", id)
        .eq("is_published", true)
        .lte("published_at", new Date().toISOString())
        .maybeSingle();
      if (error) fail("Announcement read failed", error, "/g/[groupId]/announcements/[id]", "announcements");
      return (data as Announcement | null) ?? null;
    },

    async upcomingEvents(viewer, groupId, endedGraceMs) {
      const { rows, removals, now, yearAhead } = await upcomingRows(viewer, groupId, endedGraceMs);
      const dates = currentAndUpcomingEvents(rows, viewer.timeZone, now, yearAhead, endedGraceMs, { cancelled: true });
      return withoutRemoved(dates, removals, viewer.timeZone);
    },

    async homeDates(viewer, groupId, endedGraceMs) {
      const { rows, removals, now, yearAhead } = await upcomingRows(viewer, groupId, endedGraceMs);
      return {
        events: currentAndUpcomingEvents(rows, viewer.timeZone, now, yearAhead, endedGraceMs),
        notices: cancelledNotices(rows, removals, { now, timeZone: viewer.timeZone }),
      };
    },

    async event(viewer, groupId, eventId, occurrence): Promise<EventDetail | null> {
      const route = "/g/[groupId]/calendar/[id]";
      const now = new Date();
      const zone = viewer.timeZone;
      const readRow = async (id: string, what: string): Promise<Event | null> => {
        const { data, error } = await client
          .from("events")
          .select(EVENT_COLUMNS)
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .eq("id", id)
          .maybeSingle();
        if (error) fail(what, error, route, "events");
        return (data as Event | null) ?? null;
      };
      const asked = await readRow(eventId, "Event read failed");
      if (!asked || dateState(asked, asked.start_time) === "deleted") return null;
      const root = asked.series_id ? await readRow(asked.series_id, "Event series read failed") : asked;
      let edited: Event[] = [];
      if (root?.recurrence_frequency) {
        const { data, error } = await client.from("events").select(EVENT_COLUMNS).eq("org_id", viewer.orgId).eq("series_id", root.id);
        if (error) fail("Edited event dates read failed", error, route, "events");
        edited = (data ?? []) as Event[];
      }
      const picked =
        asked.series_id && root
          ? shownException(asked, root)
          : asked.recurrence_frequency
            ? eventDate(asked, edited, occurrence, zone, now)
            : asked;
      if (!picked) return null;
      let event = picked;
      // Every date is answered for the series, so the series must ask for RSVPs too, and be on.
      const answersEveryDate = !!root?.recurrence_frequency && root.is_rsvp_enabled && !root.event_cancelled_at;
      if (event.series_id && root) {
        // A date edited on its own keeps its series' meeting details, whether the group sees who's coming and what
        // its answers are asked for, and shows its series' cover photo.
        event = {
          ...event,
          meeting_url: root.meeting_url,
          meeting_id: root.meeting_id,
          meeting_passcode: root.meeting_passcode,
          meeting_show_on_dashboard: root.meeting_show_on_dashboard,
          meeting_lead_minutes: root.meeting_lead_minutes,
          show_attendee_list: root.show_attendee_list,
          ask_head_counts: root.ask_head_counts,
          allow_others: root.allow_others,
          others_limit: root.others_limit,
          ask_childcare: root.ask_childcare,
          ask_food_needs: root.ask_food_needs,
          spot_limit: root.spot_limit,
          reply_by: root.reply_by,
          cover_photo_url: root.cover_photo_url,
          cover_photo_shape: root.cover_photo_shape,
          cover_photo_description: root.cover_photo_description,
        };
      }
      const state = dateState(event, event.start_time);
      const removals = isCancelledDate(state) ? readRemovals(client, viewer) : [];

      const { data: group, error: groupError } = await client
        .from("groups")
        .select("name")
        .eq("org_id", viewer.orgId)
        .eq("id", groupId)
        .maybeSingle();
      // The group name is only the event's label; the event still shows without it.
      if (groupError) logWarn("Group name read failed", groupError, { route, step: "groups" });
      const accessRead = accessOrNone(event);
      const [replies, hosts, { access, failed: accessFailed }, removed] = await Promise.all([
        repliesOrUnavailable(viewer, groupId, event, accessRead, answersEveryDate),
        hostsOrUnavailable(viewer, groupId, event),
        accessRead.then(({ failed, ...access }) => ({ access, failed })),
        removals,
      ]);
      return {
        event,
        groupName: group?.name ?? "",
        replies,
        hosts,
        access,
        hasDateToCome: hasDateToCome(root ?? event, edited, zone, now),
        removed: isRemoved(removed, replyKey(event, zone), state),
        ...(picked === asked && isFirstDateDeleted(asked, edited, zone) ? { isDateGone: true } : {}),
        ...unreadParts([groupError, "groupName"], [accessFailed, "access"]),
      };
    },

    async setReply(viewer, event, status): Promise<WriteResult> {
      const key = replyKey(event, viewer.timeZone);
      const { error } = await client.rpc("rsvp_set", {
        _event_id: key.eventId,
        _occurrence_date: key.date,
        ...(status ? { _status: status } : {}),
      });
      if (!error) return { ok: true };
      logError("Event reply failed", error, { route: "/g/[groupId]/calendar/[id]", ids: { event: key.eventId } });
      return { ok: false, message: spotsRefusal(error.code, error.details) ?? "Couldn't save your reply. Try again." };
    },

    async setHouseholdReply(viewer, event, profileIds, status, counts): Promise<WriteResult> {
      const key = replyKey(event, viewer.timeZone);
      const { error } = await client.rpc("rsvp_set_for", {
        _event_id: key.eventId,
        _occurrence_date: key.date,
        _profile_ids: profileIds,
        ...(status ? { _status: status } : {}),
        ...(status === "yes" && counts ? countArgs(counts, event) : {}),
      });
      if (!error) return { ok: true };
      logError("Household event reply failed", error, { route: "/g/[groupId]/calendar/[id]", ids: { event: key.eventId } });
      return { ok: false, message: countRefusal(error.code, event) ?? spotsRefusal(error.code, error.details) ?? "Couldn't save your reply. Try again." };
    },

    saveAnswer: (viewer, event, profileIds, status, form) => saveAnswer(client, viewer, event, profileIds, status, form),

    setEveryDate: (_viewer, event, profileIds, status, form) => saveEveryDate(client, event, profileIds, status, form),

    everyDateAnswers: (viewer, dates) => readEveryDate(client, viewer, dates),

    formEventIds: (_viewer, groupIds) => readFormEventIds(client, groupIds),

    listSpots: (viewer, dates) => readListSpots(client, viewer, dates),

    async ownReplies(viewer) {
      const rows: ReplyRow[] = [];
      // The List shows nothing older than the lookback, so older replies are never read. One cutoff for
      // every page, so a date passing between pages can't shift a reply past the next offset.
      const since = dayKey(lookbackStart(new Date()).toISOString(), viewer.timeZone);
      for (let from = 0; ; from += READ_PAGE) {
        const { data, error } = await client
          .from("rsvps")
          .select(REPLY_COLUMNS)
          .eq("org_id", viewer.orgId)
          .eq("user_id", viewer.userId)
          .gte("occurrence_date", since)
          .order("event_id")
          .order("id")
          .range(from, from + READ_PAGE - 1);
        if (error) fail("Own event replies read failed", error, "/g/[groupId]/calendar", "rsvps");
        rows.push(...((data ?? []) as ReplyRow[]));
        if (!data || data.length < READ_PAGE) return rows;
      }
    },

    calendarLinkToken: () => requestCalendarToken(client),

    calendarLinkTokenCurrent: (viewer, token) => calendarTokenCurrent(client, viewer, token),

    async prayerWall(_viewer, groupId) {
      return (await readPrayerBoard(client, groupId)).requests;
    },

    async setPraying(viewer, request: PrayerWallRow, praying): Promise<WriteResult> {
      const { error } = praying
        ? await client
            .from("prayer_responses")
            .insert({ request_id: request.id, profile_id: viewer.userId, group_id: request.group_id })
        : await client
            .from("prayer_responses")
            .delete()
            .eq("org_id", viewer.orgId)
            .eq("request_id", request.id)
            .eq("group_id", request.group_id)
            .eq("profile_id", viewer.userId);
      // Already praying (a second tap that raced the first) is the state asked for.
      if (!error || error.code === "23505") return { ok: true };
      logError("Prayer response failed", error, { route: "/g/[groupId]/prayer", ids: { request: request.id } });
      return { ok: false, message: SAVE_FAILED };
    },

    async addPrayerRequest(groupId, body, anonymous, shareWith = "group"): Promise<WriteResult> {
      // Requests are stored encrypted with a key only the web app holds, so they are posted through it.
      const route = "/g/[groupId]/prayer/requests";
      try {
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        const token = data.session?.access_token;
        if (!token) return { ok: false, message: "Sign in again to post your request." };
        const response = await fetch(webUrl(`/g/${groupId}/prayer/requests`), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...memberHeaders(token) },
          body: JSON.stringify({ body, is_anonymous: anonymous && shareWith !== "prayer_team", share_with: shareWith }),
        });
        // A request the web app does not accept as signed in is redirected to its sign-in page, which fetch
        // follows to a 200; only the posted request's id proves the post.
        if (response.ok && (await postedId(response))) return { ok: true };
        logError("Prayer request post refused", { status: response.status }, { route });
      } catch (error) {
        logError("Prayer request post failed", error, { route });
      }
      return { ok: false, message: "Couldn't post your request. Try again, or post it on the web." };
    },

    async people(viewer, groupId) {
      const ids = await groupMemberIds(viewer, groupId);
      if (ids.length === 0) return [];
      const { data, error } = await client
        .from("profiles_directory")
        .select(DIRECTORY_COLUMNS)
        .eq("org_id", viewer.orgId)
        .in("id", ids)
        .order("last_name")
        .order("first_name");
      if (error) fail("Directory read failed", error, "/g/[groupId]/directory", "profiles_directory");
      return ((data ?? []) as DirectoryPerson[]).map((person) => ({
        ...person,
        groups: Array.isArray(person.groups) ? person.groups : [],
      }));
    },

    async households(viewer, groupId) {
      const ids = new Set(await groupMemberIds(viewer, groupId));
      // The group filter runs on members after the read, so every household in the org is paged in
      // rather than letting the row limit drop some.
      const data: unknown[] = [];
      for (let from = 0; ; from += READ_PAGE) {
        const { data: page, error } = await client
          .from("families_directory_full")
          .select(`${HOUSEHOLD_COLUMNS}, members, family_members_list`)
          .eq("org_id", viewer.orgId)
          .order("family_name")
          .order("id")
          .range(from, from + READ_PAGE - 1);
        if (error) fail("Households read failed", error, "/g/[groupId]/directory", "families_directory_full");
        data.push(...(page ?? []));
        if (!page || page.length < READ_PAGE) break;
      }
      return (data as (Omit<DirectoryHousehold, "people"> & { members: unknown; family_members_list: unknown })[])
        .map(({ members, family_members_list, ...household }) => ({
          ...household,
          people: householdPeople(members, family_members_list),
        }))
        .filter((household) => household.people.some((p) => !p.noAccount && ids.has(p.id)));
    },

    async ownProfile(viewer) {
      const route = "/profile";
      const { data, error } = await client
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", viewer.userId)
        .maybeSingle();
      if (error) fail("Own profile read failed", error, route, "profiles");
      if (!data) return null;
      const { data: email, error: emailError } = await client.rpc("get_own_email");
      if (emailError) fail("Own email read failed", emailError, route, "get_own_email");
      return { profile: data as unknown as OwnProfile, email: typeof email === "string" ? email : null };
    },

    async saveProfile(viewer, update): Promise<WriteResult> {
      const { data, error } = await client.from("profiles").update(update).eq("id", viewer.userId).select("id");
      // A refused update matches no rows and reports no error.
      if (!error && data && data.length > 0) return { ok: true };
      logError("Profile save failed", error ?? { code: "no_rows" }, { route: "/profile/edit" });
      const refused = moreDetailsDatabaseError(error);
      if (refused) return { ok: false, message: Object.values(refused)[0], fields: refused };
      return { ok: false, message: SAVE_FAILED };
    },

    async ownHousehold(viewer, profile) {
      if (!profile.family_id) return null;
      const route = "/household";
      const { data: household, error } = await client
        .from("family_units")
        .select(OWN_HOUSEHOLD_COLUMNS)
        .eq("org_id", viewer.orgId)
        .eq("id", profile.family_id)
        .maybeSingle();
      if (error) fail("Household read failed", error, route, "family_units");
      if (!household) return null;
      const { data: others, error: othersError } = await client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, relationship, gender, phone_mobile, avatar_url, has_login")
        .eq("org_id", viewer.orgId)
        .eq("family_id", profile.family_id)
        .neq("id", viewer.userId)
        .order("first_name");
      if (othersError) fail("Household members read failed", othersError, route, "profiles");
      const { data: listed, error: listedError } = await client
        .from("family_members")
        .select(
          "id, first_name, last_name, preferred_name, relationship, birth_month, birth_day, birth_year, graduation_year, is_class_member, avatar_url",
        )
        .eq("org_id", viewer.orgId)
        .eq("family_id", profile.family_id)
        .is("claimed_profile_id", null)
        .order("relationship");
      if (listedError) fail("Household people read failed", listedError, route, "family_members");
      const details = household as Omit<OwnHousehold, "people" | "canEdit" | "phoneOwner">;
      const withoutAccount = new Set((others ?? []).filter((p) => !p.has_login).map((p) => p.id as string));
      return {
        ...details,
        phoneOwner: phoneOwner(details.phone_profile_id, viewer.userId, profile, others ?? []),
        people: householdPeople(others, listed).map((p) => (withoutAccount.has(p.id) ? { ...p, noAccount: true, isMember: true } : p)),
        canEdit: profile.relationship === "primary" || profile.relationship === "spouse",
      };
    },

    saveHousehold: (_viewer, householdId, update) => saveHouseholdThroughWeb(client, householdId, update),

    eventsBetween: (viewer, groupId, from, to) => readEventsBetween(client, EVENT_COLUMNS, viewer, groupId, from, to),

    prayerBoard: (_viewer, groupId) => readPrayerBoard(client, groupId),

    addPrayerComment: (groupId, requestId, comment) => postPrayerComment(client, groupId, requestId, comment),

    prayerTeam: (viewer, groupId) => readPrayerTeam(client, viewer, groupId),
    setPrayerAnswered: (groupId, requestId, answered) => setPrayerAnswered(client, groupId, requestId, answered),
    deletePrayerRequest: (groupId, requestId) => deletePrayerRequest(client, groupId, requestId),
    deletePrayerComment: (groupId, requestId, commentId) => deletePrayerComment(client, groupId, requestId, commentId),

    async directory(viewer, groupIds) {
      const read = await readDirectory(client, viewer, groupIds, DIRECTORY_COLUMNS, HOUSEHOLD_COLUMNS);
      return {
        ...read,
        households: read.households.map((household) => ({
          ...household,
          people: householdPeople(household.members, household.family_members_list),
        })),
      };
    },

    async directoryGroups() {
      return readDirectoryGroups(client);
    },
    photoLinks: (stored) => signStoredPhotos(client, stored),
    uploadOwnPhoto: (viewer, jpeg) => uploadOwnPhoto(client, viewer.userId, jpeg),
    removeOwnPhoto: (viewer) => removeOwnPhoto(client, viewer.userId),
    searchMembersToAdd: (query) => searchMembersToAdd(client, query),
    groupContactsFile: (groupId) => groupContactsFile(client, groupId),
    contactList: (_viewer, groupId, groupIds, withPhotos) => contactList(client, groupId, groupIds, withPhotos),
    nameCards: (_viewer, groupId, groupIds) => nameCards(client, groupId, groupIds),
    addMemberToHousehold: (profileId, relationship) => addMemberToHousehold(client, profileId, relationship),
    addHouseholdPerson: (householdId, person) => addHouseholdPerson(client, householdId, person),
    removeHouseholdPerson: (viewer, householdId, personId, firstName) =>
      removeHouseholdPerson(client, viewer, householdId, personId, firstName),
    ownProfileRecords: (viewer, profileId) => ownProfileRecords(client, viewer, profileId),
    waitingJoinRequests: (viewer, groupId) => waitingJoinRequests(client, viewer, groupId),

    groupHome(viewer, groupId) {
      return readGroupHome(client, EVENT_COLUMNS, viewer, groupId, {
        directory: () => this.directory(viewer, [groupId]),
        prayerBoard: () => readPrayerBoard(client, groupId),
      });
    },
    announcementCounts: (viewer, groupIds) => readAnnouncementCounts(client, viewer, groupIds),
    openPrayerCounts: (viewer, groupIds) => readOpenPrayerCounts(client, viewer, groupIds),

    newPrayerCount: (viewer, groupId) => readNewPrayerCount(client, viewer, groupId),
    discoveryOn: (viewer) => readDiscoveryOn(client, viewer),
    give: (viewer, group) => readGive(client, viewer, group),
    findHouseholds: (lastName) => findHouseholds(client, lastName),
    addOwnHousehold: (familyName) => addOwnHousehold(client, familyName),
    finishSetup: (viewer, save) => finishSetup(client, viewer, save),
    joinMayBeStored: (viewer, householdId) => joinMayBeStored(client, viewer, householdId),
    groupRoster: (viewer, groupId) => readGroupRoster(client, viewer, groupId),
    liveDirectory: (viewer) => live.read(viewer),
    setLiveHidden: (field, hidden) => live.setHidden(field, hidden),
    async ownDirectoryEntry(viewer) {
      const entry = await readOwnDirectoryEntry(client, viewer, HOUSEHOLD_COLUMNS);
      if (entry.unlisted) return entry;
      const { household } = entry;
      return {
        ...entry,
        household: household && {
          ...household,
          people: householdPeople(household.members, household.family_members_list),
        },
      };
    },
    ownHouseholdRecords: (viewer, householdId) => ownHouseholdRecords(client, viewer, householdId),
    dismissRecordsNotice: (viewer) => dismissRecordsNotice(client, viewer),
    suggestedChildren: (viewer, householdId) => readSuggestedChildren(client, viewer, householdId),
    addSuggestedChild: (child) => decideSuggestedChild(client, "records_add_suggested_child", child),
    dismissSuggestedChild: (child) => decideSuggestedChild(client, "records_dismiss_suggested_child", child),
    householdMemberProfile: (viewer, householdId, memberId) =>
      readHouseholdMemberProfile(client, viewer, householdId, memberId),
    saveHouseholdMemberProfile: (viewer, memberId, update) => saveHouseholdMemberProfile(client, viewer, memberId, update),
    setMemberRelationship: (viewer, memberId, relationship) => setMemberRelationship(client, viewer, memberId, relationship),
    clearClaimedBirthday: (viewer, profileId) => clearClaimedBirthday(client, viewer, profileId),
    householdPersonForEdit: (viewer, householdId, personId) =>
      readHouseholdPersonForEdit(client, viewer, householdId, personId),
    hasOpenInvite: (viewer, personId) => hasOpenInvite(client, viewer, personId),
    saveHouseholdPerson: (personId, person) => saveHouseholdPerson(client, personId, person),
    lessons: (viewer, groupId) => readLessons(client, viewer, groupId),
    lesson: (viewer, groupId, id) => readLesson(client, viewer, groupId, id),
    lessonSeries: (viewer, groupId, id) => readSeries(client, viewer, groupId, id),
    findAGroup: (viewer) => findAGroup(client, viewer),
    joinGroup: (groupId) => joinGroup(client, groupId),
    addGroup: (viewer, group, leaderId) => addGroup(client, viewer, group, leaderId),
    requestGroup: (viewer, group) => requestGroup(client, viewer, group),
    leaderChoices: (viewer) => leaderChoices(client, viewer),
    groupAbout: (viewer, groupId) => groupAbout(client, viewer, groupId),
    aboutCandidates: (viewer, groupId) => aboutCandidates(client, viewer, groupId),
    saveAbout: (viewer, groupId, changes) => saveAbout(client, viewer, groupId, changes),
    unpublishedAnnouncements: (viewer, groupId) => readUnpublishedAnnouncements(client, viewer, groupId),
    managedAnnouncement: (viewer, groupId, id) => readManagedAnnouncement(client, viewer, groupId, id),
    addAnnouncement: (viewer, groupId, input) => addAnnouncement(client, viewer, groupId, input),
    saveAnnouncement: (viewer, groupId, id, input) => saveAnnouncement(client, viewer, groupId, id, input),
    deleteAnnouncement: (viewer, groupId, id) => deleteAnnouncement(client, viewer, groupId, id),
    announcementResponses: (viewer, announcementId) => readAnnouncementResponses(client, viewer, announcementId),
    setAnnouncementReaction: (viewer, announcementId, emoji, on) =>
      setAnnouncementReaction(client, viewer, announcementId, emoji, on),
    addAnnouncementComment: (viewer, announcementId, body) => addAnnouncementComment(client, viewer, announcementId, body),
    saveAnnouncementComment: (viewer, commentId, body) => saveAnnouncementComment(client, viewer, commentId, body),
    deleteAnnouncementComment: (viewer, commentId) => deleteAnnouncementComment(client, viewer, commentId),
    noticeChoices: (viewer) => noticeChoices(client, viewer),
    saveNoticeChoice: (viewer, choice, value) => saveNoticeChoice(client, viewer, choice, value),
    sendFeedback: (kind, message) => sendFeedback(client, kind, message),
    exportOwnData: () => exportOwnData(client),
    deletionReview: () => deletionReview(client),
    deleteOwnAccount: () => deleteOwnAccount(client),
    servingOffered: (viewer, group) => servingOffered(client, viewer, group),
    servingTeams: (viewer, group) => readServingTeams(client, viewer, group),
    servingTeam: (viewer, group, teamId) => readServingTeam(client, viewer, group, teamId),
    servingSignUp: (input) => servingSignUp(client, input),
    servingChange: (signupId, attendeeIds) => servingChange(client, signupId, attendeeIds),
    servingCancel: (signupId) => servingCancel(client, signupId),
    servingAssign: (input, profileIds) => servingAssign(client, input, profileIds),
    servingHome: (viewer, group) => readServingHome(client, viewer, group),
    servingPrayerTeam: (viewer, group) => readPrayerTeamId(client, viewer, group),
    servingPermissionTeams: (viewer, group) => readPermissionTeamIds(client, viewer, group),
    servingTeamRoster: (viewer, group, teamId) => readTeamRoster(client, viewer, group, teamId),
    servingSetMember: (person, team, member) => setTeamMember(client, person, team, member),
    servingSetLead: (teamId, profileId, lead) => setTeamLead(client, teamId, profileId, lead),
    servingTeamSettings: (viewer, teamId) => readTeamSettings(client, viewer, teamId),
    servingSaveSettings: (viewer, teamId, input) => saveTeamSettings(client, viewer, teamId, input),
    servingTeamChat: (viewer, teamId) => readTeamChat(client, viewer, teamId),
    servingSetTeamChat: (teamId, on) => setTeamChat(client, teamId, on),
    servingTeamRequestsOpen: (viewer, teamId) => readTeamRequestsOpen(client, viewer, teamId),
    servingSetTeamRequests: (teamId, on) => setTeamRequests(client, teamId, on),
    servingTeamRequests: (viewer, group, teamId) => readTeamRequests(client, viewer, group, teamId),
    servingAskToJoin: (teamId) => askToJoin(client, teamId),
    servingCancelRequest: (teamId, askedAt) => cancelRequest(client, teamId, askedAt),
    servingAnswerRequest: (request, approve) => answerRequest(client, request, approve),
    servingEmailReach: (teamId) => readEmailReach(client, teamId),
    servingTeamNote: (viewer, _group, teamId) => readTeamNote(client, viewer, teamId),
    servingEmailTeam: (teamId, message) => emailTeam(client, teamId, message),
    servingTeamsAdmin: (viewer, group) => readTeamsAdmin(client, viewer, group),
    servingSaveTeam: (groupId, teamId, form, nextOrder) => saveTeam(client, groupId, teamId, form, nextOrder),
    servingDeleteTeam: (groupId, teamId) => deleteTeam(client, groupId, teamId),
    servingMoveTeam: (groupId, team, other) => moveTeam(client, groupId, team, other),
    servingSaveLinkMode: (viewer, groupId, mode) => saveLinkMode(client, viewer, groupId, mode),
    servingStats: (viewer, group, start, end) => readServingStats(client, viewer, group, start, end),
    ...createSupabaseTeamPage(client),
    ...createSupabaseSupper(client),
    ...createSupabaseSupperLeader(client),
    ...createSupabaseEventWrites(client),
    ...createSupabaseEventTell(client),
    ...createSupabaseCoverPhoto(client),
    ...createSupabaseCancelledEvents(client),
    ...createSupabaseEventHosts(client),
    ...createSupabaseAnswerNotices(client),
    ...createSupabaseHostMessages(client),
    ...createSupabaseAttendeeList(client),
    ...createSupabaseEventItems(client),
    ...createSupabaseEventLocations(client),
    ...createSupabaseGettingThere(client),
    ...createSupabaseLinks(client),
    ...createSupabasePeople(client),
    ...createSupabaseMemberAccounts(client),
    ...createSupabaseGroupSettings(client),
    ...createSupabaseLessonWrites(client),
    ...createSupabaseFundWrites(client),
    ...createSupabaseWebSignIn(client),
    ...createSupabaseChurchAdmin(client),
    ...createSupabaseChurchHouseholds(client),
    ...createSupabaseChurchSettings(client),
    ...createSupabaseChurchReports(client),
    ...createSupabaseRoleChanges(client),
    ...messages,
    ...createNativeSafety(client),
    ...createSupabaseContentReports(client),
  };
}
