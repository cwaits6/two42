import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";

export type MessagePlace =
  | { status: "finding" }
  | { status: "gone" }
  | { status: "found"; eventId: string; occurrence: string | null };

/**
 * The date a page opens. A link about a host's message names the date it was sent for, which may have
 * moved since, so the server is asked where it is now. The linked date is the fallback, for a message
 * that isn't the member's and for a read that failed.
 */
export function useMessageLink(eventId: string, occurrence: string | null, message: string | undefined): MessagePlace {
  const { state } = useKeptLoad(
    "hostMessagePlace",
    () => (message ? backend.hostMessagePlace(message) : Promise.resolve(null)),
    [message ?? null],
    "/g/[groupId]/calendar/[id]",
  );
  const linked: MessagePlace = { status: "found", eventId, occurrence };
  if (!message) return linked;
  if (state.status === "loading") return { status: "finding" };
  if (state.status === "failed" || !state.data) return linked;
  const { eventId: open, occurrence: at } = state.data;
  return open ? { status: "found", eventId: open, occurrence: at } : { status: "gone" };
}
