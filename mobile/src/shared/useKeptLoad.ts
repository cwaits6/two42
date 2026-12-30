import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";

import { useReads } from "./useReads";

/**
 * useLoad for an ordinary page: one opened before shows its last data in the first frame, then
 * reads again and changes in place. It reads again on every return to the page too, without a spinner.
 * Never for an edit form or an Add or Send page, which must not show an old value.
 *
 * `name` says what is read. Give one read the same name wherever it is used, so one copy is held,
 * and two different reads two names. Beyond what useLoad returns:
 * - `confirmed`: false until a read of this opening has landed.
 * - `stale`: the reference of the last background read, when it failed over the data shown.
 * - `reread()`: reads again without the spinner refresh() shows, which is for a pull.
 * - `readNow()`: reads again and says whether the read landed, for a form about to open on the page.
 *   It clears `stale` as it starts.
 *
 * A background read that fails keeps the data shown; one the server refused takes it away. So a read
 * must throw when it fails, never answer as if there were nothing. When only a part of it failed, the
 * parts the answer names in `unreadParts` stay as shown, and `merge` says so for a part told another way. A read that brings the same data again
 * hands back the same object, so nothing is drawn twice; `eachRead` hands over a new one every time,
 * for a page that has to know a read landed.
 *
 * An answer of null isn't kept, so a page never says from memory that its thing is gone. `keepNone`
 * keeps it, for a part of a page that shows nothing when there is none.
 */
export function useKeptLoad<T>(
  name: string,
  read: () => Promise<T>,
  deps: readonly unknown[],
  route: string,
  { merge, eachRead, keepNone }: { merge?: (shown: T, next: T, answer: T) => T; eachRead?: boolean; keepNone?: boolean } = {},
) {
  const load = useReads(read, deps, route, { name, merge, eachRead, keepNone });
  const { reread } = load;
  const opened = useRef(false);
  useFocusEffect(
    useCallback(() => {
      // The mount has read already.
      if (opened.current) reread();
      opened.current = true;
    }, [reread]),
  );
  return load;
}
