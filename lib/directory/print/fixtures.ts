import type { ListedHousehold, ListedPerson } from "@/lib/directory/print/contactList";

/** A directory entry for the print tests, with nothing filled in. */
export const listedPerson = (id: string, first_name: string, last_name: string, extra: Partial<ListedPerson> = {}): ListedPerson => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  relationship: null,
  family_id: null,
  email: null,
  phone_mobile: null,
  phone_home: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: null,
  birth_day: null,
  ...extra,
});

export const listedHousehold = (id: string, family_name: string, extra: Partial<ListedHousehold> = {}): ListedHousehold => ({
  id,
  family_name,
  photo_url: null,
  phone_home: null,
  phone_profile_id: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  anniversary_month: null,
  anniversary_day: null,
  members: [],
  family_members_list: [],
  ...extra,
});

export const unclaimed = (id: string, first_name: string, last_name: string, relationship = "child") => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  relationship,
  claimed_profile_id: null as string | null,
});
