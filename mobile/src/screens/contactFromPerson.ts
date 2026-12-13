import type { CreateContactRecord } from "expo-contacts";

import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { householdPhoneLabel, resolveAddress, showsHouseholdPhone } from "@/shared/directoryDates";

/** One person's directory details as the phone's contact form takes them. */
export type PhoneContact = CreateContactRecord;

const entries = <T>(rows: (T | null)[]): T[] | undefined => {
  const kept = rows.filter((row): row is T => row !== null);
  return kept.length > 0 ? kept : undefined;
};

const date = (year: number | null, month: number, day: number) => (year ? { year, month, day } : { month, day });

/** The household's anniversary belongs to a couple, and shows only when there is a spouse. */
function anniversaryOf(person: DirectoryPerson, household: DirectoryHouseholdFull | null) {
  if (!household?.anniversary_month || !household.anniversary_day) return null;
  if (person.relationship !== "primary" && person.relationship !== "spouse") return null;
  const hasSpouse =
    household.members.some((m) => m.relationship === "spouse") ||
    household.family_members_list.some((fm) => fm.relationship === "spouse");
  return hasSpouse ? date(household.anniversary_year, household.anniversary_month, household.anniversary_day) : null;
}

/**
 * Every detail the person's directory entry shows, as the web's contact card
 * carries them: the household's phone and address where the entry shows those
 * in place of their own. Android's form takes a birthday and nickname only as
 * a dated event and an extra name. iOS gets no note, since a contact's note
 * needs an entitlement Apple grants per app.
 */
export function contactFromPerson(
  person: DirectoryPerson,
  household: DirectoryHouseholdFull | null,
  platform: "ios" | "android",
  image?: string,
): PhoneContact {
  const ios = platform === "ios";
  const preferred = person.preferred_name?.trim();
  const nickname = preferred && preferred !== person.first_name ? preferred : undefined;
  const phone = (label: string, number: string | null) => (number ? { label, number } : null);
  const householdPhone =
    household?.phone_home && showsHouseholdPhone(person, household)
      ? phone(householdPhoneLabel(household), household.phone_home)
      : null;
  const address = resolveAddress(person, household);
  const birthday =
    person.birth_month && person.birth_day ? date(person.birth_year, person.birth_month, person.birth_day) : null;
  const anniversary = anniversaryOf(person, household);

  const contact: PhoneContact = {
    givenName: person.first_name ?? undefined,
    familyName: person.last_name ?? undefined,
    suffix: person.suffix?.trim() || undefined,
    nickname: ios ? nickname : undefined,
    extraNames: !ios && nickname ? [{ label: "nickname", name: nickname }] : undefined,
    company: person.employer ?? undefined,
    jobTitle: person.occupation ?? undefined,
    image,
    phones: entries([
      phone("mobile", person.phone_mobile),
      phone("home", person.phone_home),
      householdPhone,
      phone("work", person.phone_work),
    ]),
    emails: person.email ? [{ label: "home", address: person.email }] : undefined,
    addresses: address
      ? [
          {
            label: "home",
            street: [address.line1, address.line2].filter(Boolean).join("\n"),
            city: address.city ?? undefined,
            state: address.state ?? undefined,
            postcode: address.postal ?? undefined,
          },
        ]
      : undefined,
    birthday: ios && birthday ? birthday : undefined,
    dates: entries([
      !ios && birthday ? { label: "birthday", date: birthday } : null,
      anniversary ? { label: "anniversary", date: anniversary } : null,
    ]),
    note: !ios && person.bio ? person.bio : undefined,
  };
  return Object.fromEntries(Object.entries(contact).filter(([, value]) => value !== undefined)) as PhoneContact;
}
