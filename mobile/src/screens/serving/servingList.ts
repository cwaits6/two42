import type { ServingIndexRead, ServingRosterMember, ServingTeam } from "@/data/servingBackend";
import { formatServingDate, teamServiceDates } from "@/shared/servingDates";
import { personName } from "@/shared/servingDisplay";

export type TeamCard = {
  id: string;
  name: string;
  color: string | null;
  /** The viewer is the team's lead. */
  lead: boolean;
  /** The lines under the name, in order. */
  lines: string[];
  /** Whether the card opens the team's page. */
  opens: boolean;
  members: ServingRosterMember[];
  /** A roster team with nobody on it says so; a sign-up team leaves the roster out. */
  showEmptyRoster: boolean;
};

export type ServingList = { signUp: TeamCard[]; roster: TeamCard[] };

/** "3 of 8 dates covered · next open Sun, Nov 8", from the dates in the team's window. */
export function coverageLine(window: string[], covered: Set<string>, today: string): string {
  const coveredCount = window.filter((d) => covered.has(d)).length;
  const nextOpen = window.find((d) => !covered.has(d));
  const summary = `${coveredCount} of ${window.length} dates covered`;
  return nextOpen ? `${summary} · next open ${formatServingDate(nextOpen, today)}` : summary;
}

/** Team leads first, then by name. */
export function sortRoster(members: ServingRosterMember[]): ServingRosterMember[] {
  return [...members].sort((a, b) =>
    a.is_leader !== b.is_leader ? (a.is_leader ? -1 : 1) : personName(a).localeCompare(personName(b)),
  );
}

const lines = (...all: (string | null | false | undefined)[]) => all.filter((line): line is string => !!line);

/**
 * The Serving page's two lists: teams people sign up for, and teams that are
 * a roster only. A team lead also sees their own team with sign-ups off,
 * since its card is their way to it.
 */
export function servingList(read: ServingIndexRead, manages: boolean): ServingList {
  const enabled = (team: ServingTeam) => read.settings[team.id]?.enabled === true;
  const lead = (team: ServingTeam) => read.memberships[team.id] === true;
  const member = (team: ServingTeam) => team.id in read.memberships;
  const members = (team: ServingTeam) => sortRoster(read.rosters[team.id] ?? []);

  const signUp = read.teams.filter(enabled).map((team): TeamCard => {
    const window = teamServiceDates(read.settings[team.id], read.today);
    return {
      id: team.id,
      name: team.name,
      color: team.color,
      lead: lead(team),
      lines: lines(
        coverageLine(window, new Set(read.covered[team.id] ?? []), read.today),
        member(team) && !lead(team) && "You're on this team",
        !member(team) && !manages && "Team members sign up",
      ),
      opens: true,
      members: members(team),
      showEmptyRoster: false,
    };
  });

  const roster = read.teams
    .filter((team) => !enabled(team) && (team.is_serving_role || lead(team)))
    .map(
      (team): TeamCard => ({
        id: team.id,
        name: team.name,
        color: team.color,
        lead: lead(team),
        lines: lines(team.description, member(team) && !lead(team) && "You're on this team"),
        opens: manages || lead(team),
        members: members(team),
        showEmptyRoster: true,
      }),
    );

  return { signUp, roster };
}
