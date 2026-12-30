// The payloads the push sender writes into a notification's data, shared with
// the backend that sends them.
export type PushPayload =
  /**
   * `occurrence` is the date's start, for one date of a repeating event. `messageId` is a host's message about
   * the date, which finds it after it moves; an app version that does not know it opens the date it was sent for.
   */
  | { kind: "event_reminder"; groupId: string; eventId: string; occurrence?: string; messageId?: string }
  | { kind: "announcement"; groupId: string; announcementId: string }
  /** `ciphertext` is the encrypted row in base64, which only the phone opens; absent when too long to carry. */
  | { kind: "message"; conversationId: string; seq: number; ciphertext?: string }
  /** The team's Serving page. */
  | { kind: "serving"; groupId: string; teamId: string }
  /** The group's Supper club page. */
  | { kind: "supper_club"; groupId: string }
  /** A request to join a team: the team's page. */
  | { kind: "team_request"; groupId: string; teamId: string }
  /** A family link someone asked for or accepted: the person's own profile, in no group. */
  | { kind: "family_request" };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value : null;
}

/**
 * The screen a tapped notification opens, or null when its data names none this app knows. A message
 * belongs to no group, so it opens under `activeGroupId`, the group the member has open.
 */
export function pushTarget(data: unknown, activeGroupId: string | null = null): string | null {
  if (!data || typeof data !== "object") return null;
  const fields = data as Record<string, unknown>;
  if (fields.kind === "message") {
    const conversationId = id(fields.conversationId);
    const group = id(activeGroupId);
    return conversationId && group ? `/g/${group}/messages/${conversationId}` : null;
  }
  if (fields.kind === "family_request") return "/profile/my-profile";
  const groupId = id(fields.groupId);
  if (!groupId) return null;
  if (fields.kind === "event_reminder") {
    const eventId = id(fields.eventId);
    if (!eventId) return null;
    // A repeating event's own date; without it the page would open the next one.
    const occurrence = typeof fields.occurrence === "string" && !Number.isNaN(Date.parse(fields.occurrence)) ? fields.occurrence : null;
    const messageId = id(fields.messageId);
    const query = [occurrence && `occurrence=${encodeURIComponent(occurrence)}`, messageId && `message=${messageId}`].filter(Boolean).join("&");
    return `/g/${groupId}/calendar/${eventId}${query ? `?${query}` : ""}`;
  }
  if (fields.kind === "announcement") {
    const announcementId = id(fields.announcementId);
    return announcementId ? `/g/${groupId}/announcements/${announcementId}` : null;
  }
  if (fields.kind === "serving") {
    const teamId = id(fields.teamId);
    return teamId ? `/g/${groupId}/group/serving/${teamId}` : null;
  }
  if (fields.kind === "team_request") {
    const teamId = id(fields.teamId);
    // By the time it is tapped the request may be answered and the page closed to this person.
    return teamId ? `/g/${groupId}/group/serving/${teamId}?fallback=serving` : null;
  }
  if (fields.kind === "supper_club") return `/g/${groupId}/group/supper-club`;
  return null;
}

/**
 * Opens a tapped notification's screen. The tap is cleared first, or the next
 * mount (another member's, after a sign-in) would open it again.
 */
export function openTap(
  response: { notification: { request: { content: { data?: unknown } } } } | null,
  clear: () => void,
  navigate: (target: string) => void,
  activeGroupId: string | null = null,
): void {
  if (!response) return;
  clear();
  const target = pushTarget(response.notification.request.content.data, activeGroupId);
  if (target) navigate(target);
}
