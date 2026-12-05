import type { ServingCard } from "@/shared/servingCards";
import type { TeamDatesSettings } from "@/shared/servingDates";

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
};

/** A team's serving_team_settings row, as far as signing up reads it. */
export type ServingSettings = TeamDatesSettings & { enabled: boolean; extra_weeks: number };

/** What the Serving page reads about the group's teams. Maps are keyed by team id. */
export type ServingIndexRead = {
  /** Today in the church's time zone, "YYYY-MM-DD". */
  today: string;
  teams: ServingTeam[];
  settings: Record<string, ServingSettings>;
  /** Everyone on each team the viewer may read, people who never signed in left out. */
  rosters: Record<string, ServingRosterMember[]>;
  /** The viewer's own teams: true where they are the team lead. */
  memberships: Record<string, boolean>;
  /** Each team's dates from today on that someone has taken. */
  covered: Record<string, string[]>;
};

export type ServingSignup = {
  id: string;
  service_date: string;
  created_by: string | null;
  attendees: (ServingPerson & { id: string })[];
};

export type ServingTeamRead = {
  today: string;
  team: ServingTeam;
  /** Null for a team that has never had its sign-up settings saved. */
  settings: ServingSettings | null;
  /** The viewer's own row on the team; null when they are not on it. */
  membership: { is_leader: boolean } | null;
  /** The team's dates from today on. */
  dates: string[];
  signups: ServingSignup[];
  /** Sign-ups before the first date shown, newest first. */
  past: ServingSignup[];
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

export type ServingBackend = {
  /** Whether the Group tab lists Serving: the viewer is on a team in the group, or manages its teams. */
  servingOffered(viewer: Viewer, group: GroupMembership): Promise<boolean>;
  servingTeams(viewer: Viewer, group: GroupMembership): Promise<ServingIndexRead>;
  /** Null when the group has no such team, or it is a roster the viewer cannot open. */
  servingTeam(viewer: Viewer, group: GroupMembership, teamId: string): Promise<ServingTeamRead | null>;
  servingSignUp(input: ServingSignUpInput): Promise<ServingWriteResult>;
  servingChange(signupId: string, attendeeIds: string[]): Promise<ServingWriteResult>;
  servingCancel(signupId: string): Promise<ServingWriteResult>;
  /** Home's cards for the teams the viewer is on that have an open date; none for a leader. */
  servingHome(viewer: Viewer, group: GroupMembership): Promise<ServingCard[]>;
};

/** Whoever holds the group's Teams permission; a leader holds every permission. */
export function managesTeams(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("teams");
}
