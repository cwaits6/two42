// Copied from components/directory/memberSearch.ts in the web app; keep the two in step.
import { displayName, hasName, type NameParts } from "@/shared/names";

export function sortKey(m: NameParts): string {
  return `${m.last_name ?? ""} ${m.preferred_name ?? m.first_name ?? ""}`.trim().toLowerCase();
}

/** Whether a trimmed, lower-cased query is in the person's names as stored or in the name lists show. */
export function matchesQuery(m: NameParts, q: string): boolean {
  const stored = [m.first_name, m.last_name, m.preferred_name].filter(Boolean).join(" ");
  const shown = hasName(m) ? displayName(m) : "";
  return [stored, shown].some((name) => name.toLowerCase().includes(q));
}
