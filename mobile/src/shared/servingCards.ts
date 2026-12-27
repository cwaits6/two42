// Copied from lib/groups/groupHome.ts in the web app; keep the two in step.
import { groupPath } from "./groupPath";
import { TEAM_REQUEST_COPY, requestToDoTitle } from "./teamRequests";
import { daysUntil, formatMonthDay, formatServingDate, teamServiceDates, type TeamDatesSettings } from "./servingDates";

export const MAX_SERVING_CARDS = 2;

export type ServingTeamRow = TeamDatesSettings & { team_id: string; teams: { name: string } };

export type ServingSignupRow = {
  team_id: string;
  service_date: string;
  teams: { name: string };
  serving_signup_attendees: { profile_id: string }[];
};

/** The requests to join one team that wait on the viewer's answer. */
export type TeamRequestCount = { team_id: string; name: string; count: number };

export type ServingCard = {
  teamId: string;
  title: string;
  detail: string;
  signedUp: boolean;
  href: string;
};

export type TeamCoverage = {
  teamId: string;
  name: string;
  openCount: number;
  nextOpen: string;
  mineInWindow: boolean;
};

export function teamCoverage(
  teams: ServingTeamRow[],
  signups: ServingSignupRow[],
  userId: string,
  today: string,
): TeamCoverage[] {
  return teams
    .flatMap((team) => {
      const window = teamServiceDates(team, today);
      const onTeam = signups.filter(
        (s) => s.team_id === team.team_id && window.includes(s.service_date),
      );
      const covered = new Set(onTeam.map((s) => s.service_date));
      const open = window.filter((date) => !covered.has(date));
      if (open.length === 0) return [];
      return [
        {
          teamId: team.team_id,
          name: team.teams.name,
          openCount: open.length,
          nextOpen: open[0],
          mineInWindow: onTeam.some((s) =>
            s.serving_signup_attendees.some((a) => a.profile_id === userId),
          ),
        },
      ];
    })
    .sort((a, b) => a.nextOpen.localeCompare(b.nextOpen) || a.name.localeCompare(b.name));
}

export function servingCards(
  coverage: TeamCoverage[],
  myTeamIds: string[],
  groupId: string,
  today: string,
): ServingCard[] {
  return coverage
    .filter((team) => myTeamIds.includes(team.teamId))
    .slice(0, MAX_SERVING_CARDS)
    .map((team) => {
      const next = formatServingDate(team.nextOpen, today);
      return {
        teamId: team.teamId,
        title: team.openCount === 1 ? `${team.name} needs someone` : `${team.name} needs people`,
        detail:
          team.openCount === 1
            ? `1 open date · ${next}`
            : `${team.openCount} open dates · next is ${next}`,
        signedUp: team.mineInWindow,
        href: groupPath(groupId, `/serving/${team.teamId}`),
      };
    });
}

/** A set block's lead gets the To do this many days before its last date. */
export const MORE_DATES_NOTICE_DAYS = 14;

export type DraftRow = { id: string; title: string };

export type TodoRow = {
  kind: "join" | "team-request" | "serving" | "announcement";
  key: string;
  title: string;
  detail: string;
  href: string;
};

/** The teams on set dates whose last date is near: the lead has to set more. */
export function needsMoreDates(teams: ServingTeamRow[], today: string): ServingTeamRow[] {
  return teams.filter(
    (team) =>
      team.schedule === "set" &&
      team.date_to !== null &&
      daysUntil(team.date_to, today) >= 0 &&
      daysUntil(team.date_to, today) <= MORE_DATES_NOTICE_DAYS,
  );
}

export function moreDatesRows(teams: ServingTeamRow[], groupId: string, today: string): TodoRow[] {
  return needsMoreDates(teams, today).map((team) => ({
    kind: "serving",
    key: `serving-dates-${team.team_id}`,
    title: `${team.teams.name} needs more dates`,
    detail: `Last date is ${formatMonthDay(team.date_to!, today)}`,
    href: groupPath(groupId, `/serving/${team.team_id}`),
  }));
}

/** One row for each team with waiting requests, for whoever can answer them. */
export function teamRequestRows(teams: readonly TeamRequestCount[], groupId: string): TodoRow[] {
  return teams
    .filter((team) => team.count > 0)
    .map((team) => ({
      kind: "team-request",
      key: `team-request-${team.team_id}`,
      title: requestToDoTitle(team.count, team.name),
      detail: TEAM_REQUEST_COPY.toDoDetail,
      href: groupPath(groupId, `/serving/${team.team_id}`),
    }));
}

export function todoRows(
  pendingJoinCount: number,
  teamRequests: readonly TeamRequestCount[],
  coverage: TeamCoverage[],
  servingTeams: ServingTeamRow[],
  drafts: DraftRow[],
  groupId: string,
  today: string,
): TodoRow[] {
  const rows: TodoRow[] = [];
  if (pendingJoinCount > 0) {
    rows.push({
      kind: "join",
      key: "join",
      title:
        pendingJoinCount === 1 ? "1 person asked to join" : `${pendingJoinCount} people asked to join`,
      detail: "Approve or decline",
      href: groupPath(groupId, "/settings/requests"),
    });
  }
  rows.push(...teamRequestRows(teamRequests, groupId));
  rows.push(...moreDatesRows(servingTeams, groupId, today));
  for (const team of coverage) {
    rows.push({
      kind: "serving",
      key: `serving-${team.teamId}`,
      title: `${team.name} has ${team.openCount} open date${team.openCount === 1 ? "" : "s"}`,
      detail: `Next is ${formatServingDate(team.nextOpen, today)}`,
      href: groupPath(groupId, `/serving/${team.teamId}`),
    });
  }
  if (drafts.length > 0) {
    rows.push({
      kind: "announcement",
      key: "announcement",
      title: `${drafts.length} announcement${drafts.length === 1 ? "" : "s"} to publish`,
      detail: drafts[0].title,
      href: groupPath(groupId, "/announcements"),
    });
  }
  return rows;
}
