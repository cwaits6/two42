// The parts of Messages on the web that read nothing: addresses, the App Store
// listing and the count. Safe to import from a client component.

export const MESSAGES_PATH = "/messages";

export type ConversationCounts = { last_seq: number; last_read_seq: number; muted: boolean };

/**
 * How many conversations have something the person hasn't read. A muted
 * conversation doesn't count. It is a count of conversations, not messages: a
 * sequence number also moves for a reaction or a membership change, which the
 * server can't tell from a message.
 */
export function unreadConversations(rows: readonly ConversationCounts[]): number {
  return rows.filter((row) => !row.muted && row.last_seq > row.last_read_seq).length;
}

export type MessagesTarget = { with: string } | { group: string } | { team: string } | { event: string };

/**
 * The link to a conversation. It opens the Messages page on every device,
 * which reads none of the query. The query names the conversation so the
 * phone app can open it once the app has a conversation screen to link to.
 */
export function messagesHref(target?: MessagesTarget): string {
  if (!target) return MESSAGES_PATH;
  const [[key, id]] = Object.entries(target);
  return `${MESSAGES_PATH}?${key}=${encodeURIComponent(id)}`;
}

/**
 * The app's App Store listing, present only when the variable holds an https
 * address on apps.apple.com. Unset until the listing exists, and then no link
 * is shown. There is no Android listing yet.
 */
export function appStoreLink(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "apps.apple.com" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The app's public TestFlight invitation, present only when the variable holds
 * an https join address on testflight.apple.com.
 */
export function testFlightLink(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const invitation =
      url.protocol === "https:" && url.host === "testflight.apple.com" && /^\/join\/[A-Za-z0-9]+$/.test(url.pathname);
    return invitation ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

/** The App Store listing this deployment names. */
export function configuredAppStoreLink(): string | null {
  return appStoreLink(process.env.NEXT_PUBLIC_APP_STORE_URL);
}

/** The TestFlight invitation this deployment names. */
export function configuredTestFlightLink(): string | null {
  return testFlightLink(process.env.NEXT_PUBLIC_TESTFLIGHT_URL);
}
