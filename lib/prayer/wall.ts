import { NO_HIDDEN_PEOPLE, type HiddenById } from "@/lib/people/hiddenPeople";
import { toWallRow } from "@/lib/prayer/wallRow";
import type { Tables } from "@/lib/supabase/database.types";
import type { PrayerWallRow } from "@/lib/types";
import { decryptBody, isAuthor, type PrayerKeys } from "./crypto";

export type SealedWallRow = Pick<
  Tables<"prayer_wall">,
  "id" | "org_id" | "body" | "body_ciphertext" | "is_anonymous" | "author_hash" | "mine"
> &
  Partial<Pick<Tables<"prayer_wall">, "hidden_author_id">>;

/**
 * prayer_wall rows as the board renders them: the text opened, and `mine` also
 * true on the viewer's own anonymous requests, which the view cannot tell. A
 * row not yet converted still carries plaintext body. Throws when any text
 * cannot be opened, so a caller shows its failed state rather than a partial
 * wall or ciphertext. `hidden` names the authors the view gives only as
 * hidden_author_id; withHiddenAuthor() puts that name on the row.
 */
export function openWallRows(
  raws: readonly SealedWallRow[],
  opts: { viewerId: string; keys: PrayerKeys; hidden?: HiddenById },
): PrayerWallRow[] {
  return raws.map((raw) => {
    const { id, org_id: orgId, body_ciphertext: sealed, author_hash: hash } = raw;
    const author = raw.hidden_author_id ? (opts.hidden ?? NO_HIDDEN_PEOPLE).get(raw.hidden_author_id) : undefined;
    const row = toWallRow({
      ...raw,
      body: sealed ? decryptBody(opts.keys, orgId, id, sealed) : raw.body,
      mine: raw.mine === true || (raw.is_anonymous && !!hash && isAuthor(opts.keys, orgId, id, opts.viewerId, hash)),
    });
    if (!author || row.is_anonymous) return row;
    const { first_name, last_name, preferred_name, suffix, avatar_url } = author;
    return { ...row, hidden_author: { first_name, last_name, preferred_name, suffix, avatar_url } };
  });
}
