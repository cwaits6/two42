/** What a copy's save couldn't store, by the new event's id, for that event's page to say once it is open. */
const notices = new Map<string, string>();

export const leaveCopyNotice = (eventId: string, notice: string) => void notices.set(eventId, notice);

/** The notice left for the event, once. */
export function takeCopyNotice(eventId: string): string | null {
  const notice = notices.get(eventId) ?? null;
  notices.delete(eventId);
  return notice;
}
