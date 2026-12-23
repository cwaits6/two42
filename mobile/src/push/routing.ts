// The payloads the push sender writes into a notification's data, shared with
// the backend that sends them.
export type PushPayload =
  | { kind: "event_reminder"; groupId: string; eventId: string; occurrence?: string }
  | { kind: "announcement"; groupId: string; announcementId: string }
  /** `ciphertext` is the encrypted row in base64, which only the phone opens; absent when too long to carry. */
  | { kind: "message"; conversationId: string; seq: number; ciphertext?: string };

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
  const groupId = id(fields.groupId);
  if (!groupId) return null;
  if (fields.kind === "event_reminder") {
    const eventId = id(fields.eventId);
    return eventId ? `/g/${groupId}/calendar/${eventId}` : null;
  }
  if (fields.kind === "announcement") {
    const announcementId = id(fields.announcementId);
    return announcementId ? `/g/${groupId}/announcements/${announcementId}` : null;
  }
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
