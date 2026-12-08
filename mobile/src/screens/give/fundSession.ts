import { useEffect, useRef } from "react";

import type { PageNotice } from "@/screens/supperClub/supperSession";
import { createStore, useStore } from "@/shared/store";

// A save can land after the member has moved to another group, so a notice carries the group it is about.
type Session = { writes: number; notice: PageNotice | null; groupId: string | null };

const store = createStore<Session>({ writes: 0, notice: null, groupId: null });

/** What the fund form tells Give when it closes: read again, and the line to show. */
export const fundSession = {
  get: store.get,
  subscribe: store.subscribe,
  wrote: (groupId: string, notice: PageNotice | null) => store.set({ writes: store.get().writes + 1, notice, groupId }),
  say: (notice: PageNotice | null) => store.set({ ...store.get(), notice }),
};

/** Reads Give again after each write the fund form makes, and returns the line to show for this group. */
export function useFundWrites(groupId: string, refresh: () => void): PageNotice | null {
  const session = useStore(fundSession);
  const seen = useRef(session.writes);
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
  }, [session.writes, refresh]);
  // A line from an earlier visit says nothing about this one.
  useEffect(() => () => fundSession.say(null), []);
  return session.groupId === groupId ? session.notice : null;
}
