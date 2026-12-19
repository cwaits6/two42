import type { CreateContactRecord, NewDate } from "expo-contacts";

import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { contactAnniversary, contactNote, contactNoteLine, type ContactSource } from "@/shared/contactDetails";
import { householdPhoneLabel, resolveAddress, showsHouseholdPhone } from "@/shared/directoryDates";

export interface ContactExtras {
  household: DirectoryHouseholdFull | null;
  source: ContactSource;
  /** A local file: neither platform's form takes a network address. */
  image: string | null;
  platform: "ios" | "android";
}

const some = <T>(rows: (T | null | undefined | false)[]): T[] | undefined => {
  const kept = rows.filter((row): row is T => Boolean(row));
  return kept.length > 0 ? kept : undefined;
};

const contactDate = (date: { year: number | null; month: number; day: number }) => ({
  ...(date.year ? { year: date.year } : {}),
  month: date.month,
  day: date.day,
});

/**
 * Everything the person's directory entry shows, as the phone's new-contact form takes it, from the
 * same rows and rules the entry renders with.
 *
 * iPhone: the form's create record drops `birthday` unpatched (see patches/), and a contact's note
 * needs Apple's contacts-notes entitlement, which the app does not have; the line saying where the
 * contact came from goes in the department instead, which the form shows under the job title.
 * Android: the form takes a birthday only as a dated event and a nickname only as an extra name.
 */
export function contactFromPerson(person: DirectoryPerson, extras: ContactExtras): CreateContactRecord {
  const { household, source, image, platform } = extras;
  const ios = platform === "ios";
  const preferred = person.preferred_name?.trim();
  const nickname = preferred && preferred !== person.first_name ? preferred : undefined;
  const phone = (label: string, number: string | null | undefined) => (number ? { label, number } : null);
  const address = resolveAddress(person, household);
  const birthday =
    person.birth_month && person.birth_day
      ? contactDate({ year: person.birth_year, month: person.birth_month, day: person.birth_day })
      : undefined;
  const anniversary = contactAnniversary(person, household);

  const contact: CreateContactRecord = {
    givenName: person.first_name ?? undefined,
    familyName: person.last_name ?? undefined,
    suffix: person.suffix?.trim() || undefined,
    nickname: ios ? nickname : undefined,
    extraNames: !ios && nickname ? [{ label: "default", name: nickname }] : undefined,
    image: image ?? undefined,
    company: person.employer ?? undefined,
    jobTitle: person.occupation ?? undefined,
    department: ios ? contactNoteLine(source) : undefined,
    note: ios ? undefined : contactNote(source),
    phones: some([
      phone("mobile", person.phone_mobile),
      phone("home", person.phone_home),
      household && showsHouseholdPhone(person, household) && phone(householdPhoneLabel(household), household.phone_home),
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
    birthday: ios ? birthday : undefined,
    dates: some<NewDate>([
      !ios && birthday && { label: "birthday", date: birthday },
      anniversary && { label: "anniversary", date: contactDate(anniversary) },
    ]),
  };
  return Object.fromEntries(Object.entries(contact).filter(([, value]) => value !== undefined)) as CreateContactRecord;
}
