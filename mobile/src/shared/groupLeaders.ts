// Copied from components/admin/groupLeaders.ts in the web app; keep the two in step.
import { displayName } from "./names";

export interface LeaderPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
}

/** One group's people as the leaders dialog needs them. */
export interface LeaderRoster {
  /** Everyone in the church directory the admin can name, sorted by name. */
  people: LeaderPerson[];
  /** profile_id → the person's role in this group, for current members only. */
  roles: ReadonlyMap<string, "leader" | "member">;
}

export interface Candidate {
  person: LeaderPerson;
  inGroup: boolean;
}

function sortKey(p: LeaderPerson): string {
  return `${p.last_name ?? ""} ${p.first_name ?? ""}`.trim();
}

/** By last name, then first; a profile with no name at all sorts last. */
export function byName(a: LeaderPerson, b: LeaderPerson): number {
  const [ka, kb] = [sortKey(a), sortKey(b)];
  if (!ka || !kb) return Number(!ka) - Number(!kb);
  return ka.localeCompare(kb);
}

export function leadersOf(roster: LeaderRoster): LeaderPerson[] {
  return roster.people.filter((p) => roster.roles.get(p.id) === "leader");
}

/**
 * Everyone who could be named a leader: the group's own members first, then
 * the rest of the directory, narrowed by a name search.
 */
export function leaderCandidates(roster: LeaderRoster, query: string): Candidate[] {
  const q = query.trim().toLowerCase();
  const matches = (p: LeaderPerson) =>
    !q ||
    [p.first_name, p.last_name, p.preferred_name, displayName(p)]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q);
  const candidates = roster.people
    .filter((p) => roster.roles.get(p.id) !== "leader" && matches(p))
    .map((person) => ({ person, inGroup: roster.roles.has(person.id) }));
  return [...candidates.filter((c) => c.inGroup), ...candidates.filter((c) => !c.inGroup)];
}
