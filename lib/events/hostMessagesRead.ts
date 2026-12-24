import type { ReceivedMessage, SentMessage } from "@/lib/events/hostMessages";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

export type EventMessages =
  | { view: "sent"; rows: SentMessage[]; failed: boolean }
  | { view: "received"; rows: ReceivedMessage[]; failed: boolean };

/** One date's messages: all of them for a host, and for anyone else the ones sent to them. */
export async function getEventMessages(eventId: string, date: string, isHost: boolean): Promise<EventMessages> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(isHost ? "event_messages_sent" : "event_messages_received", {
    _event_id: eventId,
    _date: date,
  });
  if (error) logError("Failed to load the messages about an event", error, { ids: { event: eventId } });
  const failed = !!error;
  return isHost
    ? { view: "sent", rows: (data ?? []) as SentMessage[], failed }
    : { view: "received", rows: (data ?? []) as ReceivedMessage[], failed };
}

/** Where a message's date is now; `eventId` is null when the date is gone. */
export interface MessagePlace {
  eventId: string | null;
  occurrence: string | null;
}

/** Null when the message is not the viewer's to open or could not be read, so its link opens what it names. */
export async function getMessagePlace(messageId: string): Promise<MessagePlace | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_message_place", { _message_id: messageId }).maybeSingle();
  if (error) logError("Failed to find the date a message is about", error, { ids: { message: messageId } });
  const place = data as { event_id: string | null; occurrence: string | null } | null;
  return place && { eventId: place.event_id, occurrence: place.occurrence };
}
