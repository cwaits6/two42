// Row shapes the app reads, taken from the web app's lib/types.ts; types.test.ts
// keeps each in step or lists it as the app's own. Only the columns the app selects are listed.

import type { AnswerAsks, HostDetails, SavedDetails } from "@/shared/answerDetails";
import type { GroupRosters } from "@/shared/directoryScope";
import type { AnswerCounts, CountsRow, HeadCountTotals } from "@/shared/headCounts";
import type { AttendeePerson } from "@/shared/attendees";
import type { HeldStatuses } from "@/shared/householdReply";
import type { SpotsRead, WaitingList } from "@/shared/spots";
import type { SocialProfileLink, SocialProfiles, WebsiteKind } from "@/shared/socialProfiles";

export type RsvpStatus = "yes" | "no" | "maybe";

export type UserRole = "pending" | "member" | "admin";

export type FamilyMemberRelationship = "primary" | "spouse" | "child" | "parent" | "sibling" | "other";

export type Gender = "male" | "female";

export interface EventCalendar {
  id: string;
  color: string | null;
}

export interface Event {
  id: string;
  group_id: string;
  title: string;
  description: string | null;
  location: string | null;
  start_time: string;
  end_time: string | null;
  calendar_id: string | null;
  is_rsvp_enabled: boolean;
  /** Whether the group sees who answered. A moved date's is its series'. */
  show_attendee_list: boolean;
  recurrence_frequency: "daily" | "weekly" | "monthly" | "yearly" | null;
  recurrence_interval: number;
  recurrence_end_mode: "never" | "count" | "until" | null;
  recurrence_count: number | null;
  recurrence_until: string | null;
  series_id: string | null;
  series_occurrence_date: string | null;
  /** The day it stood on, "YYYY-MM-DD", before its event moved to other days without it; `series_occurrence_date` then holds a stand-in that is never shown. */
  series_home_date: string | null;
  /** On its own, an exception row that deletes its date. With `date_cancelled_at`, the date is cancelled and a host can restore it. */
  is_cancelled: boolean;
  date_cancelled_at: string | null;
  /** The row is there only because its date was cancelled; its date is still the series'. */
  cancel_placeholder: boolean;
  /** The date passed out of sight while the whole event was cancelled, so no calendar shows it. */
  cancel_hidden: boolean;
  /** When the whole event was cancelled, on its own row and its dates'. A date that started by then is on. */
  event_cancelled_at: string | null;
  /** The last start a cancelled repeating event still shows as Cancelled; null for an event with one date. */
  event_cancel_shown_until: string | null;
  meeting_url: string | null;
  meeting_id: string | null;
  meeting_passcode: string | null;
  meeting_show_on_dashboard: boolean;
  meeting_lead_minutes: number;
  reminder_days_before: number;
  /** What a Going answer is asked for. Only the series' own row counts for any of its dates. */
  ask_head_counts: boolean;
  allow_others: boolean;
  others_limit: number;
  ask_childcare: boolean;
  ask_food_needs: boolean;
  /** The host chose a chat for the event. It has one only while it asks for RSVPs, shows who's coming and doesn't repeat. */
  chat_enabled: boolean;
  /** Most attendees one date takes; null for no limit. A date edited on its own follows its series'. */
  spot_limit: number | null;
  /** When replies close; null for none, and on a repeating event. */
  reply_by: string | null;
  /** The cover photo, all three null without one. A date edited on its own holds its series' once it is read. */
  cover_photo_url: string | null;
  cover_photo_shape: string | null;
  cover_photo_description: string | null;
}

export interface Rsvp {
  id: string;
  event_id: string;
  user_id: string;
  status: RsvpStatus;
  occurrence_date: string | null;
  created_at: string;
  /** Set while a Going answer waits for a spot: people with the same number joined together. */
  waiting_order: number | null;
  /** The answer came from the person's answer for every date, not from one of its own. */
  from_series: boolean;
}

