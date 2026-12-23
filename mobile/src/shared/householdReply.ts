// Copied from lib/events/householdReply.ts in the web app; keep the two in step.
import { displayName, type NameParts } from "./names";
import type { RsvpStatus } from "@/data/types";

/** Someone an answer can be for: the member, or a person of their household in the event's group. */
export type HouseholdPerson = NameParts & { id: string };

/** Each person's answer to one date; nobody's entry, or null, is no answer. */
export type HeldStatuses = Readonly<Record<string, RsvpStatus | null | undefined>>;

const SUMMARY_ORDER: readonly RsvpStatus[] = ["yes", "maybe", "no"];

/** The answer every chosen person holds; null when they differ, when one has none, or when nobody is chosen. */
export function shownStatus(statuses: HeldStatuses, chosenIds: readonly string[]): RsvpStatus | null {
  if (chosenIds.length === 0) return null;
  const first = statuses[chosenIds[0]] ?? null;
  return chosenIds.every((id) => (statuses[id] ?? null) === first) ? first : null;
}

/** What a tap saves: the answer picked, or none when it is the one shown. */
export function nextStatus(shown: RsvpStatus | null, picked: RsvpStatus): RsvpStatus | null {
  return shown === picked ? null : picked;
}

export function firstName(person: HouseholdPerson): string {
  return person.preferred_name?.trim() || person.first_name?.trim() || displayName(person);
}

/** The member first, then everyone else by first name. */
export function householdOrder<P extends HouseholdPerson>(people: readonly P[], viewerId: string): P[] {
  return [...people].sort(
    (a, b) =>
      Number(b.id === viewerId) - Number(a.id === viewerId) ||
      firstName(a).localeCompare(firstName(b)) ||
      displayName(a).localeCompare(displayName(b)) ||
      a.id.localeCompare(b.id),
  );
}

/** "You", "You and Chloe", "You, Chloe and Sam". */
export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One entry for each answer someone in the household holds, in the order Going, Maybe, Can't go. */
export function householdSummary(
  statuses: HeldStatuses,
  viewerId: string,
  people: readonly HouseholdPerson[],
): { status: RsvpStatus; names: string }[] {
  const ordered = householdOrder(people, viewerId);
  return SUMMARY_ORDER.flatMap((status) => {
    const held = ordered.filter((person) => statuses[person.id] === status);
    if (held.length === 0) return [];
    return [{ status, names: joinNames(held.map((p) => (p.id === viewerId ? "You" : firstName(p)))) }];
  });
}
