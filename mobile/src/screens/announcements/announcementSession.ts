import { useEffect, useRef } from "react";

import type { PageNotice } from "@/screens/supperClub/supperSession";
import { createStore, useStore } from "@/shared/store";

// A save can land after the member has moved to another group, so a notice carries the group it is about.
type Session = { writes: number; notice: PageNotice | null; groupId: string | null };

const store = createStore<Session>({ writes: 0, notice: null, groupId: null });

/** What the announcement form tells the pages beneath it when it closes: read again, and the line to show. */
export const announcementSession = {
  get: store.get,
  subscribe: store.subscribe,
  wrote: (groupId: string, notice: PageNotice | null) =>
    store.set({ writes: store.get().writes + 1, notice, groupId }),
  say: (notice: PageNotice | null) => store.set({ ...store.get(), notice }),
};

/** The line to show on a page for this group, if the last write was about it. */
export function noticeFor(session: Session, groupId: string): PageNotice | null {
  return session.groupId === groupId ? session.notice : null;
}

/** Reads the page again after each write the announcement form makes. */
export function useRefreshOnAnnouncementWrite(refresh: () => void) {
  const session = useStore(announcementSession);
  const seen = useRef(session.writes);
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
  }, [session.writes, refresh]);
  return session;
}
