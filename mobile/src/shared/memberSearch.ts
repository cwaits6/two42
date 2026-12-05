// Copied from components/directory/tabs/MembersTab.tsx in the web app; keep the two in step.
import type { DirectoryPerson as DirectoryProfile } from "@/data/types";

export function sortKey(m: DirectoryProfile): string {
  return `${m.last_name ?? ""} ${m.preferred_name ?? m.first_name ?? ""}`.trim().toLowerCase();
}

export function matchesQuery(m: DirectoryProfile, q: string): boolean {
  return [m.first_name, m.last_name, m.preferred_name]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(q);
}
