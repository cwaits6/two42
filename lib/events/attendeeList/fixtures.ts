import { NO_ASKS, NO_HOST_DETAILS } from "@/lib/events/answerDetails";
import { attendeeLists, type AttendeePerson } from "@/lib/events/attendees";
import { byLastName } from "@/lib/events/coHosts";
import { NO_HEAD_COUNT_SETTINGS } from "@/lib/events/headCounts";
import type { EventItem, EventItemList, ItemHousehold, ItemSignUp } from "@/lib/events/items";
import { waitingList } from "@/lib/events/spots";
import { householdLabels, listingOf, type HostRead } from "./list";

// Made-up answers for the attendee list's tests.

export function person(id: string, first: string, last: string, family_id: string | null = null): AttendeePerson {
  return { id, first_name: first, last_name: last, preferred_name: null, suffix: null, avatar_url: null, family_id };
}

export const item = (id: string, name: string): EventItem => ({
  id, name, needed: 1, taken: 1, is_every_date: false, is_own_date: false, is_member_added: false, can_edit: true,
});

const signUp = (item_id: string, rest: Partial<ItemSignUp>): ItemSignUp => ({
  id: `${item_id}-${rest.profile_id ?? rest.household?.id}`, item_id, profile_id: null, avatar_url: null, household: null, note: null,
  first_name: null, last_name: null, preferred_name: null, suffix: null, is_mine: false, is_ours: false, is_assigned: false, ...rest,
});

export const ownSignUp = (item_id: string, who: AttendeePerson, note: string | null = null): ItemSignUp =>
  signUp(item_id, { profile_id: who.id, first_name: who.first_name, last_name: who.last_name, note });

/** `is_shared_name` is what the page's own read says of the whole group, which the list never uses. */
export const householdSignUp = (
  item_id: string,
  household: Pick<ItemHousehold, "id" | "name"> & Partial<ItemHousehold>,
  note: string | null = null,
): ItemSignUp => signUp(item_id, { household: { is_shared_name: true, adults: ["Wrong"], signer: null, ...household }, note });

export const itemList = (items: EventItem[] = [], signups: ItemSignUp[] = []): EventItemList => ({
  can_change: true, is_host: true, repeats: false, members_add_items: false, sees_names: true, my_household: null, items, signups,
});

type Status = "yes" | "maybe" | "no";

/** A host's read, with which of the people it names are the group's. */
export type GroupRead = HostRead & { group: AttendeePerson[] };

/** A host's read of `answers`: a status, or a number for a place on the waiting list. */
export function hostRead({
  group = [],
  outside = [],
  answers = {},
  ...rest
}: Partial<HostRead> & {
  group?: AttendeePerson[];
  outside?: AttendeePerson[];
  answers?: Record<string, Status | number>;
}): GroupRead {
  const replies = new Map(
    Object.entries(answers).map(([id, a]) => [
      id,
      typeof a === "number" ? { status: "yes", waiting_order: a } : { status: a, waiting_order: null },
    ]),
  );
  const everyone = [...group, ...outside];
  return {
    title: "Fall Picnic",
    start: "2026-10-04T16:00:00Z",
    end: "2026-10-04T18:00:00Z",
    isCancelled: false,
    timeZone: "America/New_York",
    groupName: "Young Couples",
    lists: attendeeLists(replies, group, outside),
    waiting: waitingList(replies, [...everyone].sort(byLastName), rest.counts),
    everyone,
    counts: [],
    settings: NO_HEAD_COUNT_SETTINGS,
    asks: NO_ASKS,
    details: NO_HOST_DETAILS,
    items: itemList(),
    ...rest,
    group,
  };
}

/** The listing and its household names, with every adult a primary unless said otherwise. */
export function listed(read: GroupRead, households: Record<string, string> = {}, relationships: Record<string, string> = {}) {
  const listing = listingOf(read, new Map(Object.entries(households)));
  const known = new Map(read.everyone.map((p) => [p.id, relationships[p.id] ?? "primary"]));
  return { listing, labels: householdLabels(listing, read.group, known) };
}
