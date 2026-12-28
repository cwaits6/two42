import type { ChurchHousehold, ListedPerson, ListedPersonInput } from "@/data/churchHouseholdsBackend";
import { matchesSearch } from "@/shared/adminSearch";
import { birthdayErrors, MONTHS, type BirthdayErrors } from "@/shared/birthday";
import { isChildWithoutAccount } from "@/shared/household";
import type { HouseholdFormState } from "@/shared/householdForm";
import { nameFieldError } from "@/shared/nameField";
import { displayName } from "@/shared/names";
import { formatPhone, titleCaseName } from "@/shared/sanitize";

export type ListedRelationship = ListedPersonInput["relationship"];

/** The web's choices for someone listed without an account, in its order. */
export const LISTED_RELATIONSHIPS: { value: ListedRelationship; label: string }[] = [
  { value: "child", label: "Child" },
  { value: "spouse", label: "Spouse" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

const text = (value: string | number | null) => (value === null ? "" : String(value));

export function householdFormOf(household: ChurchHousehold | null): HouseholdFormState {
  return {
    family_name: household?.family_name ?? "",
    address_line1: household?.address_line1 ?? "",
    address_line2: household?.address_line2 ?? "",
    city: household?.city ?? "",
    state: household?.state ?? "",
    postal_code: household?.postal_code ?? "",
    phone_home: formatPhone(household?.phone_home ?? null),
    phone_profile_id: household?.phone_profile_id ?? null,
    anniversary_month: text(household?.anniversary_month ?? null),
    anniversary_day: text(household?.anniversary_day ?? null),
    anniversary_year: text(household?.anniversary_year ?? null),
  };
}

/** The households whose name, city, street or members match, as the web's search finds them. */
export function searchHouseholds(households: ChurchHousehold[], query: string): ChurchHousehold[] {
  return households.filter((h) => matchesSearch(query, [h.family_name, h.city, h.address_line1, ...h.members.map(displayName)]));
}

/** The household's address on one line, as the web's list shows it. */
export function addressLine(h: Pick<ChurchHousehold, "address_line1" | "address_line2" | "city" | "state" | "postal_code">): string | null {
  if (!h.address_line1) return null;
  return [h.address_line1, h.address_line2, h.city, h.state].filter(Boolean).join(", ") + (h.postal_code ? ` ${h.postal_code}` : "");
}

/** The household's listings that stand for someone of their own: one tied to a member without an account is that member again. */
export function listedPeople(people: ListedPerson[]): ListedPerson[] {
  return people.filter((p) => !p.isMemberWithoutAccount);
}

/** The listings tied to nobody. A tied one is already counted as a member, so a delete leaves it out. */
export function untiedPeople(people: ListedPerson[]): ListedPerson[] {
  return people.filter((p) => !p.claimed_profile_id);
}

/** The web's consequence sentence for deleting a household. */
export function deleteHouseholdConsequence(memberCount: number, withoutAccountCount: number): string {
  const parts: string[] = [];
  if (memberCount > 0) {
    parts.push(
      memberCount === 1 ? "Its 1 member is left without a household." : `Its ${memberCount} members are left without a household.`,
    );
  }
  if (withoutAccountCount > 0) {
    parts.push(
      withoutAccountCount === 1
        ? "The 1 person listed without an account is deleted."
        : `The ${withoutAccountCount} people listed without an account are deleted.`,
    );
  }
  parts.push("This can't be undone.");
  return parts.join(" ");
}

/** A listed person's line under their name: relationship, then birthday. */
export function listedDetail(person: ListedPerson): string {
  const relationship = LISTED_RELATIONSHIPS.find((r) => r.value === person.relationship)?.label ?? person.relationship;
  const birthday =
    person.birth_month && person.birth_day ? `${MONTHS[person.birth_month - 1]?.label} ${person.birth_day}` : null;
  return [relationship, birthday].filter(Boolean).join(" · ");
}

export type ListedPersonForm = {
  first_name: string;
  last_name: string;
  relationship: ListedRelationship;
  birth_month: string;
  birth_day: string;
  birth_year: string;
};

export type ListedPersonErrors = Partial<Record<"first_name" | "last_name", string>> & BirthdayErrors;

export function listedPersonFormOf(person: ListedPerson | null): ListedPersonForm {
  return {
    first_name: person?.first_name ?? "",
    last_name: person?.last_name ?? "",
    relationship: person && person.relationship !== "primary" ? person.relationship : "child",
    birth_month: text(person?.birth_month ?? null),
    birth_day: text(person?.birth_day ?? null),
    birth_year: text(person?.birth_year ?? null),
  };
}

/** Whether the form asks for a birth year: a child without an account has none. */
export function asksBirthYear(form: Pick<ListedPersonForm, "relationship">, person: Pick<ListedPerson, "claimed_profile_id" | "listed_as_adult"> | null): boolean {
  return !isChildWithoutAccount({ ...person, relationship: form.relationship });
}

/** What the web's Add someone form sends, or the errors it shows first. */
export function listedPersonInput(
  form: ListedPersonForm,
  person: Pick<ListedPerson, "claimed_profile_id" | "listed_as_adult"> | null,
  today: Date = new Date(),
): { input: ListedPersonInput } | { errors: ListedPersonErrors } {
  const first = titleCaseName(form.first_name);
  const last = titleCaseName(form.last_name);
  const year = asksBirthYear(form, person) ? form.birth_year.trim() : "";
  const errors: ListedPersonErrors = {};
  const firstError = nameFieldError(first, "first name", true);
  const lastError = nameFieldError(last, "last name", false);
  if (firstError) errors.first_name = firstError;
  if (lastError) errors.last_name = lastError;
  Object.assign(errors, birthdayErrors({ month: form.birth_month.trim(), day: form.birth_day.trim(), year }, today));
  if (Object.keys(errors).length > 0) return { errors };
  return {
    input: {
      first_name: first ?? "",
      last_name: last || null,
      relationship: form.relationship,
      birth_month: form.birth_month.trim() ? Number(form.birth_month) : null,
      birth_day: form.birth_day.trim() ? Number(form.birth_day) : null,
      birth_year: year ? Number(year) : null,
    },
  };
}

