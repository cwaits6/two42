/** What a read carries when it answers without a part it couldn't bring: the names of those parts. */
export type PartRead = { unreadParts?: readonly string[] };

type Fields = Record<string, unknown> & PartRead;

function fieldsOf(value: unknown): Fields | null {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype ? (value as Fields) : null;
}

/**
 * `next` with each part it names in `unreadParts` as it was shown, in the reads it is made of too. A list is
 * looked through only when one of its items names a part, and its items are matched by `id`.
 */
export function keepNamedParts<T>(shown: T, next: T): T {
  if (Array.isArray(next)) {
    if (!Array.isArray(shown) || !next.some((item) => fieldsOf(item)?.unreadParts)) return next;
    const before = new Map(shown.map((item) => [fieldsOf(item)?.id, item]));
    return next.map((item) => (fieldsOf(item)?.unreadParts ? keepNamedParts(before.get(fieldsOf(item)?.id), item) : item)) as T;
  }
  const [was, is] = [fieldsOf(shown), fieldsOf(next)];
  if (!was || !is) return next;
  const merged: Record<string, unknown> = {};
  const unread = is.unreadParts ?? [];
  // A part the shown read couldn't bring either is still unread.
  const kept = unread.filter((part) => part in was && !was.unreadParts?.includes(part));
  for (const [part, value] of Object.entries(is)) {
    if (part !== "unreadParts") merged[part] = kept.includes(part) ? was[part] : keepNamedParts(was[part], value);
  }
  const still = unread.filter((part) => !kept.includes(part));
  if (still.length > 0) merged.unreadParts = still;
  return Object.keys(is).some((part) => merged[part] !== is[part]) ? (merged as T) : next;
}
