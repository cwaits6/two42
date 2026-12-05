import { ReadError, type Backend } from "@/data/backend";
import type { Announcement, Event, GroupMembership, Viewer } from "@/data/types";
import { logError } from "@/log";
import { ENDED_GRACE_MS, meetingEndMs } from "@/shared/meetings";
import { formatEventTime, formatInZone } from "@/shared/zone";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const NEWEST = 3;

export type InGroup<T> = { item: T; group: GroupMembership };

/** A card's published announcements and open prayer requests. */
export type GroupCounts = { announcements: number; prayers: number };

export type AllGroupsHome = {
  /** `counts` is null when either count couldn't be read, so the card never shows a zero it didn't count. */
  cards: { group: GroupMembership; next: Event | null; counts: GroupCounts | null }[];
  thisWeek: InGroup<Event>[];
  announcements: InGroup<Announcement>[];
  /** The church lists groups a member may ask to join, which shows Find a group. */
  discoveryOn: boolean;
};

type GroupReads = { group: GroupMembership; events: Event[]; announcements: Announcement[]; counts?: GroupCounts | null };

type HomeBackend = Pick<Backend, "upcomingEvents" | "announcements" | "announcementCounts" | "prayerWall" | "discoveryOn">;

/** A read the cards can do without: null, logged, when it fails. */
async function optional<T>(read: () => Promise<T>, step: string): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof ReadError)) logError("All groups count failed", error, { route: "/g/[groupId]", step });
    return null;
  }
}

/**
 * Every group's events and newest announcements; one failed read of those fails the whole Home.
 * The cards' counts and Find a group fail on their own, and are then left off.
 */
export async function readAllGroupsHome(
  backend: HomeBackend,
  viewer: Viewer,
  groups: readonly GroupMembership[],
  now: Date = new Date(),
): Promise<AllGroupsHome> {
  const [reads, announcementCounts, discoveryOn] = await Promise.all([
    Promise.all(
      groups.map(async (group) => {
        const [events, announcements, wall] = await Promise.all([
          backend.upcomingEvents(viewer, group.groupId, ENDED_GRACE_MS),
          backend.announcements(viewer, group.groupId, NEWEST),
          // Prayer text is sealed, so the open requests are counted from the web's prayer route.
          optional(() => backend.prayerWall(viewer, group.groupId), "prayer"),
        ]);
        return { group, events, announcements, wall };
      }),
    ),
    optional(() => backend.announcementCounts(viewer, groups.map((g) => g.groupId)), "announcements"),
    optional(() => backend.discoveryOn(viewer), "discovery"),
  ]);
  return {
    ...buildAllGroupsHome(
      reads.map(({ wall, ...read }) => ({
        ...read,
        counts:
          wall && announcementCounts
            ? { announcements: announcementCounts[read.group.groupId] ?? 0, prayers: wall.filter((r) => !r.is_answered).length }
            : null,
      })),
      now,
    ),
    discoveryOn: discoveryOn === true,
  };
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
export function buildAllGroupsHome(reads: readonly GroupReads[], now: Date): Omit<AllGroupsHome, "discoveryOn"> {
  const week = reads
    .flatMap(({ group, events }) => thisWeek(events, now).map((item) => ({ item, group })))
    .sort((a, b) => new Date(a.item.start_time).getTime() - new Date(b.item.start_time).getTime());
  const announcements = reads
    .flatMap(({ group, announcements: list }) => list.map((item) => ({ item, group })))
    .sort((a, b) => postedAt(b.item) - postedAt(a.item))
    .slice(0, NEWEST);
  return {
    cards: reads.map(({ group, events, counts }) => ({ group, next: nextEvent(events, now), counts: counts ?? null })),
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

/** "1 announcement · 3 prayer requests" */
export function countsLine(counts: GroupCounts): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${plural(counts.announcements, "announcement")} · ${plural(counts.prayers, "prayer request")}`;
}
