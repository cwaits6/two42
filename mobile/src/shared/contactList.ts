// Copied from lib/directory/print/contactList.ts in the web app; keep the two in step.
// The printed contact list, built from what the directory shows the viewer. Pure, and copied to
// mobile/src/shared/contactList.ts, so the web and the phone app print the same list.
import { displayName, initials } from "./names";
import { formatPhone } from "./sanitize";

export interface ContactListPerson {
  id: string;
  name: string;
  initials: string;
  /** Their own photo; null when they have none. */
  photo: string | null;
  phone: string | null;
  email: string | null;
  /** Month and day, e.g. "March 9". */
  birthday: string | null;
}

export interface ContactListEntry {
  id: string;
  /** The household's name, or the name of a person with no household. */
  title: string;
  /** Set only when everyone in the household is on the list; otherwise each person's own photo shows. */
  householdPhoto: string | null;
  people: ContactListPerson[];
  /** People only listed in the household, by name, after its members. */
  alsoListed: string[];
  homePhone: string | null;
  address: string | null;
  /** Month and day, e.g. "June 12". */
  anniversary: string | null;
}

export interface ContactList {
  groups: string[];
  churchName: string;
  /** The church's date, e.g. "December 26, 2026". */
  printedOn: string;
  entries: ContactListEntry[];
}

/** What the list reads of a person's directory entry. */
export interface ListedPerson {
  id: string;
  hidden?: true;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix?: string | null;
  avatar_url: string | null;
  relationship: string | null;
  family_id: string | null;
  email: string | null;
  phone_mobile: string | null;
  phone_home: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  birth_month: number | null;
  birth_day: number | null;
}

/** What the list reads of a household's directory entry. */
export interface ListedHousehold {
  id: string;
  family_name: string;
  photo_url: string | null;
  phone_home: string | null;
  phone_profile_id: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  anniversary_month: number | null;
  anniversary_day: number | null;
  members: { id: string; relationship: string | null }[];
  family_members_list: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    preferred_name: string | null;
    relationship: string | null;
    claimed_profile_id: string | null;
  }[];
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "March 9"; null when either part is missing or out of range. */
export function monthAndDay(month: number | null, day: number | null): string | null {
  if (!month || !day || !MONTH_NAMES[month - 1]) return null;
  return `${MONTH_NAMES[month - 1]} ${day}`;
}

/** "December 26, 2026" for the header's "Printed <date>". */
export function printedDate(day: { year: number; month: number; day: number }): string {
  return `${MONTH_NAMES[day.month - 1]} ${day.day}, ${day.year}`;
}

// The household entry's order in the directory.
const REL_ORDER: Record<string, number> = { primary: 0, spouse: 1, child: 2, parent: 3, sibling: 4 };
const relRank = (rel: string | null) => REL_ORDER[rel ?? ""] ?? 9;

interface Address {
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
}

function oneLineAddress(a: Address): string | null {
  if (!a.address_line1 && !a.city) return null;
  const region = [a.state, a.postal_code].filter(Boolean).join(" ");
  return [a.address_line1, a.address_line2, a.city, region].filter(Boolean).join(", ");
}

function listedPerson(p: ListedPerson): ContactListPerson {
  return {
    id: p.id,
    name: displayName(p),
    initials: initials(p),
    photo: p.avatar_url || null,
    phone: p.phone_mobile ? formatPhone(p.phone_mobile) : null,
    email: p.email || null,
    birthday: monthAndDay(p.birth_month, p.birth_day),
  };
}

const firstName = (p: ListedPerson) => p.preferred_name?.trim() || p.first_name?.trim() || "";
const compare = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/**
 * The list of the people the directory shows the viewer in the chosen groups. `people` holds only
 * those entries, so a person the directory hides is in no entry, by name or by photo. `counts` is
 * how many people each household has in all, seen or not: a household photo shows only when every
 * one of them is on the list, and a household with no count never shows it.
 */
export function buildContactList({
  people,
  households,
  counts,
  groups,
  churchName,
  printedOn,
}: {
  people: ListedPerson[];
  households: ListedHousehold[];
  counts: ReadonlyMap<string, number>;
  groups: string[];
  churchName: string;
  printedOn: string;
}): ContactList {
  const listed = new Map<string, ListedPerson>();
  for (const person of people) if (!person.hidden && !listed.has(person.id)) listed.set(person.id, person);
  const householdsById = new Map(households.map((h) => [h.id, h]));

  const inHousehold = new Map<string, ListedPerson[]>();
  const alone: ListedPerson[] = [];
  for (const person of listed.values()) {
    const household = person.family_id ? householdsById.get(person.family_id) : undefined;
    if (!household) alone.push(person);
    else inHousehold.set(household.id, [...(inHousehold.get(household.id) ?? []), person]);
  }

  const sortable: { key: string; first: string; entry: ContactListEntry }[] = [];

  for (const person of alone) {
    sortable.push({
      key: person.last_name?.trim() || displayName(person),
      first: firstName(person),
      entry: {
        id: person.id,
        title: displayName(person),
        householdPhoto: null,
        people: [listedPerson(person)],
        alsoListed: [],
        homePhone: person.phone_home ? formatPhone(person.phone_home) : null,
        address: oneLineAddress(person),
        anniversary: null,
      },
    });
  }

  for (const [householdId, members] of inHousehold) {
    const household = householdsById.get(householdId)!;
    // The view's own order first, so two people of one relationship keep the directory's order.
    const position = new Map(household.members.map((m, i) => [m.id, i]));
    const ordered = [...members].sort(
      (a, b) =>
        relRank(a.relationship) - relRank(b.relationship) ||
        (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity) ||
        compare(a.id, b.id),
    );
    const records = household.family_members_list;
    const alsoListed = records
      .filter((fm) => !fm.claimed_profile_id)
      .sort((a, b) => relRank(a.relationship) - relRank(b.relationship))
      .map((fm) => displayName(fm));
    const everyoneListed =
      counts.get(householdId) === members.length &&
      records.every((fm) => !fm.claimed_profile_id || listed.has(fm.claimed_profile_id));
    const hasSpouse =
      household.members.some((m) => m.relationship === "spouse") || records.some((fm) => fm.relationship === "spouse");
    sortable.push({
      key: household.family_name,
      first: firstName(ordered[0]),
      entry: {
        id: householdId,
        title: household.family_name,
        householdPhoto: household.photo_url && everyoneListed ? household.photo_url : null,
        people: ordered.map(listedPerson),
        alsoListed,
        // A number that reads through one person's mobile already prints on their line, when they are on the list.
        homePhone: household.phone_home && !household.phone_profile_id ? formatPhone(household.phone_home) : null,
        address: oneLineAddress(household) ?? oneLineAddress(ordered[0]),
        anniversary: hasSpouse ? monthAndDay(household.anniversary_month, household.anniversary_day) : null,
      },
    });
  }

  sortable.sort((a, b) => compare(a.key, b.key) || compare(a.first, b.first) || compare(a.entry.id, b.entry.id));
  return { groups, churchName, printedOn, entries: sortable.map((s) => s.entry) };
}
