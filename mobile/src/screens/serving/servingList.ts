import type { ServingIndexRead, ServingRosterMember, ServingTeam } from "@/data/servingBackend";
import { formatServingDate, teamServiceDates } from "@/shared/servingDates";
import { personName } from "@/shared/servingDisplay";
import { requestCardLine } from "@/shared/teamRequests";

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

/** How many of a team's people the card shows a photo for. */
export const CARD_AVATARS = 5;

export function peopleCount(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

/** "Team lead: Ana Ruiz", or the first lead and how many more; null for a team with no lead. */
export function leadLine(members: ServingRosterMember[]): string | null {
  const leads = members.filter((m) => m.is_leader);
  if (leads.length === 0) return null;
  const first = personName(leads[0]);
  return leads.length === 1 ? `Team lead: ${first}` : `Team leads: ${first} and ${leads.length - 1} more`;
}

export const EMPTY_ROSTER = "No one is on this team yet.";

/** A card's roster in words: the count and the lead line, never each name. */
export function rosterSummary(card: Pick<TeamCard, "members" | "showEmptyRoster">): string[] {
  if (card.members.length === 0) return card.showEmptyRoster ? [EMPTY_ROSTER] : [];
  const lead = leadLine(card.members);
  return lead ? [peopleCount(card.members.length), lead] : [peopleCount(card.members.length)];
}

const lines = (...all: (string | null | false | undefined)[]) => all.filter((line): line is string => !!line);

/**
 * The Serving page's two lists: teams people sign up for, and the rest. With
 * sign-ups off a team is listed for the people on it, the people who can edit
 * it, everyone while it takes requests, and a person whose request waits:
 * the card is their way to the team's page.
 */
export function servingList(read: ServingIndexRead, manages: boolean): ServingList {
  const access = (team: ServingTeam) => read.access[team.id];
  const enabled = (team: ServingTeam) => access(team)?.signups_on === true;
  const lead = (team: ServingTeam) => read.memberships[team.id] === true;
  const member = (team: ServingTeam) => team.id in read.memberships;
  const members = (team: ServingTeam) => sortRoster(read.rosters[team.id] ?? []);
  const onTeam = (team: ServingTeam) => member(team) && !lead(team) && "You're on this team";
  const request = (team: ServingTeam) => requestCardLine(team.join_requests_open, access(team));

  const signUp = read.teams.filter(enabled).map((team): TeamCard => {
    // Read only by someone who sees the team's dates.
    const settings = access(team)?.sees_dates ? read.settings[team.id] : undefined;
    return {
      id: team.id,
      name: team.name,
      color: team.color,
      lead: lead(team),
      lines: lines(
        settings && coverageLine(teamServiceDates(settings, read.today), new Set(read.covered[team.id] ?? []), read.today),
        onTeam(team),
        request(team),
      ),
      opens: access(team)?.can_open === true,
      members: members(team),
      showEmptyRoster: false,
    };
  });

  const roster = read.teams
    .filter(
      (team) =>
        !enabled(team) &&
        (team.is_serving_role || manages || member(team) || team.join_requests_open || !!access(team)?.request_asked_at),
    )
    .map(
      (team): TeamCard => ({
        id: team.id,
        name: team.name,
        color: team.color,
        lead: lead(team),
        lines: lines(team.description, onTeam(team), request(team)),
        opens: access(team)?.can_open === true,
        members: members(team),
        showEmptyRoster: true,
      }),
    );

  return { signUp, roster };
}