export type PrayerAudience = "group" | "prayer_team";

export interface PrayerWallRow {
  id: string;
  group_id: string;
  body: string;
  is_anonymous: boolean;
  is_answered: boolean;
  created_at: string;
  mine: boolean;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  praying_count: number;
  i_am_praying: boolean;
  audience: PrayerAudience;
  can_moderate: boolean;
  /** Who posted it by name, when they are hidden from the directory; withHiddenAuthor() folds it into the name fields. */
  hidden_author?: HiddenPosterName | null;
}

/** The name and photo of a hidden person who posted under their name. */
export interface HiddenPosterName {
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
}

/** A comment as the web app sends it, text opened; a hidden-name comment carries no name. */
export interface PrayerComment {
  id: string;
  request_id: string;
  body: string;
  /** Readable only by the writer and the person who posted the request. */
  only_asker: boolean;
  hide_name: boolean;
  created_at: string;
  mine: boolean;
  can_delete: boolean;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  /** Who wrote it by name, when they are hidden from the directory; withHiddenWriter() folds it into the name fields. */
  hidden_writer?: Pick<PrayerComment, "first_name" | "last_name" | "preferred_name" | "suffix"> | null;
}

/** A group's prayer team, offered as an audience when posting a request. */
export interface PrayerTeam {
  id: string;
  name: string;
}

/** `comments` by request id; null when they couldn't be read, so none are shown and none can be added. */
export interface PrayerBoard {
  requests: PrayerWallRow[];
  comments: Record<string, PrayerComment[]> | null;
}

export interface NewPrayerComment {
  body: string;
  only_asker: boolean;
  hide_name: boolean;
}

/** What the comments route answers a post with, so the thread shows the comment without reading the wall again. */
export interface PostedPrayerComment {
  id: string;
  created_at: string;
}

/** The signed-in member's own standing in their church. */
export interface Viewer {
  userId: string;
  orgId: string;
  role: UserRole;
  /** False until the member finishes first-time setup, which comes before everything else. */
  setupCompleted: boolean;
  firstName: string | null;
  preferredName: string | null;
  lastName: string | null;
  suffix: string | null;
  timeZone: string;
  churchName: string | null;
  /** The stored value of the member's own photo, for the header's profile button. */
  avatarUrl?: string | null;
}

export interface GroupMembership {
  groupId: string;
  name: string;
  isLeader: boolean;
  /** The group permissions the viewer holds, as my_group_permissions() returns them. */
  permissions: string[];
  color: string;
}

export interface Announcement {
  id: string;
  group_id: string;
  title: string;
  /** Editor blocks as JSON, or older HTML; read through announcementParagraphs(). */
  content: string;
  published_at: string | null;
  created_at: string;
}

/** An announcement as whoever manages announcements reads it: drafts and scheduled ones too. */
export interface ManagedAnnouncement extends Announcement {
  is_published: boolean;
}

/** What the announcement form stores; the web form writes the same columns. */
export interface AnnouncementInput {
  title: string;
  content: string;
  is_published: boolean;
  published_at: string | null;
}

/** A change to an announcement. Without `content`, what is stored stays exactly as it is. */
export interface AnnouncementChange extends Omit<AnnouncementInput, "content"> {
  content?: string;
}

