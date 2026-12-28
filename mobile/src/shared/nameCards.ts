// Copied from lib/directory/print/nameCards.ts in the web app; keep the two in step.
// The printed name cards: who gets one, in what order, and which slot of a sheet each takes. Pure,
// so the phone app can print the same cards.
import { displayName, initials } from "./names";

/** All that is known of a person here, so a hidden person's card holds nothing else of them. */
export interface NameCard {
  name: string;
  initials: string;
  photo: string | null;
  /** The chosen groups they are in, A to Z; empty when only one group is chosen. */
  groups: string[];
}

export interface NameCardPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
}

const compare = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
const firstName = (p: NameCardPerson) => p.preferred_name?.trim() || p.first_name?.trim() || "";

/**
 * One card for each of `people` on a chosen group's roster, by last name, then the first name the
 * directory shows. `people` may name someone twice; the first entry is used.
 */
export function buildNameCards({
  groups,
  rosters,
  people,
}: {
  groups: { id: string; name: string }[];
  rosters: ReadonlyMap<string, readonly string[]>;
  people: readonly NameCardPerson[];
}): NameCard[] {
  const groupNames = new Map<string, string[]>();
  for (const { id, name } of groups) {
    for (const personId of new Set(rosters.get(id) ?? [])) {
      groupNames.set(personId, [...(groupNames.get(personId) ?? []), name]);
    }
  }
  const once = new Map<string, NameCardPerson>();
  for (const person of people) if (groupNames.has(person.id) && !once.has(person.id)) once.set(person.id, person);

  return [...once.values()]
    .sort(
      (a, b) =>
        compare(a.last_name?.trim() ?? "", b.last_name?.trim() ?? "") ||
        compare(firstName(a), firstName(b)) ||
        compare(a.id, b.id),
    )
    .map((person) => ({
      name: displayName(person),
      initials: initials(person),
      photo: person.avatar_url || null,
      groups: groups.length > 1 ? groupNames.get(person.id)!.sort(compare) : [],
    }));
}

export const CARDS_ACROSS = 2;
export const CARDS_DOWN = 4;
export const CARDS_PER_SHEET = CARDS_ACROSS * CARDS_DOWN;

/** A sheet's slots, row by row; null is an empty one. */
export type NameCardSheet = (NameCard | null)[];

/** The cards in sheets of exactly CARDS_PER_SHEET slots, the last one filled out with empty ones. */
export function nameCardSheets(cards: readonly NameCard[]): NameCardSheet[] {
  const sheets: NameCardSheet[] = [];
  for (let i = 0; i < cards.length; i += CARDS_PER_SHEET) {
    sheets.push(Array.from({ length: CARDS_PER_SHEET }, (_, slot) => cards[i + slot] ?? null));
  }
  return sheets;
}

/** The back of a sheet flipped on its long edge: each row's columns swap, empty slots included. */
export function mirrored(sheet: NameCardSheet): NameCardSheet {
  return sheet.map((_, slot) => sheet[slot % CARDS_ACROSS === 0 ? slot + 1 : slot - 1]);
}
