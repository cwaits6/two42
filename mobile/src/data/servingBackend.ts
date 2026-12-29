import type { TeamNote } from "@/shared/teamNote";
import type { TeamAccess } from "@/shared/teamRequests";
import type { ServingCard } from "@/shared/servingCards";
import type { TeamDatesSettings } from "@/shared/servingDates";
import type { PartRead } from "@/shared/unreadParts";

import type { GroupPermission } from "./groupPermissions";
import type { GroupMembership, Viewer } from "./types";

export type ServingPerson = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
};

export type ServingRosterMember = ServingPerson & { avatar_url: string | null; is_leader: boolean };

export type ServingTeam = {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  is_serving_role: boolean;
  /** People in the group who are not on the team can ask to join it. */
  join_requests_open: boolean;
};

/** Someone whose request to join a team waits for an answer. */
export type TeamRequest = {
  id: string;
  profileId: string;
  name: string;
  initials: string;
  avatar_url: string | null;
  /** The day they asked, in the church's time zone, "YYYY-MM-DD". */
  askedOn: string;
};

/** An answer to a request; `gone` when it no longer waits, so its row can go. */
export type TeamRequestAnswer = ServingWriteResult & { gone?: boolean };

/** A team's serving_team_settings row, as far as signing up reads it. */
export type ServingSettings = TeamDatesSettings & { enabled: boolean; extra_weeks: number };

/** What the Serving page reads about the group's teams. Maps are keyed by team id. */
export type ServingIndexRead = {
  /** Today in the church's time zone, "YYYY-MM-DD". */
  today: string;
  teams: ServingTeam[];
  /** What the server says the viewer may open, see and answer on each team. */
  access: Record<string, TeamAccess>;
  /** Only the teams whose dates the viewer sees: nobody else reads a team's settings. */
  settings: Record<string, ServingSettings>;
  /** Everyone on each team the viewer may read, people who never signed in left out. */
  rosters: Record<string, ServingRosterMember[]>;
  /** The viewer's own teams: true where they are the team lead. */
  memberships: Record<string, boolean>;
  /** Each team's dates from today on that someone has taken. */
  covered: Record<string, string[]>;
};

/** Someone on a date, with the household facts that say whether they are the viewer's spouse. */
export type ServingAttendee = ServingPerson & { family_id: string | null; relationship: string | null };

export type ServingSignup = {
  id: string;
  service_date: string;
  created_by: string | null;
  /** The leader or team lead who filled the date; null when the person signed up themselves. */
  assigned_by?: string | null;
  attendees: ServingAttendee[];
  /** People on the date whose profiles the viewer can't read. */
  hidden?: number;
};

export type ServingTeamRead = {
  today: string;
  team: ServingTeam;
  access: TeamAccess;
  /** Null for a team that has never had its sign-up settings saved, and for a viewer who sees no dates. */
  settings: ServingSettings | null;
  /** The viewer's own row on the team; null when they are not on it. */
  membership: { is_leader: boolean } | null;
  /** The team's dates from today on. */
  dates: string[];
  signups: ServingSignup[];
  /** Sign-ups before the first date shown, newest first. */
  past: ServingSignup[];
  /** The viewer's own household facts, for telling a spouse from anyone else on a date. */
  self: { family_id: string | null; relationship: string | null };
  /** The viewer's spouse when they are on the team and the viewer may read them. */
  spouse: { id: string; name: string } | null;
};

export type ServingSignUpInput = {
  teamId: string;
  date: string;
  /** The viewer alone, or the viewer and their spouse. */
  attendeeIds: string[];
  /** The following open dates to take in the same request. */
  extraDates: string[];
  today: string;
};

/** Both carry the words to show: what was booked, or why nothing was. */
export type ServingWriteResult = { ok: boolean; message: string };

/** The date to put someone on; `signupId` is its sign-up when changing who is on it. */
export type ServingAssignInput = { teamId: string; date: string; signupId?: string };

/** Someone a team's roster lists or offers to add. */
export type TeamRosterPerson = ServingPerson & {
  avatar_url: string | null;
  family_id: string | null;
  relationship: string | null;
  /** False for a member a leader added who cannot sign in. */
  has_login: boolean;
};

export type TeamRosterMember = TeamRosterPerson & { is_leader: boolean };

export type TeamRosterRead = {
  /** Team leads first, then by name. */
  members: TeamRosterMember[];
  /** The group's members who are not on the team, by name. */
  candidates: TeamRosterPerson[];
  /** Households with exactly two people stored as Primary or Spouse. */
  coupleHouseholds: string[];
  /** People on the team whose profiles the viewer can't read. */
  hiddenCount: number;
} & PartRead;

/** A team's whole serving_team_settings row, as Team settings edits it. */
export type ServingTeamSettings = ServingSettings & { reminder_days: number[]; send_hour: number | null };

export type ServingSettingsInput = Omit<ServingTeamSettings, "send_hour"> & {
  /** Stored only once someone picks an hour, so an untouched team stays "not chosen". */
  send_hour: number | null;
};

/** A team as the Teams page lists and edits it. */
export type ServingTeamRow = ServingTeam & { icon: string | null; display_order: number };

export type ServingLinkMode = "signed" | "login";

export type ServingTeamsAdminRead = {
  teams: ServingTeamRow[];
  /** People on each team, by team id. */
  counts: Record<string, number>;
  settings: Record<string, ServingTeamSettings>;
  /** The group's prayer team: null when it has none, undefined when it couldn't be read. */
  prayerTeamId: string | null | undefined;
  /** The teams the viewer leads. */
  ledTeamIds: string[];
  /** The group's teams that give their members permissions; undefined when that couldn't be read. */
  permissionTeamIds: string[] | undefined;
  /**
   * What each of those teams gives, by team id; undefined when that couldn't be read. A permission
   * this app doesn't know is left out here, while its team still counts in `permissionTeamIds`.
   */
  teamPermissions: Record<string, GroupPermission[]> | undefined;
  /** The group's serving email setting; null when it couldn't be read. */
  linkMode: ServingLinkMode | null;
} & PartRead;

