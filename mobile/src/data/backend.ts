import type { PasskeyBackend } from "@/auth/passkeys";
import type { AuthPort } from "@/auth/session";
import type { WebSignInBackend } from "@/auth/webSignIn";
import type { AboutChanges } from "@/shared/aboutChanges";
import type { EventHosts } from "@/shared/coHosts";
import type { EveryDateStatus } from "@/shared/everyDate";
import type { AnswerCounts } from "@/shared/headCounts";
import type { NoticeChoice, NoticeChoices } from "@/shared/notificationChoices";
import type { DiscoverableGroup } from "@/shared/joining";
import type { HideableField, LiveDirectory } from "@/shared/livePlan";
import type { ProfileRecords } from "@/shared/recordsTypes";
import type { ReplyRow } from "@/shared/replies";
import type { PartRead } from "@/shared/unreadParts";

import type { DataExport, DeletionResult, DeletionReview, FeedbackKind, FeedbackResult } from "./accountWrites";
import type { AnnouncementResponsesBackend } from "./announcementResponses";
import type { CancelledEventsBackend, HomeDates } from "./cancelledEvents";
import type { CoverPhotoBackend } from "./coverPhoto";
import type { ContentReportsBackend } from "./contentReports";
import type { EveryDateRead, EveryDateResult } from "./everyDate";
import type { GroupHomeReads } from "./homeReads";
import type { GiveRead } from "./giving";
import type { LessonLibrary, LessonRead, SeriesRead } from "./lessons";
import type { AboutPerson, GroupAbout } from "./about";
import type { GroupAdded, GroupFinding, GroupRequested, JoinResult, LeaderChoice, NewGroup } from "./groupFinding";
import type { ChurchAdminBackend } from "./churchAdminBackend";
import type { ChurchHouseholdsBackend } from "./churchHouseholdsBackend";
import type { ChurchReportsBackend } from "./churchReports";
import type { ChurchSettingsBackend } from "./churchSettingsBackend";
import type { RoleChangesBackend } from "./roleChanges";
import type { AnswerForm } from "./eventDetails";
import type { AnswerNoticesBackend } from "./answerNotices";
import type { HostMessagesBackend } from "./hostMessages";
import type { EventAccess, EventHostsBackend } from "./eventHosts";
import type { EventItemsBackend } from "./eventItems";
import type { EventLocationsBackend } from "./eventLocations";
import type { GettingThereBackend } from "./gettingThere";
import type { ListSpots } from "./eventSpots";
import type { EventTellBackend } from "./eventTell";
import type { EventWritesBackend } from "./eventWrites";
import type { FundWritesBackend } from "./fundWrites";
import type { LessonWritesBackend } from "./lessonWrites";
import type { GroupSettingsBackend } from "./groupSettingsBackend";
import type { PeopleBackend } from "./peopleBackend";
import type { ServingBackend } from "./servingBackend";
import type { TeamPageBackend } from "./teamPageBackend";
import type { SupperBackend } from "./supperBackend";
import type { SupperLeaderBackend } from "./supperLeaderBackend";
import type { HouseholdAdded, HouseholdSearch, SetupFinished, SetupSave } from "./setupWrites";
import type { GroupRoster } from "./directoryReads";
import type { AttendeeListBackend } from "./attendeeList";
import type { ContactListRead } from "./contactList";
import type { NameCardsRead } from "./nameCards";
import type { GroupContactsFile } from "./groupContacts";
import type { LinkBackend } from "./links";
import type { MemberAccountsBackend } from "./memberAccounts";
import type { MessagesBackend } from "./messages/types";
import type { MessagesSafetyBackend } from "./messages/safety";
import type { HouseholdPersonRow } from "./householdMembers";
import type { OwnDirectoryEntry } from "./ownEntry";
import type { SuggestedChild } from "./profileRecords";
import type {
  Announcement,
  AnnouncementInput,
  DirectoryHousehold,
  DirectoryHouseholdFull,
  DirectoryPerson,
  DirectoryRead,
  Event,
  FamilyMemberRelationship,
  GroupMembership,
  HouseholdUpdate,
  ManagedAnnouncement,
  NewPrayerComment,
  MemberSearchResult,
  NewHouseholdPerson,
  OwnHousehold,
  OwnProfile,
  PostedPrayerComment,
  PrayerAudience,
  PrayerBoard,
  PrayerTeam,
  PrayerWallRow,
  ProfileUpdate,
  ReplySummary,
  RsvpStatus,
  Viewer,
} from "./types";

/**
 * Whether the server answered that there is nothing here this person may see, rather than failing to
 * answer. A 401 is a session that ended, which signs the person out by its own path.
 */
