// Copied from lib/directory/contactDetails.ts in the web app; keep the two in step.
// What a saved contact carries beyond the entry's own fields; mobile/src/shared/contactDetails.ts copies it, so it imports nothing.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

/** The church's calendar day at `now`, so a contact saved late in the evening carries the church's date. */
export function churchDay(now: Date, timeZone: string): CalendarDay {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

export interface ContactSource {
  savedOn: CalendarDay;
  /** The group whose directory the contact was saved from; null from the church-wide directory. */
  groupName: string | null;
  churchName: string;
}

function whereFrom({ groupName, churchName }: ContactSource): string {
  if (groupName && churchName) return `${groupName} at ${churchName}`;
  return groupName || churchName;
}

/** The contact's notes: "Added from two42 on Dec 17, 2026", then "<group> at <church>". */
export function contactNote(source: ContactSource): string {
  const { year, month, day } = source.savedOn;
  return [`Added from two42 on ${MONTHS[month - 1]} ${day}, ${year}`, whereFrom(source)].filter(Boolean).join("\n");
}

interface AnniversaryHousehold {
  anniversary_month: number | null;
  anniversary_day: number | null;
  anniversary_year: number | null;
  members: { relationship: string | null }[];
  family_members_list: { relationship: string | null }[];
}

/**
 * The household's anniversary as a contact date, for the primary or spouse of a household the
 * directory shows it on: one with a spouse, the same rule as the household entry.
 */
export function contactAnniversary(
  person: { relationship: string | null },
  household: AnniversaryHousehold | null,
): { year: number | null; month: number; day: number } | null {
  if (!household?.anniversary_month || !household.anniversary_day) return null;
  if (person.relationship !== "primary" && person.relationship !== "spouse") return null;
  const hasSpouse =
    household.members.some((m) => m.relationship === "spouse") ||
    household.family_members_list.some((m) => m.relationship === "spouse");
  if (!hasSpouse) return null;
  return { year: household.anniversary_year, month: household.anniversary_month, day: household.anniversary_day };
}

export type ContactGender = "male" | "female";

/** A relationship's label for a woman, for a man, and when no gender is set. */
type Kin = readonly [female: string, male: string, unknown: string];

const PARTNER: Kin = ["wife", "husband", "spouse"];
const CHILD: Kin = ["daughter", "son", "child"];
const PARENT: Kin = ["mother", "father", "parent"];
const PARENT_IN_LAW: Kin = ["mother-in-law", "father-in-law", "parent-in-law"];
const SIBLING: Kin = ["sister", "brother", "sibling"];
const SIBLING_IN_LAW: Kin = ["sister-in-law", "brother-in-law", "sibling-in-law"];
const GRANDPARENT: Kin = ["grandmother", "grandfather", "grandparent"];
const AUNT_UNCLE: Kin = ["aunt", "uncle", "aunt or uncle"];
const CHILD_IN_LAW: Kin = ["daughter-in-law", "son-in-law", "child-in-law"];
const GRANDCHILD: Kin = ["granddaughter", "grandson", "grandchild"];
const NIECE_NEPHEW: Kin = ["niece", "nephew", "niece or nephew"];

/**
 * How `other` relates to `saved`, from each one's relationship to the household's primary. A pair
 * with "other" in it, or one the household can't place, has none.
 */
function kin(saved: string | null, other: string | null): Kin | null {
  const couple = (r: string | null) => r === "primary" || r === "spouse";
  switch (saved) {
    case "primary":
    case "spouse":
      if (couple(other)) return other !== saved ? PARTNER : null;
      if (other === "child") return CHILD;
      if (other === "parent") return saved === "primary" ? PARENT : PARENT_IN_LAW;
      if (other === "sibling") return saved === "primary" ? SIBLING : SIBLING_IN_LAW;
      return null;
    case "child":
      if (couple(other)) return PARENT;
      if (other === "child") return SIBLING;
      if (other === "parent") return GRANDPARENT;
      if (other === "sibling") return AUNT_UNCLE;
      return null;
    case "parent":
      if (other === "primary") return CHILD;
      if (other === "spouse") return CHILD_IN_LAW;
      if (other === "child") return GRANDCHILD;
      return null;
    case "sibling":
      if (other === "primary") return SIBLING;
      if (other === "spouse") return SIBLING_IN_LAW;
      if (other === "child") return NIECE_NEPHEW;
      return null;
    default:
      return null;
  }
}

/** The word a contact shows for how `other` relates to `saved`; null when there is none. */
export function relationLabel(saved: string | null, other: string | null, gender: ContactGender | null): string | null {
  const labels = kin(saved, other);
  if (!labels) return null;
  return gender === "female" ? labels[0] : gender === "male" ? labels[1] : labels[2];
}

/**
 * Apple's system relation label for `label`, as expo-contacts names it ("mother-in-law" is
 * "motherInLaw"); null for the two-word labels, which Apple has no label for and keep as written.
 */
export function appleRelationLabel(label: string): string | null {
  if (label.includes(" ")) return null;
  return label.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
}

interface RelationPerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix?: string | null;
  relationship: string | null;
}

interface RelationHousehold {
  members: RelationPerson[];
  family_members_list: (RelationPerson & { claimed_profile_id: string | null })[];
}

export interface RelatedName {
  name: string;
  label: string;
}

/**
 * Everyone else the household entry lists, each named and labelled from `person`'s side. The
 * household rows come from the directory views, so a person hidden from the viewer is not in them.
 */
export function contactRelatedNames(
  person: { id: string; relationship: string | null },
  household: RelationHousehold | null,
  genderOf: (id: string) => ContactGender | null,
  nameOf: (other: RelationPerson) => string,
): RelatedName[] {
  if (!household) return [];
  const others = [
    ...household.members.filter((m) => m.id !== person.id).map((m) => ({ m, gender: genderOf(m.id) })),
    // Someone listed without an account who has since signed up shows as their profile instead.
    ...household.family_members_list.filter((m) => !m.claimed_profile_id).map((m) => ({ m, gender: null })),
  ];
  return others.flatMap(({ m, gender }) => {
    const label = relationLabel(person.relationship, m.relationship, gender);
    return label ? [{ name: nameOf(m), label }] : [];
  });
}