export type TeamFormInput = {
  name: string;
  description: string;
  color: string;
  icon: string;
  is_serving_role: boolean;
};

export type ServingStatsRead = {
  /** The group's teams that let people sign up. */
  teams: { team_id: string; name: string }[];
  /** Most turns first, then by name. */
  rows: { profileId: string; name: string; counts: Record<string, number>; total: number }[];
};

export type ServingBackend = {
  /** Whether the Group tab lists Serving, as the server decides it for this group. */
  servingOffered(viewer: Viewer, group: GroupMembership): Promise<boolean>;
  servingTeams(viewer: Viewer, group: GroupMembership): Promise<ServingIndexRead>;
  /** Null when the group has no such team, or the server says its page is not open to the viewer. */
  servingTeam(viewer: Viewer, group: GroupMembership, teamId: string): Promise<ServingTeamRead | null>;
  servingSignUp(input: ServingSignUpInput): Promise<ServingWriteResult>;
  servingChange(signupId: string, attendeeIds: string[]): Promise<ServingWriteResult>;
  servingCancel(signupId: string): Promise<ServingWriteResult>;
  /**
   * Puts someone on the team, or a couple on it, on an open date, or changes who is on a date a leader
   * filled. Success carries no words: the screen knows the names.
   */
  servingAssign(input: ServingAssignInput, profileIds: string[]): Promise<ServingWriteResult>;
  /** Home's cards for the teams the viewer is on that have an open date; none for a leader. */
  servingHome(viewer: Viewer, group: GroupMembership): Promise<ServingCard[]>;
  /** The group's prayer team id, or null when it has none; throws when it can't be read. */
  servingPrayerTeam(viewer: Viewer, group: GroupMembership): Promise<string | null>;
  /** The ids of the group's teams that give their members permissions; throws when it can't be read. */
  servingPermissionTeams(viewer: Viewer, group: GroupMembership): Promise<string[]>;
  servingTeamRoster(viewer: Viewer, group: GroupMembership, teamId: string): Promise<TeamRosterRead>;
  servingSetMember(person: { id: string; name: string }, team: { id: string; name: string }, member: boolean): Promise<ServingWriteResult>;
  servingSetLead(teamId: string, profileId: string, lead: boolean): Promise<ServingWriteResult>;
  /** Null for a team whose settings were never saved. */
  servingTeamSettings(viewer: Viewer, teamId: string): Promise<ServingTeamSettings | null>;
  servingSaveSettings(viewer: Viewer, teamId: string, input: ServingSettingsInput): Promise<ServingWriteResult>;
  /** Whether the team's chat is on; throws when it can't be read. */
  servingTeamChat(viewer: Viewer, teamId: string): Promise<boolean>;
  /** Turns the team's chat on or off: for its team lead, anyone who manages the group's teams, or a church admin. */
  servingSetTeamChat(teamId: string, on: boolean): Promise<ServingWriteResult>;
  /** Whether people can ask to join the team; throws when it can't be read. */
  servingTeamRequestsOpen(viewer: Viewer, teamId: string): Promise<boolean>;
  /** Turns "People can ask to join" on or off: for the team's lead or anyone who manages the group's teams. */
  servingSetTeamRequests(teamId: string, on: boolean): Promise<ServingWriteResult>;
  /** The requests to join the team that the viewer can answer, oldest first; throws when they can't be read. */
  servingTeamRequests(viewer: Viewer, group: GroupMembership, teamId: string): Promise<TeamRequest[]>;
  servingAskToJoin(teamId: string): Promise<ServingWriteResult>;
  /** Cancels the viewer's own waiting request. `askedAt` is the one on screen, so cancelling it twice is no error. */
  servingCancelRequest(teamId: string, askedAt: string): Promise<ServingWriteResult>;
  servingAnswerRequest(request: { id: string; name: string }, approve: boolean): Promise<TeamRequestAnswer>;
  /** How many people the open dates reach, by push or email; null when that couldn't be read. */
  servingEmailReach(teamId: string): Promise<number | null>;
  /**
   * The newest note sent with the team's open dates, while it shows; null when there is none or the
   * viewer may not see it. Throws when it can't be read.
   */
  servingTeamNote(viewer: Viewer, group: GroupMembership, teamId: string): Promise<TeamNote | null>;
  /** Sends the team its open dates through the web app, on their phones or by email. */
  servingEmailTeam(teamId: string, message: string): Promise<ServingWriteResult>;
  servingTeamsAdmin(viewer: Viewer, group: GroupMembership): Promise<ServingTeamsAdminRead>;
  /** Adds a team when `teamId` is null, at `nextOrder`; else saves it. */
  servingSaveTeam(groupId: string, teamId: string | null, form: TeamFormInput, nextOrder: number): Promise<ServingWriteResult>;
  servingDeleteTeam(groupId: string, teamId: string): Promise<ServingWriteResult>;
  /** Swaps two teams' places in the list. */
  servingMoveTeam(groupId: string, team: ServingTeamRow, other: ServingTeamRow): Promise<ServingWriteResult>;
  servingSaveLinkMode(viewer: Viewer, groupId: string, mode: ServingLinkMode): Promise<ServingWriteResult>;
  servingStats(viewer: Viewer, group: GroupMembership, start: string | null, end: string | null): Promise<ServingStatsRead>;
};

/** Whoever holds the group's Teams permission; a leader holds every permission. */
export function managesTeams(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("teams");
}