export interface ReplySummary {
  going: number;
  maybe: number;
  /** Names of the people going, for the avatar row. */
  goingNames: {
    first_name: string | null;
    last_name: string | null;
    preferred_name?: string | null;
    id?: string;
    suffix?: string | null;
    avatar_url?: string | null;
    /** Null for someone with no household, and for someone hidden from the directory. */
    family_id?: string | null;
  }[];
  mine: RsvpStatus | null;
  /** The people who answered Maybe, listed after those going. */
  maybeNames?: ReplySummary["goingNames"];
  /** The event keeps who's coming from the member: only the counts and their household's answers were read. */
  namesHidden?: boolean;
  /** The answers only the event's hosts see; null for anyone else. */
  host?: {
    no: number;
    noReply: number;
    noNames: ReplySummary["goingNames"];
    noReplyNames: ReplySummary["goingNames"];
  } | null;
  /** Everyone the member can answer this date for, themselves included, and what each has answered. Empty once replies close. */
  household: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    preferred_name: string | null;
    suffix: string | null;
    avatar_url: string | null;
    family_id?: string | null;
    relationship?: FamilyMemberRelationship;
    status: RsvpStatus | null;
  }[];
  /** The date's spots and the household's places on its waiting list; left out where they weren't read. */
  spots?: SpotsRead;
  /** Which of the household, the member included, have their Going on the waiting list. */
  waitingIds?: string[];
  /** Whose answers to the date, of the household, came from their answer for every date. */
  fromSeriesIds?: string[];
  /** On a repeating event, what the household has said for every date; left out on any other. */
  everyDate?: {
    statuses: HeldStatuses;
    counts: AnswerCounts;
    /** The member's own words and choices. */
    details: SavedDetails;
    /** Their Supper club food note, for food needs never saved for every date. */
    prefill: string | null;
  };
  /** The answers with no spot yet, as far as the member can name them. */
  waiting?: WaitingList<AttendeePerson>;
  /** Left out when the event doesn't ask for head counts. */
  headCounts?: {
    totals: HeadCountTotals | null;
    /** The member's own household's set, or theirs when they have none. */
    own: AnswerCounts;
    /** What each household going brings, as a host's list shows it; none for anyone else. */
    sets: CountsRow[];
  };
  /** What the event asks beside its head counts, and what was said; left out where nothing was read. */
  details?: {
    asks: AnswerAsks;
    /** The member's own words and choices, never another person's. */
    own: SavedDetails;
    /** Their Supper club food note, for food needs not saved for this event yet. */
    prefill: string | null;
    /** What everyone said, for a host; null for anyone else. */
    host: HostDetails | null;
    /** Everyone who wrote something, for a writer with no answer of their own; none for anyone but a host. */
    writers: ReplySummary["goingNames"];
  };
}

/** A team a person serves on, as profiles_directory lists them in `groups`. */
export interface GroupChip {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}

/** One person from profiles_directory, which applies each person's hide settings. */
export interface DirectoryPerson {
  id: string;
  /** Hidden from the directory: only the name and photo are known, and only they show. */
  hidden?: true;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  relationship: FamilyMemberRelationship;
  family_id: string | null;
  email: string | null;
  phone_mobile: string | null;
  phone_home: string | null;
  phone_work: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  occupation: string | null;
  employer: string | null;
  groups: GroupChip[];
  avatar_url: string | null;
  bio: string | null;
  gender: Gender | null;
  phonetic_first_name?: string | null;
  phonetic_last_name?: string | null;
  work_email?: string | null;
  website_url?: string | null;
  website_kind?: WebsiteKind | null;
  /** Built on the server from the stored usernames; never a link as entered. */
  social_profiles?: SocialProfileLink[];
  /** False for a member a leader added who can't sign in; left out where it isn't read. */
  has_login?: boolean;
}

export interface HouseholdPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  relationship: string | null;
  /** Only on the viewer's own household, for a person who has a profile. */
  gender?: Gender | null;
  phone_mobile?: string | null;
  birth_month?: number | null;
  birth_day?: number | null;
  birth_year?: number | null;
  /** Shown as a grade for a child listed without an account. */
  graduation_year?: number | null;
  is_class_member?: boolean;
  /** True for a person listed without an account of their own. */
  noAccount: boolean;
  /** Set with `noAccount` on the viewer's own household: a member of the church without an account, whose details are a profile. */
  isMember?: boolean;
  avatar_url?: string | null;
}

export interface DirectoryHousehold {
  id: string;
  family_name: string;
  phone_home: string | null;
  /** The spouse whose mobile `phone_home` reads through. */
  phone_profile_id: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  photo_url: string | null;
  people: HouseholdPerson[];
}

