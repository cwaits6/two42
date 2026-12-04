import type { Backend } from "@/data/backend";
import type { Announcement, Event, GroupMembership, Viewer } from "@/data/types";
import { ENDED_GRACE_MS, meetingEndMs } from "@/shared/meetings";
import { formatEventTime, formatInZone } from "@/shared/zone";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const NEWEST = 3;

export type InGroup<T> = { item: T; group: GroupMembership };

export type AllGroupsHome = {
  cards: { group: GroupMembership; next: Event | null }[];
  thisWeek: InGroup<Event>[];
  announcements: InGroup<Announcement>[];
};

type GroupReads = { group: GroupMembership; events: Event[]; announcements: Announcement[] };

/** Every group's events and newest announcements; one failed read fails the whole Home. */
export async function readAllGroupsHome(
  backend: Pick<Backend, "upcomingEvents" | "announcements">,
  viewer: Viewer,
  groups: readonly GroupMembership[],
  now: Date = new Date(),
): Promise<AllGroupsHome> {
  const reads = await Promise.all(
    groups.map(async (group) => {
      const [events, announcements] = await Promise.all([
        backend.upcomingEvents(viewer, group.groupId, ENDED_GRACE_MS),
        backend.announcements(viewer, group.groupId, NEWEST),
      ]);
      return { group, events, announcements };
    }),
  );
  return buildAllGroupsHome(reads, now);
}

/** Home's "This week" on either Home: events still to start, within seven days. One under way is not listed. */
export function thisWeek<T extends Pick<Event, "start_time">>(events: readonly T[], now: Date): T[] {
  const from = now.getTime();
  return events.filter((event) => {
    const start = new Date(event.start_time).getTime();
    return start >= from && start < from + WEEK_MS;
  });
}

/** A group card's "Next" event: the first in start order that has not been over for longer than the grace. */
export function nextEvent(events: readonly Event[], now: Date): Event | null {
  return events.find((event) => meetingEndMs(event.start_time, event.end_time) + ENDED_GRACE_MS > now.getTime()) ?? null;
}

/**
 * The web's All groups Home: a card per group with its next event, the week's events
 * across the groups in start order, and the newest announcements across them.
 */
export function buildAllGroupsHome(reads: readonly GroupReads[], now: Date): AllGroupsHome {
  const week = reads
    .flatMap(({ group, events }) => thisWeek(events, now).map((item) => ({ item, group })))
    .sort((a, b) => new Date(a.item.start_time).getTime() - new Date(b.item.start_time).getTime());
  const announcements = reads
    .flatMap(({ group, announcements: list }) => list.map((item) => ({ item, group })))
    .sort((a, b) => postedAt(b.item) - postedAt(a.item))
    .slice(0, NEWEST);
  return {
    cards: reads.map(({ group, events }) => ({ group, next: nextEvent(events, now) })),
    thisWeek: week,
    announcements,
  };
}

function postedAt(announcement: Announcement): number {
  return new Date(announcement.published_at ?? announcement.created_at).getTime();
}

/** "Next: Tuesday · 7:00 PM", or "No upcoming events". */
export function nextLine(event: Event | null, zone: string): string {
  if (!event) return "No upcoming events";
  const weekday = formatInZone(event.start_time, zone, { weekday: "long" });
  return `Next: ${weekday} · ${formatEventTime(event.start_time, zone)}`;
}
