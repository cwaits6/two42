import type { Href } from "expo-router";
import { useEffect, useRef } from "react";

import type { PageNotice } from "@/screens/supperClub/supperSession";
import { createStore, useStore } from "@/shared/store";

// A save can land after the member has moved to another group, so a notice carries the group it is about.
// `landsOn` is the page a delete closes to. Home shows a line only when it is that page, so one from the Group tab stays there.
type Session = { writes: number; notice: PageNotice | null; groupId: string | null; landsOn: Href | null };

const store = createStore<Session>({ writes: 0, notice: null, groupId: null, landsOn: null });

/** What the lesson and series forms tell the pages beneath them when they close: read again, and the line to show. */
export const lessonSession = {
  get: store.get,
  subscribe: store.subscribe,
  wrote: (groupId: string, notice: PageNotice | null, landsOn: Href | null = null) =>
    store.set({ writes: store.get().writes + 1, notice, groupId, landsOn }),
  say: (notice: PageNotice | null) => store.set({ ...store.get(), notice }),
};

/** The line to show on a page for this group, if the last write was about it. */
export function lessonNoticeFor(session: Session, groupId: string): PageNotice | null {
  return session.groupId === groupId ? session.notice : null;
}

/** Reads the page again after each write a lesson or series form makes. */
export function useRefreshOnLessonWrite(refresh: () => void) {
  const session = useStore(lessonSession);
  const seen = useRef(session.writes);
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
  }, [session.writes, refresh]);
  return session;
}