/** The editable part of the member's own profile (named columns, never email). */
export interface OwnProfile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  phone_mobile: string | null;
  phone_home: string | null;
  phone_work: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  occupation: string | null;
  employer: string | null;
  family_id: string | null;
  relationship: FamilyMemberRelationship;
  hide_email: boolean;
  is_unlisted: boolean;
  title: string | null;
  suffix: string | null;
  gender: Gender | null;
  avatar_url: string | null;
  phonetic_first_name: string | null;
  phonetic_last_name: string | null;
  work_email: string | null;
  website_url: string | null;
  website_kind: WebsiteKind | null;
  /** Usernames only; the directory builds the links. */
  social_profiles: SocialProfiles | null;
}

export type ProfileUpdate = Partial<Omit<OwnProfile, "id" | "family_id" | "relationship">>;

export interface OwnHousehold {
  id: string;
  family_name: string;
  phone_home: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  photo_url: string | null;
  /** Set when the household phone is a spouse's mobile, which only that spouse changes. */
  phoneOwner: { label: string; phone_mobile: string | null } | null;
  /** Everyone else in the household, with and without an account. */
  people: HouseholdPerson[];
  /** Only the primary and spouse may edit the household's details. */
  canEdit: boolean;
  phone_profile_id: string | null;
  anniversary_month: number | null;
  anniversary_day: number | null;
  anniversary_year: number | null;
}

export type HouseholdUpdate = Partial<
  Pick<
    OwnHousehold,
    | "family_name"
    | "phone_home"
    | "address_line1"
    | "address_line2"
    | "city"
    | "state"
    | "postal_code"
    | "anniversary_month"
    | "anniversary_day"
    | "anniversary_year"
  >
> & {
  /** The member's own id to make their mobile the household phone; null for a shared home phone. */
  phone_profile_id?: string | null;
};

export interface PushSettings {
  messages: boolean;
}

/** Someone added to the member's household without an account of their own, checked and ready to store. */
export interface NewHouseholdPerson {
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  relationship: Exclude<FamilyMemberRelationship, "primary">;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  graduation_year: number | null;
  is_class_member: boolean;
}

/** A person with an account and no household, as the web app's member search returns them. */
export interface MemberSearchResult {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  email: string | null;
}

/** A person with an account in a families_directory_full row's `members`. */
export interface HouseholdMember {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
  relationship: FamilyMemberRelationship;
  is_class_member: boolean;
  phone_mobile: string | null;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
}

/** A person listed without an account in a families_directory_full row's `family_members_list`. */
export interface HouseholdFamilyMember {
  id: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  avatar_url: string | null;
  relationship: FamilyMemberRelationship;
  is_class_member: boolean;
  birth_month: number | null;
  birth_day: number | null;
  claimed_profile_id: string | null;
  graduation_year: number | null;
  /** A church admin invited them, so they are an adult even when listed as Child. */
  listed_as_adult: boolean;
}

/** A household with its anniversary and the people the view lists in it, for the celebration views. */
export interface DirectoryHouseholdFull extends DirectoryHousehold {
  anniversary_month: number | null;
  anniversary_day: number | null;
  anniversary_year: number | null;
  members: HouseholdMember[];
  family_members_list: HouseholdFamilyMember[];
}

/** Everyone the member may read in the church's directory, and what the "Show people from" choice needs. */
export interface DirectoryRead {
  people: DirectoryPerson[];
  households: DirectoryHouseholdFull[];
  /** Profile ids per group, for the member's own groups. */
  rosters: GroupRosters;
  /** The church lets every member see everyone in its directory. */
  orgVisible: boolean;
  /** The church lists groups a member may ask to join. */
  discoveryOn: boolean;
  orgName: string;
  /** The member's own household, read from their own profile: a hidden member is in no household's list. */
  viewerFamilyId: string | null;
}
