import type { DirectoryPerson } from "@/data/types";

/** One person's directory details as the phone's contact form takes them. */
export interface PhoneContact {
  givenName?: string;
  familyName?: string;
  nickname?: string;
  suffix?: string;
  company?: string;
  phones?: { label: string; number: string }[];
  emails?: { label: string; address: string }[];
  addresses?: { label: string; street: string; city?: string; state?: string; postcode?: string }[];
  birthday?: { year?: number; month: number; day: number };
}

const entries = <T>(rows: (T | null)[]): T[] | undefined => {
  const kept = rows.filter((row): row is T => row !== null);
  return kept.length > 0 ? kept : undefined;
};

/**
 * The same fields the web's contact card download carries, from the same row:
 * what the directory already shows of this person, and nothing of their
 * household's. The bio is left out, since a contact's note needs an
 * entitlement Apple grants per app.
 */
export function contactFromPerson(person: DirectoryPerson): PhoneContact {
  const preferred = person.preferred_name?.trim();
  const phone = (label: string, number: string | null) => (number ? { label, number } : null);
  const street = [person.address_line1, person.address_line2].filter(Boolean).join(" ");
  const contact: PhoneContact = {
    givenName: person.first_name ?? undefined,
    familyName: person.last_name ?? undefined,
    nickname: preferred && preferred !== person.first_name ? preferred : undefined,
    suffix: person.suffix?.trim() || undefined,
    company: person.employer ?? person.occupation ?? undefined,
    phones: entries([phone("mobile", person.phone_mobile), phone("home", person.phone_home), phone("work", person.phone_work)]),
    emails: person.email ? [{ label: "home", address: person.email }] : undefined,
    addresses:
      person.address_line1 || person.city
        ? [
            {
              label: "home",
              street,
              city: person.city ?? undefined,
              state: person.state ?? undefined,
              postcode: person.postal_code ?? undefined,
            },
          ]
        : undefined,
    birthday:
      person.birth_month && person.birth_day
        ? { ...(person.birth_year ? { year: person.birth_year } : {}), month: person.birth_month, day: person.birth_day }
        : undefined,
  };
  return Object.fromEntries(Object.entries(contact).filter(([, value]) => value !== undefined)) as PhoneContact;
}
