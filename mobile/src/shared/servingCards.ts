// Copied from lib/groups/groupHome.ts in the web app; keep the two in step.
import { groupPath } from "./groupPath";
import { formatServingDate, teamServiceDates, type TeamDatesSettings } from "./servingDates";

export const MAX_SERVING_CARDS = 2;

export type ServingTeamRow = TeamDatesSettings & { team_id: string; teams: { name: string } };

export type ServingSignupRow = {
  team_id: string;
  service_date: string;
  teams: { name: string };
  serving_signup_attendees: { profile_id: string }[];
};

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
