import { personName } from "@/lib/serving/display";

/** How many photos a team's card shows before the count takes over. */
export const ROSTER_PHOTOS = 5;

/** "1 person", "12 people". */
export function peopleCount(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

type Lead = Parameters<typeof personName>[0] & { is_leader: boolean };

/** "Team lead: Ana Ruiz", or with several "Team leads: Ana Ruiz and 2 more"; null when the team has no lead. */
export function leadLine(members: Lead[]): string | null {
  const leads = members.filter((m) => m.is_leader);
  if (leads.length === 0) return null;
  const first = personName(leads[0]);
  return leads.length === 1 ? `Team lead: ${first}` : `Team leads: ${first} and ${leads.length - 1} more`;
}
