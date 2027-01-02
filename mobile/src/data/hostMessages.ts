import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { MessageChoice, MessageCount, MessageResult, ReceivedMessage, SentMessage } from "@/shared/hostMessages";

import { ReadError } from "./backend";
import { callWeb, field } from "./householdWrites";

const ROUTE = "/g/[groupId]/calendar/[id]";
// Longer than the web app's own limit on a send, so its answer is never cut off.
const SEND_TIMEOUT_MS = 70_000;

/** Every message about a date for a host, or the ones sent to the member. */
export type EventMessages = { view: "sent"; rows: SentMessage[] } | { view: "received"; rows: ReceivedMessage[] };

/** What a host sends. `requestId` stays the same while the same message is tried again, so it goes once. */
export type NewHostMessage = { date: string; choice: MessageChoice; message: string; requestId: string };

export type SendOutcome =
  | { status: "sent"; result: MessageResult }
  /** Nobody could get it any more, so nothing was sent. */
  | { status: "nobody"; count: MessageCount }
  | { status: "failed" };

/**
 * Messages from an event's hosts. `eventId` is the event the page shows, and `date` the day its
 * answers are saved under. Reads throw ReadError when they couldn't be made.
 */
export type HostMessagesBackend = {
  hostMessageCount(eventId: string, date: string, choice: MessageChoice): Promise<MessageCount>;
  sendHostMessage(eventId: string, message: NewHostMessage): Promise<SendOutcome>;
  eventMessages(eventId: string, date: string, isHost: boolean): Promise<EventMessages>;
  /** Where a message's date is now: null for one that isn't the member's, and no event once the date is gone. */
  hostMessagePlace(messageId: string): Promise<{ eventId: string | null; occurrence: string | null } | null>;
  /** The member's own address, which replies to their messages go to; null when their account has none. */
  ownAddress(): Promise<string | null>;
};

const isCount = (value: unknown): value is number => typeof value === "number";

export function createSupabaseHostMessages(client: SupabaseClient): HostMessagesBackend {
  async function read<T>(step: string, args?: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(step, args);
    if (error) throw new ReadError(logError("Messages from hosts read failed", error, { route: ROUTE, step }), error);
    return data as T;
  }

  return {
    async hostMessageCount(eventId, date, choice) {
      const step = "event_message_count";
      const rows = await read<MessageCount[] | null>(step, { _event_id: eventId, _date: date, _choice: choice });
      if (!rows?.[0]) throw new ReadError(logError("Message count was empty", { code: "no_rows" }, { route: ROUTE, step }), { code: "no_rows" });
      return rows[0];
    },

    async sendHostMessage(eventId, message) {
      const context = { route: ROUTE, step: "messages", ids: { event: eventId } };
      try {
        const answer = await callWeb(client, `/api/events/${eventId}/messages`, { method: "POST", body: JSON.stringify(message) }, SEND_TIMEOUT_MS);
        const body = answer === "signedOut" ? null : answer.body;
        const [sent, waiting, missed, unreachable] = ["sent", "waiting", "missed", "unreachable"].map((key) => field(body, key));
        if (isCount(sent) && isCount(waiting) && isCount(missed)) return { status: "sent", result: { sent, waiting, missed } };
        if (field(body, "nobody") === true && isCount(unreachable)) return { status: "nobody", count: { people: 0, unreachable } };
        logError("Host message refused", { status: answer === "signedOut" ? 401 : answer.status }, context);
      } catch (error) {
        logError("Host message failed", error, context);
      }
      return { status: "failed" };
    },

    async eventMessages(eventId, date, isHost) {
      const args = { _event_id: eventId, _date: date };
      return isHost
        ? { view: "sent", rows: (await read<SentMessage[] | null>("event_messages_sent", args)) ?? [] }
        : { view: "received", rows: (await read<ReceivedMessage[] | null>("event_messages_received", args)) ?? [] };
    },

    async hostMessagePlace(messageId) {
      const rows = await read<{ event_id: string | null; occurrence: string | null }[] | null>("event_message_place", { _message_id: messageId });
      const place = rows?.[0];
      return place ? { eventId: place.event_id, occurrence: place.occurrence } : null;
    },

    async ownAddress() {
      return (await read<string | null>("get_own_email"))?.trim() || null;
    },
  };
}
