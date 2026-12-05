import type { GroupRoster } from "@/data/directoryReads";
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { applyGenderFilter, genderCounts, type GenderFilter } from "@/shared/genderFilter";
import { searchablePeople } from "@/shared/householdPeople";
import { matchesQuery, sortKey } from "@/shared/memberSearch";
import { applyRosterFilter, isEmptyFilter, type RosterFilter, type RosterIndex } from "@/shared/rosterFilter";

/** Whether the roster read knows every team and label the filter chose, so applying the filter means what it says. */
export function rosterKnows(roster: Pick<GroupRoster, "teams" | "labels">, filter: RosterFilter): boolean {
  const teams = new Set(roster.teams.map((team) => team.id));
  const labels = new Set(roster.labels.map((label) => label.id));
  return [...filter.teamIds].every((id) => teams.has(id)) && [...filter.labelIds].every((id) => labels.has(id));
}

/**
 * The Members list in the web's order: the search, then the teams and labels
 * filter where one group is shown, then the gender choice, whose counts are of
 * the people the first two steps left.
 */
export function membersList(input: {
  people: readonly DirectoryPerson[];
  query: string;
  /** The one group shown, or null for a scope that joins several. */
  scopedGroupId: string | null;
  filter: RosterFilter;
  index: RosterIndex | null;
  gender: GenderFilter;
}): { list: DirectoryPerson[]; counts: Record<GenderFilter, number>; filtering: boolean } {
  const q = input.query.trim().toLowerCase();
  const searched = q ? input.people.filter((person) => matchesQuery(person, q)) : [...input.people];
  const rostered = input.scopedGroupId && input.index ? applyRosterFilter(searched, input.filter, input.index) : searched;
  return {
    list: applyGenderFilter(rostered, input.gender).sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    counts: genderCounts(rostered),
    filtering: input.gender !== "all" || (input.scopedGroupId !== null && !isEmptyFilter(input.filter)),
  };
}

/** Households found by their name or by anyone in them the member can see. */
export function householdsList(households: readonly DirectoryHouseholdFull[], query: string): DirectoryHouseholdFull[] {
  const q = query.trim().toLowerCase();
  const matches = (household: DirectoryHouseholdFull) =>
    !q ||
    household.family_name.toLowerCase().includes(q) ||
    searchablePeople(household).some((person) =>
      [person.first_name, person.last_name, person.preferred_name].filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  return households.filter(matches).sort((a, b) => a.family_name.localeCompare(b.family_name));
}

export function membersEmptyMessage(input: { inAGroup: boolean; filtering: boolean; query: string }): string {
  if (!input.inAGroup) return "You are not in a group yet.";
  if (input.filtering) return "No one matches these filters.";
  return input.query.trim() ? "No members match your search." : "No members to show.";
}

export function householdsEmptyMessage(input: { inAGroup: boolean; query: string }): string {
  if (!input.inAGroup) return "You are not in a group yet.";
  return input.query.trim() ? "No households match your search." : "No households to show.";
}

/** The gender choice's labels, each with how many people it would show. */
export function genderOptions(counts: Record<GenderFilter, number>): { value: GenderFilter; label: string }[] {
  return [
    { value: "all", label: `All (${counts.all})` },
    { value: "male", label: `Male (${counts.male})` },
    { value: "female", label: `Female (${counts.female})` },
  ];
}
