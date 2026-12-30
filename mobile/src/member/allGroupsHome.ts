import { ReadError, type Backend } from "@/data/backend";
import type { HomeDates } from "@/data/cancelledEvents";
import type { Announcement, Event, GroupMembership, Viewer } from "@/data/types";
import { logError } from "@/log";
import type { CancelledNotice } from "@/shared/cancelledNotices";
import { ENDED_GRACE_MS, meetingEndMs } from "@/shared/meetings";
import type { PartRead } from "@/shared/unreadParts";
import { formatEventTime, formatInZone } from "@/shared/zone";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const NEWEST = 3;

export type InGroup<T> = { item: T; group: GroupMembership };

/** A card's published announcements and open prayer requests. */
export type GroupCounts = { announcements: number; prayers: number };

export type AllGroupsHome = {
  /** `counts` is null when either count couldn't be read, so the card never shows a zero it didn't count. */
  cards: { group: GroupMembership; next: Event | null; counts: GroupCounts | null }[];
  /** Each group's cancelled dates in the next 7 days, soonest first. */
  notices: InGroup<CancelledNotice>[];
  thisWeek: InGroup<Event>[];
  announcements: InGroup<Announcement>[];
  /** The church lists groups a member may ask to join, which shows Find a group. */
  discoveryOn: boolean;
} & PartRead;

type GroupReads = { group: GroupMembership; announcements: Announcement[]; counts?: GroupCounts | null } & HomeDates;

type HomeBackend = Pick<Backend, "homeDates" | "announcements" | "announcementCounts" | "openPrayerCounts" | "discoveryOn">;

/** How long Home waits on a read it can do without before showing the page without it. */
export const OPTIONAL_READ_DEADLINE_MS = 4000;

/** A read the cards can do without: null, logged, when it fails or is still pending at the deadline. */
async function optional<T>(read: () => Promise<T>, step: string): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      logError("All groups read timed out", { code: "timeout" }, { route: "/g/[groupId]", step });
      resolve(null);
    }, OPTIONAL_READ_DEADLINE_MS);
  });
  const attempt = read().catch((error: unknown) => {
    if (!(error instanceof ReadError)) logError("All groups count failed", error, { route: "/g/[groupId]", step });
    return null;
  });
  try {
    return await Promise.race([attempt, late]);
  } finally {
    clearTimeout(timer);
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
  const groupIds = groups.map((g) => g.groupId);
  const [reads, announcementCounts, prayerCounts, discoveryOn] = await Promise.all([
    Promise.all(
      groups.map(async (group) => {
        const [dates, announcements] = await Promise.all([
          backend.homeDates(viewer, group.groupId, ENDED_GRACE_MS),
          backend.announcements(viewer, group.groupId, NEWEST),
        ]);
        return { group, ...dates, announcements };
      }),
    ),
    optional(() => backend.announcementCounts(viewer, groupIds), "announcements"),
    optional(() => backend.openPrayerCounts(viewer, groupIds), "prayer"),
    optional(() => backend.discoveryOn(viewer), "discovery"),
  ]);
  return {
    ...buildAllGroupsHome(
      reads.map((read) => ({
        ...read,
        counts:
          announcementCounts && prayerCounts
            ? { announcements: announcementCounts[read.group.groupId] ?? 0, prayers: prayerCounts[read.group.groupId] ?? 0 }
            : null,
      })),
      now,
    ),
    discoveryOn: discoveryOn === true,
    ...(discoveryOn === null ? { unreadParts: ["discoveryOn"] } : {}),
  };
}

/** A card whose counts couldn't be read again keeps the ones it showed. */
export function keepCounts(shown: AllGroupsHome, next: AllGroupsHome): AllGroupsHome {
  const before = new Map(shown.cards.map(({ group, counts }) => [group.groupId, counts]));
  return { ...next, cards: next.cards.map((card) => ({ ...card, counts: card.counts ?? before.get(card.group.groupId) ?? null })) };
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
 * The web's All groups Home: a card per group with its next event, the cancelled dates and the week's events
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
    notices: reads
      .flatMap(({ group, notices }) => notices.map((item) => ({ item, group })))
      .sort((a, b) => a.item.at - b.item.at),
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
