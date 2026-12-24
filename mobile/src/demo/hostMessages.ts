import type { EventDetail } from "@/data/backend";
import { ReadError } from "@/data/backend";
import type { HostMessagesBackend } from "@/data/hostMessages";
import type { Event, ReplySummary } from "@/data/types";
import type { MessageChoice, MessageCount } from "@/shared/hostMessages";

type Name = { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };
type Reader = { isOwn: boolean; about: string[] };
type Message = {
  id: string;
  requestId: string;
  eventId: string;
  date: string;
  senderId: string;
  choice: MessageChoice;
  body: string;
  sentAt: string;
  people: number;
  readers: Map<string, Reader>;
};

/** A message the demo starts with. */
export type SeededMessage = Omit<Message, "requestId" | "people" | "readers"> & { readers: Record<string, Reader> };

/** The people of a date in one choice, from what its host sees of everyone's answers. */
function inChoice({ goingNames, maybeNames = [], host, waiting }: ReplySummary, choice: MessageChoice): string[] {
  const ids = (people: readonly { id?: string }[]) => people.flatMap(({ id }) => (id ? [id] : []));
  const lists = { going: ids(goingNames), maybe: ids(maybeNames), no: ids(host?.noNames ?? []), no_reply: ids(host?.noReplyNames ?? []) };
  return choice === "everyone"
    ? [...Object.values(lists).flat(), ...(waiting?.entries ?? []).flatMap((entry) => ids(entry.people))]
    : lists[choice];
}

/** Messages sent about each date, held under the event or its series. Every one that is sent arrives. */
export function createDemoHostMessages({
  events,
  seeded,
  me,
  detail,
  signsIn,
  household,
  inGroup,
  named,
  address,
}: {
  events: Event[];
  seeded: SeededMessage[];
  me: () => string;
  /** The event as the signed-in person reads it on `date`; null when it isn't open to them. */
  detail: (event: Event, date: string) => Promise<EventDetail | null>;
  signsIn: (id: string) => boolean;
  /** Everyone in the person's household, themselves included. */
  household: (id: string) => string[];
  inGroup: (groupId: string, id: string) => boolean;
  named: (id: string) => Name;
  address: (id: string) => string | null;
}): HostMessagesBackend {
  const messages: Message[] = seeded.map((m) => ({ ...m, requestId: m.id, people: Object.keys(m.readers).length, readers: new Map(Object.entries(m.readers)) }));
  const eventOf = (eventId: string) => events.find((e) => e.id === eventId);
  const rootOf = (eventId: string) => eventOf(eventId)?.series_id ?? eventId;
  const about = (eventId: string, date: string) =>
    messages.filter((m) => m.eventId === rootOf(eventId) && m.date === date).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const fields = ({ id, body, sentAt, senderId }: Message) => ({ id, body, sent_at: sentAt, ...named(senderId) });
  const isHost = async (eventId: string, date: string) => {
    const event = eventOf(eventId);
    const read = event ? await detail(event, date) : null;
    return event && read?.access.canEdit ? { event, read } : null;
  };

  async function audience(eventId: string, date: string, choice: MessageChoice) {
    const host = await isHost(eventId, date);
    const replies = host?.read.replies;
    if (!host || !replies || replies === "unavailable") throw new ReadError("demo");
    const readers = new Map<string, Reader>();
    const reader = (id: string) => {
      const held = readers.get(id) ?? { isOwn: false, about: [] };
      readers.set(id, held);
      return held;
    };
    let unreachable = 0;
    for (const id of new Set(inChoice(replies, choice))) {
      if (id === me()) continue;
      if (signsIn(id)) {
        reader(id).isOwn = true;
        continue;
      }
      const home = household(id).filter((other) => other !== id && signsIn(other) && inGroup(host.event.group_id, other));
      const reached = home.filter((other) => other !== me());
      for (const other of reached) reader(other).about.push(id);
      if (home.length === 0) unreachable += 1;
    }
    return { readers, count: { people: readers.size, unreachable } satisfies MessageCount };
  }

  return {
    async hostMessageCount(eventId, date, choice) {
      return (await audience(eventId, date, choice)).count;
    },
    async sendHostMessage(eventId, { date, choice, message, requestId }) {
      const sent = messages.find((m) => m.requestId === requestId);
      if (sent) return { status: "sent", result: { sent: sent.people, waiting: 0, missed: 0 } };
      const chosen = await audience(eventId, date, choice).catch(() => null);
      if (!chosen) return { status: "failed" };
      const { readers, count } = chosen;
      if (readers.size === 0) return { status: "nobody", count };
      messages.push({
        id: requestId,
        requestId,
        eventId: rootOf(eventId),
        date,
        senderId: me(),
        choice,
        body: message,
        sentAt: new Date().toISOString(),
        people: readers.size,
        readers,
      });
      return { status: "sent", result: { sent: readers.size, waiting: 0, missed: 0 } };
    },
    async eventMessages(eventId, date, asHost) {
      if (asHost) {
        if (!(await isHost(eventId, date))) throw new ReadError("demo");
        return { view: "sent", rows: about(eventId, date).map((m) => ({ ...fields(m), choice: m.choice, people: m.people })) };
      }
      return {
        view: "received",
        rows: about(eventId, date).flatMap((m) => {
          const own = m.readers.get(me());
          return own
            ? [{ ...fields(m), is_own: own.isOwn, about_names: own.about.map((id) => named(id).preferred_name ?? named(id).first_name) }]
            : [];
        }),
      };
    },
    async hostMessagePlace(messageId) {
      const message = messages.find((m) => m.id === messageId);
      if (!message) return null;
      const event = eventOf(message.eventId);
      const host = event ? await isHost(event.id, message.date) : null;
      if (!host && !message.readers.has(me())) return null;
      return { eventId: event?.id ?? null, occurrence: event?.recurrence_frequency ? `${message.date}T12:00:00Z` : null };
    },
    async ownAddress() {
      return address(me());
    },
  };
}
