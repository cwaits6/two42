import type { CreationAction } from "@/shared/groupCreation";

/** A route's `mode` as the form's kind. Anything unrecognised reads as a request, never as adding a group. */
export function formKind(mode: unknown): CreationAction["kind"] {
  return mode === "create" ? "create" : "request";
}

/** The people whose name contains every word typed, in the order given. */
export function matchingLeaders<T extends { name: string }>(choices: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return choices.filter((choice) => words.every((word) => choice.name.toLowerCase().includes(word)));
}
