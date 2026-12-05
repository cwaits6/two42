import type { AboutPerson } from "@/data/about";

export type LeaderActionKind = "edit" | "up" | "down" | "remove";

/** What a Leadership entry's menu offers, in order: moving stops at either end of the list. */
export function leaderActions(index: number, count: number): { kind: LeaderActionKind; label: string }[] {
  return [
    { kind: "edit" as const, label: "Edit" },
    ...(index > 0 ? [{ kind: "up" as const, label: "Move up" }] : []),
    ...(index < count - 1 ? [{ kind: "down" as const, label: "Move down" }] : []),
    { kind: "remove" as const, label: "Remove from page" },
  ];
}

/** The group's members who are not yet listed, narrowed to those whose name holds the search text. */
export function visibleCandidates(candidates: AboutPerson[], taken: string[], query: string): AboutPerson[] {
  const listed = new Set(taken);
  const available = candidates.filter((c) => !listed.has(c.id));
  const q = query.trim().toLowerCase();
  if (!q) return available;
  // Each full name is searched on its own, so "Bob Smith" finds Robert "Bob" Smith.
  const fullName = (given: string | null, last: string | null) => [given, last].filter(Boolean).join(" ");
  return available.filter((c) =>
    [fullName(c.first_name, c.last_name), fullName(c.preferred_name, c.last_name)].some((name) =>
      name.toLowerCase().includes(q),
    ),
  );
}