function isRefusal(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const { status, code } = cause as { status?: unknown; code?: unknown };
  // 42501 is Postgres's insufficient_privilege, which arrives with no HTTP status on the error. "no_rows" is
  // what the reads log when the row a page is about came back missing or hidden.
  return status === 403 || status === 404 || code === "42501" || code === "no_rows";
}

/**
 * A read failure: logged with its reference, which the failed state shows. Give it what failed, so a
 * page that kept its last data drops it when the server refused the read.
 */
export class ReadError extends Error {
  readonly refused: boolean;
  constructor(
    readonly reference: string,
    cause?: unknown,
  ) {
    super("read failed");
    this.refused = isRefusal(cause);
  }
}

/**
 * Names the parts whose read failed, for an answer given without them. A page that showed them keeps
 * them, unless the server refused the read: then they are no longer the person's to see.
 */
export function unreadParts(...reads: [error: unknown, ...parts: string[]][]): PartRead {
  const unread = reads.flatMap(([error, ...parts]) => (error && !isRefusal(error) ? parts : []));
  return unread.length > 0 ? { unreadParts: unread } : {};
}

/**
 * What a write returns: the refusal message is shown as is, so it is always copy, never server text.
 * `changed` marks a refusal that came after part of the write had landed, so the caller still reloads.
 */
export type WriteResult =
  | { ok: true }
  /** `fields` holds a plain message beside each field the database refused. */
  | { ok: false; message: string; changed?: true; fields?: Record<string, string> };

/** A posted comment's id and time, for the thread to show it without reading the wall again. */
export type CommentPosted = ({ ok: true } & PostedPrayerComment) | { ok: false; message: string };

/**
 * `replies` is null when the event takes no replies, and "unavailable" when they couldn't be read;
 * so are `hosts`. `access` allows nothing when it couldn't be checked, and is then named in `unreadParts`.
 */
export type EventDetail = {
  event: Event;
  groupName: string;
  replies: ReplySummary | "unavailable" | null;
  hosts: EventHosts | "unavailable";
  access: EventAccess;
  /** The date shown was deleted: a repeating event with no date left to show opens on its first. */
  isDateGone?: boolean;
  /** The event has a date that hasn't started, a cancelled one included, so it can be cancelled or restored as a whole. */
  hasDateToCome: boolean;
  /** The member took this cancelled event or date off their own calendar. */
  removed: boolean;
} & PartRead;

/** The message is shown as is, so it is always copy, never server text. */
export type CalendarLinkToken = { ok: true; token: string } | { ok: false; message: string };

/**
 * Everything the screens read and write. The Supabase backend runs as the
 * signed-in member, so row-level security decides what each call can see;
 * the demo backend serves fixtures for the simulator checks in CI.
 */
