import type { DirectoryPerson } from "@/data/types";

function sortKey(p: Pick<DirectoryPerson, "last_name" | "preferred_name" | "first_name">): string {
  return `${p.last_name ?? ""} ${p.preferred_name ?? p.first_name ?? ""}`.trim().toLowerCase();
}

function matches(p: DirectoryPerson, q: string): boolean {
  return [p.first_name, p.last_name, p.preferred_name].filter(Boolean).join(" ").toLowerCase().includes(q);
}

/** Everyone the viewer can read who isn't in the group, by last name, narrowed by the search as on the web. */
export function addCandidates(people: DirectoryPerson[], inGroup: ReadonlySet<string>, query: string): DirectoryPerson[] {
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => !inGroup.has(p.id) && (!q || matches(p, q)))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

/** The list's empty sentence. */
export function noCandidatesMessage(query: string, groupName: string): string {
  return query.trim() ? "No one matches your search." : `Everyone you can see is already in ${groupName}.`;
}
