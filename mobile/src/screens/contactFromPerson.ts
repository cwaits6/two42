import type { CreateContactRecord, NewDate } from "expo-contacts";

import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import {
  appleRelationLabel,
  contactAnniversary,
  contactNote,
  contactRelatedNames,
  type ContactSource,
} from "@/shared/contactDetails";
import { householdPhoneLabel, resolveAddress, showsHouseholdPhone } from "@/shared/directoryDates";
import { displayName } from "@/shared/names";

export interface ContactExtras {
  household: DirectoryHouseholdFull | null;
  source: ContactSource;
  /** A local file: neither platform's form takes a network address. */
  image: string | null;
  platform: "ios" | "android";
  /** The directory's people, for the gender of each household member; a gender not found takes the neutral label. */
  people?: Pick<DirectoryPerson, "id" | "gender">[];
  /** Write the note on iPhone too: only once the app has Apple's contacts-notes entitlement. */
  iphoneNote?: boolean;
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
 * needs Apple's contacts-notes entitlement, so the note is left off unless `iphoneNote` says the app has
 * it. Where the contact came from never goes in another field: department and company are the person's
 * own work. Related names take Apple's own labels where it has them.
 * Android: the form takes a birthday only as a dated event and a nickname only as an extra name; a
 * relation label Android has no type for is kept as a custom label. Android has no social profile
 * kind, so each is a website labelled with the service, which it keeps as a custom label.
 */
export function contactFromPerson(person: DirectoryPerson, extras: ContactExtras): CreateContactRecord {
  const { household, source, image, platform, people = [], iphoneNote = false } = extras;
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
  const relatedNames = contactRelatedNames(
    person,
    household,
    (id) => people.find((p) => p.id === id)?.gender ?? null,
    displayName,
  );

  const website = person.website_url?.startsWith("https://") ? person.website_url : null;
  const socials = person.social_profiles ?? [];

  const contact: CreateContactRecord = {
    givenName: person.first_name ?? undefined,
    familyName: person.last_name ?? undefined,
    suffix: person.suffix?.trim() || undefined,
    phoneticGivenName: person.phonetic_first_name ?? undefined,
    phoneticFamilyName: person.phonetic_last_name ?? undefined,
    nickname: ios ? nickname : undefined,
    extraNames: !ios && nickname ? [{ label: "default", name: nickname }] : undefined,
    image: image ?? undefined,
    company: person.employer ?? undefined,
    jobTitle: person.occupation ?? undefined,
    note: ios && !iphoneNote ? undefined : contactNote(source),
    phones: some([
      phone("mobile", person.phone_mobile),
      phone("home", person.phone_home),
      household && showsHouseholdPhone(person, household) && phone(householdPhoneLabel(household), household.phone_home),
      phone("work", person.phone_work),
    ]),
    emails: some([
      person.email ? { label: "home", address: person.email } : null,
      person.work_email ? { label: "work", address: person.work_email } : null,
    ]),
    urlAddresses: some([
      website ? { label: person.website_kind === "business" ? "work" : "homepage", url: website } : null,
      ...(ios ? [] : socials.map((social) => ({ label: social.name, url: social.url }))),
    ]),
    // The link was built on the server from the username, on the service's own domain.
    socialProfiles: ios
      ? some(socials.map((social) => ({ label: social.name, service: social.name, username: social.username, url: social.url })))
      : undefined,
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
    relations: some(
      relatedNames.map(({ name, label }) => ({ name, label: ios ? (appleRelationLabel(label) ?? label) : label })),
    ),
  };
  return Object.fromEntries(Object.entries(contact).filter(([, value]) => value !== undefined)) as CreateContactRecord;
}
