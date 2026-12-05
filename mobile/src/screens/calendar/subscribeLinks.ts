import type { CalendarLinkToken } from "@/data/backend";

/** The web's origin with `webcal:` in place of its scheme, which iOS hands to Calendar. */
const webcalOrigin = (apiUrl: string) => apiUrl.replace(/\/+$/, "").replace(/^https?:/, "webcal:");

/** The feed of every group the member is in, or of one group, as the web's Subscribe menu builds it. */
export function feedWebcal(apiUrl: string, token: string, groupId?: string): string {
  const group = groupId ? `&group=${encodeURIComponent(groupId)}` : "";
  return `${webcalOrigin(apiUrl)}/api/calendar/feed.ics?token=${encodeURIComponent(token)}${group}`;
}

/** One event's feed, every date of a repeating one, as the web's event page builds it. */
export function eventWebcal(apiUrl: string, token: string, eventId: string): string {
  return `${webcalOrigin(apiUrl)}/api/events/${encodeURIComponent(eventId)}/ics?token=${encodeURIComponent(token)}`;
}

export type LinkTokens = {
  get(userId: string, isCurrent?: (token: string) => Promise<boolean>): Promise<CalendarLinkToken>;
};

/**
 * One token per member for as long as the app stays open: making a second
 * would stop the link the first choice subscribed with, and so would making
 * one again after another member signed in and out. Held in memory only; a
 * failed request is asked again on the next choice, and so is a held token
 * that `isCurrent` says a newer link (one made on the web) has replaced.
 */
export function createLinkTokens(request: () => Promise<CalendarLinkToken>): LinkTokens {
  const held = new Map<string, Promise<CalendarLinkToken>>();
  const fresh = (userId: string): Promise<CalendarLinkToken> => {
    const failed = (): CalendarLinkToken => ({ ok: false, message: "Couldn't create your calendar link. Try again." });
    const mine = request().catch(failed);
    held.set(userId, mine);
    void mine.then((result) => {
      if (!result.ok && held.get(userId) === mine) held.delete(userId);
    });
    return mine;
  };
  return {
    async get(userId, isCurrent) {
      const kept = held.get(userId);
      if (!kept) return fresh(userId);
      const result = await kept;
      if (!result.ok || !isCurrent) return result;
      const current = await isCurrent(result.token);
      // Another choice may have replaced the token while this one was checked.
      if (held.get(userId) !== kept) return held.get(userId) ?? fresh(userId);
      if (current) return result;
      if (held.get(userId) === kept) held.delete(userId);
      return held.get(userId) ?? fresh(userId);
    },
  };
}