export type Backend = {
  auth: AuthPort;
  passkeys: PasskeyBackend;
  viewer(): Promise<Viewer | null>;
  memberships(viewer: Viewer): Promise<GroupMembership[]>;
  announcements(viewer: Viewer, groupId: string, limit?: number): Promise<Announcement[]>;
  announcement(viewer: Viewer, groupId: string, id: string): Promise<Announcement | null>;
  /** Drafts and scheduled announcements, newest first, for whoever manages announcements. */
  unpublishedAnnouncements(viewer: Viewer, groupId: string): Promise<ManagedAnnouncement[]>;
  /** One announcement in any state; row-level security returns a draft only to whoever manages them. */
  managedAnnouncement(viewer: Viewer, groupId: string, id: string): Promise<ManagedAnnouncement | null>;
  /** Stores an announcement as the web form does; the push job sends it once it is published. */
  addAnnouncement(viewer: Viewer, groupId: string, input: AnnouncementInput): Promise<WriteResult>;
  saveAnnouncement(viewer: Viewer, groupId: string, id: string, input: AnnouncementInput): Promise<WriteResult>;
  deleteAnnouncement(viewer: Viewer, groupId: string, id: string): Promise<WriteResult>;
  /** The group's dates for Home of all groups: those that are on, and a notice for each cancelled one. */
  homeDates(viewer: Viewer, groupId: string, endedGraceMs?: number): Promise<HomeDates>;
  /** Upcoming dates in the group, repeating events expanded and cancelled dates among them, marked; `endedGraceMs` keeps a date that long after it ends. */
  upcomingEvents(viewer: Viewer, groupId: string, endedGraceMs?: number): Promise<Event[]>;
  /** One date of an event; `occurrence` picks a date of a repeating one. */
  event(viewer: Viewer, groupId: string, eventId: string, occurrence: string | null): Promise<EventDetail | null>;
  setReply(viewer: Viewer, event: Event, status: RsvpStatus | null): Promise<WriteResult>;
  /**
   * One answer for each of `profileIds`, all saved or none; refused for anyone not in the event's `household`.
   * `counts` goes with a Going answer: only what the event asks for is saved, and a refused count saves nothing.
   */
  setHouseholdReply(
    viewer: Viewer,
    event: Event,
    profileIds: string[],
    status: RsvpStatus | null,
    counts?: AnswerCounts,
  ): Promise<WriteResult>;
  /**
   * The same with what the answer's form says: the member's note and short answers, and each named person's
   * food needs and choices. A refusal saves nothing.
   */
  saveAnswer(viewer: Viewer, event: Event, profileIds: string[], status: RsvpStatus, form: AnswerForm): Promise<WriteResult>;
  /**
   * One answer for every date of a repeating event still to come, for each of `profileIds`: all saved or none, and
   * null clears it. It replaces their own answers to those dates. `event` is any of its dates.
   */
  setEveryDate(viewer: Viewer, event: Event, profileIds: string[], status: EveryDateStatus | null, form?: AnswerForm): Promise<EveryDateResult>;
  /** The household's answers for every date of the repeating events List shows; never fails the list. */
  everyDateAnswers(viewer: Viewer, dates: readonly Event[]): Promise<EveryDateRead>;
  /** The events of these groups whose quick Going opens their page, a moved date by its series; null when they couldn't be read. */
  formEventIds(viewer: Viewer, groupIds: string[]): Promise<string[] | null>;
  /** The spots, waiting places and settings of the dates List shows; what couldn't be read is named in `unreadParts`, and never fails the list. */
  listSpots(viewer: Viewer, dates: readonly Event[]): Promise<ListSpots>;
  prayerWall(viewer: Viewer, groupId: string): Promise<PrayerWallRow[]>;
  setPraying(viewer: Viewer, request: PrayerWallRow, praying: boolean): Promise<WriteResult>;
  /** `shareWith` is sent only when the group has a prayer team; a prayer team request is never anonymous. */
  addPrayerRequest(groupId: string, body: string, anonymous: boolean, shareWith?: PrayerAudience): Promise<WriteResult>;
  /** The group's prayer team, or null when it is off; throws ReadError when it couldn't be read. */
  prayerTeam(viewer: Viewer, groupId: string): Promise<PrayerTeam | null>;
  /** The request's author only. */
  setPrayerAnswered(groupId: string, requestId: string, answered: boolean): Promise<WriteResult>;
  /** The request's author, or whoever moderates it. */
  deletePrayerRequest(groupId: string, requestId: string): Promise<WriteResult>;
  /** The comment's writer, the request's author, or whoever moderates the request. */
  deletePrayerComment(groupId: string, requestId: string, commentId: string): Promise<WriteResult>;
  people(viewer: Viewer, groupId: string): Promise<DirectoryPerson[]>;
  households(viewer: Viewer, groupId: string): Promise<DirectoryHousehold[]>;
  ownProfile(viewer: Viewer): Promise<{ profile: OwnProfile; email: string | null } | null>;
  saveProfile(viewer: Viewer, update: ProfileUpdate): Promise<WriteResult>;
  ownHousehold(viewer: Viewer, profile: OwnProfile): Promise<OwnHousehold | null>;
  saveHousehold(viewer: Viewer, householdId: string, update: HouseholdUpdate): Promise<WriteResult>;
  /** Dates in the group that fall between `from` and `to`, past ones and ones begun before `from` included, repeating events expanded. */
  eventsBetween(viewer: Viewer, groupId: string, from: Date, to: Date): Promise<Event[]>;
  /** The group's requests and the comments the viewer may read. */
  prayerBoard(viewer: Viewer, groupId: string): Promise<PrayerBoard>;
  addPrayerComment(groupId: string, requestId: string, comment: NewPrayerComment): Promise<CommentPosted>;
  /** Everyone the member may read in the church's directory, the rosters of `groupIds`, and the church's directory settings. */
  directory(viewer: Viewer, groupIds: string[]): Promise<DirectoryRead>;
  /** The groups Directory › Groups lists: the member's own first, then those they may find. */
  directoryGroups(viewer: Viewer): Promise<DiscoverableGroup[]>;
  /** One contact file of everyone the member can see in the group's directory, for the share sheet. */
  groupContactsFile(groupId: string): Promise<GroupContactsFile>;
  /** The printed contact list of the checked groups, made once from the directory as it is now. */
  contactList(viewer: Viewer, groupId: string, groupIds: string[], withPhotos: boolean): Promise<ContactListRead>;
  /** The name cards of everyone in the checked groups, people who hide their details included, by name and photo only. */
  nameCards(viewer: Viewer, groupId: string, groupIds: string[]): Promise<NameCardsRead>;
  /** Signed links for stored photo values; a value that can't be signed is left out. */
  photoLinks(stored: string[]): Promise<Map<string, string>>;
  uploadOwnPhoto(viewer: Viewer, jpeg: ArrayBuffer): Promise<WriteResult>;
  removeOwnPhoto(viewer: Viewer): Promise<WriteResult>;
  /** People with an account and no household, to add to the member's own. */
  searchMembersToAdd(query: string): Promise<MemberSearchResult[]>;
  addMemberToHousehold(profileId: string, relationship: FamilyMemberRelationship): Promise<WriteResult>;
  addHouseholdPerson(householdId: string, person: NewHouseholdPerson): Promise<WriteResult>;
  removeHouseholdPerson(viewer: Viewer, householdId: string, personId: string, firstName: string): Promise<WriteResult>;
  /** Which of the member's own details the church's records fill or lock, or those of a household member they may edit. */
  ownProfileRecords(viewer: Viewer, profileId?: string): Promise<ProfileRecords>;
  /** Requests to join the group still waiting on a leader; null when they couldn't be counted. */
  waitingJoinRequests(viewer: Viewer, groupId: string): Promise<number | null>;
  /** Every read a one-group Home makes; each list is null when its own read failed. */
  groupHome(viewer: Viewer, groupId: string): Promise<GroupHomeReads>;
  /** Published announcements per group, for the All groups cards. */
  announcementCounts(viewer: Viewer, groupIds: string[]): Promise<Record<string, number>>;
  /** Open prayer requests the member may read, per group, for the All groups cards. */
  openPrayerCounts(viewer: Viewer, groupIds: string[]): Promise<Record<string, number>>;
  /** Open prayer requests posted in the group in the last 14 days, for the Group tab's Prayer row; null when they couldn't be counted. */
  newPrayerCount(viewer: Viewer, groupId: string): Promise<number | null>;
  /** Whether the church lists groups a member may ask to join; throws ReadError when it couldn't be read. */
  discoveryOn(viewer: Viewer): Promise<boolean>;
  /** Households first-time setup offers the member to join, by last name. */
  findHouseholds(lastName: string): Promise<HouseholdSearch>;
  /** Adds a household with the member in it. */
  addOwnHousehold(familyName: string): Promise<HouseholdAdded>;
  /** Saves first-time setup and, only when every write lands, marks it finished. */
  finishSetup(viewer: Viewer, save: SetupSave): Promise<SetupFinished>;
  /** False only when the server says this household isn't on the member's profile. */
  joinMayBeStored(viewer: Viewer, householdId: string): Promise<boolean>;
  /** Every reply the member has given, for the calendar's List to place on its dates. */
  ownReplies(viewer: Viewer): Promise<ReplyRow[]>;
  /** A new calendar subscription link's token. Making one stops the member's earlier link. */
  calendarLinkToken(): Promise<CalendarLinkToken>;
  /** Whether a link token this app holds is still the member's; a link made on the web replaces it. */
  calendarLinkTokenCurrent(viewer: Viewer, token: string): Promise<boolean>;
  /** One group's teams and labels and who holds each, for the Members filter. */
  groupRoster(viewer: Viewer, groupId: string): Promise<GroupRoster>;
  /** The directory's details shown live from the church's records; `{ mode: "off" }` for a church that shows none. */
  liveDirectory(viewer: Viewer): Promise<LiveDirectory>;
  /** Hides one of the member's own live details from the directory, or shows it again. */
  setLiveHidden(field: HideableField, hidden: boolean): Promise<WriteResult>;
  /** The member's own entry as other members see it. */
  ownDirectoryEntry(viewer: Viewer): Promise<OwnDirectoryEntry<DirectoryHouseholdFull>>;
  /** Which of the household's address, home phone and anniversary came from the church's records; null when none did. */
  ownHouseholdRecords(viewer: Viewer, householdId: string): Promise<ProfileRecords | null>;
  dismissRecordsNotice(viewer: Viewer): Promise<WriteResult>;
  /** Children the church's records list for the household; none for anyone but its primary and spouse. */
  suggestedChildren(viewer: Viewer, householdId: string): Promise<SuggestedChild[]>;
  addSuggestedChild(child: SuggestedChild): Promise<WriteResult>;
  dismissSuggestedChild(child: SuggestedChild): Promise<WriteResult>;
  /** Another member of the household with an account, for its primary or spouse to edit; never their address. */
  householdMemberProfile(viewer: Viewer, householdId: string, memberId: string): Promise<OwnProfile | null>;
  saveHouseholdMemberProfile(viewer: Viewer, memberId: string, update: ProfileUpdate): Promise<WriteResult>;
  setMemberRelationship(viewer: Viewer, memberId: string, relationship: FamilyMemberRelationship): Promise<WriteResult>;
  /** Blanks the birthday on the household record a profile claimed; `kept` when that record still lists one. */
  clearClaimedBirthday(viewer: Viewer, profileId: string): Promise<{ ok: true; kept: boolean } | { ok: false }>;
  /** Someone listed in the household without an account, for the edit form. */
  householdPersonForEdit(viewer: Viewer, householdId: string, personId: string): Promise<HouseholdPersonRow | null>;
  /** Whether that person has an invite still open, which changing them to Child deletes. */
  hasOpenInvite(viewer: Viewer, personId: string): Promise<boolean>;
  saveHouseholdPerson(personId: string, person: NewHouseholdPerson): Promise<WriteResult>;
  /** The funds the group's members can give to, who may add and edit them, and the funds hidden from members that the viewer may edit. */
  give(viewer: Viewer, group: GroupMembership): Promise<GiveRead>;
  /** The group's lessons, newest first with undated ones last, and its series. */
  lessons(viewer: Viewer, groupId: string): Promise<LessonLibrary>;
  /** One lesson with its series and the series' other lessons; null when the group has no such lesson. */
  lesson(viewer: Viewer, groupId: string, id: string): Promise<LessonRead | null>;
  /** One series and its lessons; null when the group has no such series. */
  lessonSeries(viewer: Viewer, groupId: string, id: string): Promise<SeriesRead | null>;
  /** What Find a group lists and offers: the groups the member may find, the church's add or request button, and their requests still waiting. */
  findAGroup(viewer: Viewer): Promise<GroupFinding>;
  /** Joins an open group at once, or files a request to join one that asks for approval. */
  joinGroup(groupId: string): Promise<JoinResult>;
  addGroup(viewer: Viewer, group: NewGroup, leaderId: string | null): Promise<GroupAdded>;
  /** Asks the church for a new group; a church admin reviews it. */
  requestGroup(viewer: Viewer, group: NewGroup): Promise<GroupRequested>;
  /** The people a church admin may name as a new group's leader. */
  leaderChoices(viewer: Viewer): Promise<LeaderChoice[]>;
  /** The group's About page: its summary, meeting time and place, and Leadership list. */
  groupAbout(viewer: Viewer, groupId: string): Promise<GroupAbout>;
  /** The group's approved members, whom a leader may add to the Leadership list. */
  aboutCandidates(viewer: Viewer, groupId: string): Promise<AboutPerson[]>;
  /** Saves only what the leader changed on the About page. */
  saveAbout(viewer: Viewer, groupId: string, changes: AboutChanges): Promise<WriteResult>;
  /** Which notices the member gets by push and by email. */
  noticeChoices(viewer: Viewer): Promise<NoticeChoices>;
  saveNoticeChoice(viewer: Viewer, choice: NoticeChoice, value: boolean): Promise<WriteResult>;
  sendFeedback(kind: FeedbackKind, message: string): Promise<FeedbackResult>;
  /** The member's own data as the text of the file the web downloads. */
  exportOwnData(): Promise<DataExport>;
  /** What deleting the member's account removes and leaves, or why it can't be deleted. */
  deletionReview(): Promise<DeletionReview>;
  /** Sends one delete and never a second: a delete with no answer may still have landed. */
  deleteOwnAccount(): Promise<DeletionResult>;
} & AnnouncementResponsesBackend & ServingBackend & TeamPageBackend & SupperBackend & SupperLeaderBackend & EventWritesBackend & EventTellBackend & CoverPhotoBackend & CancelledEventsBackend & EventHostsBackend & AnswerNoticesBackend & HostMessagesBackend & AttendeeListBackend & EventItemsBackend & EventLocationsBackend & GettingThereBackend & LinkBackend & PeopleBackend & MemberAccountsBackend & GroupSettingsBackend & LessonWritesBackend & FundWritesBackend & WebSignInBackend & ChurchAdminBackend & ChurchHouseholdsBackend & ChurchSettingsBackend & ChurchReportsBackend & RoleChangesBackend & MessagesBackend & MessagesSafetyBackend & ContentReportsBackend;
