// Copied from lib/events/attendees.ts in the web app; keep the two in step.
import { byLastName, type HostPerson } from "./coHosts";
import type { RsvpStatus } from "@/data/types";

export const SHOW_ATTENDEES_LABEL = "Let the group see who's coming";
export const SHOW_ATTENDEES_HELP =
  "When off, members see how many people are going, not who. Hosts always see the attendee list.";

export type AttendeeListKey = "going" | "maybe" | "no" | "noReply";

/** The host's lists, in the order they show. A household's people sit together only where `byHousehold` is set. */
export const ATTENDEE_LISTS: readonly { key: AttendeeListKey; heading: string; byHousehold: boolean }[] = [
  { key: "going", heading: "Going", byHousehold: true },
  { key: "maybe", heading: "Maybe", byHousehold: true },
  { key: "no", heading: "Can't go", byHousehold: false },
  { key: "noReply", heading: "No reply yet", byHousehold: false },
];

/** `family_id` is null for someone with no household, and for someone hidden from the directory. */
export interface AttendeePerson extends HostPerson {
  family_id: string | null;
}

/** `count` can pass `people`: an answer whose name the viewer can't read counts and has no row. */
export interface AttendeeList<P = AttendeePerson> {
  count: number;
  people: P[];
}

export type AttendeeLists<P = AttendeePerson> = Record<AttendeeListKey, AttendeeList<P>>;

const LIST_OF: Record<RsvpStatus, AttendeeListKey> = { yes: "going", maybe: "maybe", no: "no" };

/**
 * Everyone by their answer to one date. `replies` is what repliesForDate()
 * returns, `members` the event's group, and `others` the people who answered,
 * have left the group since, and can still be named.
 */
export function attendeeLists<P extends AttendeePerson>(
  replies: ReadonlyMap<string, { status: string }>,
  members: readonly P[],
  others: readonly P[] = [],
): AttendeeLists<P> {
  const lists: AttendeeLists<P> = {
    going: { count: 0, people: [] },
    maybe: { count: 0, people: [] },
    no: { count: 0, people: [] },
    noReply: { count: 0, people: [] },
  };
  for (const { status } of replies.values()) lists[LIST_OF[status as RsvpStatus]].count += 1;
  const memberIds = new Set(members.map((p) => p.id));
  for (const person of [...members, ...others.filter((p) => !memberIds.has(p.id))].sort(byLastName)) {
    const reply = replies.get(person.id);
    if (!reply) {
      if (!memberIds.has(person.id)) continue;
      lists.noReply.count += 1;
      lists.noReply.people.push(person);
    } else {
      lists[LIST_OF[reply.status as RsvpStatus]].people.push(person);
    }
  }
  return lists;
}

/** "3 going", "2 maybe", "1 can't go" and "8 no reply yet", each left out when it is none. */
export function countParts(counts: { going: number; maybe: number; no?: number; noReply?: number }): string[] {
  const { going, maybe, no = 0, noReply = 0 } = counts;
  return [
    ...(going > 0 ? [`${going} going`] : []),
    ...(maybe > 0 ? [`${maybe} maybe`] : []),
    ...(no > 0 ? [`${no} can't go`] : []),
    ...(noReply > 0 ? [`${noReply} no reply yet`] : []),
  ];
}

export const countLine = (counts: Parameters<typeof countParts>[0]) => countParts(counts).join(" · ");

/** People by household, in the order each one's first person comes; someone with none is an entry of their own. */
export function householdEntries<P extends { id: string; family_id: string | null }>(
  people: readonly P[],
): { key: string; people: P[] }[] {
  const entries = new Map<string, P[]>();
  for (const person of people) {
    const key = person.family_id ?? person.id;
    const held = entries.get(key);
    if (held) held.push(person);
    else entries.set(key, [person]);
  }
  return [...entries].map(([key, together]) => ({ key, people: together }));
}
