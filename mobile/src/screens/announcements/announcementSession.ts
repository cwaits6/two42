import type { PageNotice } from "@/screens/supperClub/supperSession";
import { createStore } from "@/shared/store";

type Session = { writes: number; notice: PageNotice | null };

const store = createStore<Session>({ writes: 0, notice: null });

/** What the announcement form tells the pages beneath it when it closes: read again, and the line to show. */
export const announcementSession = {
  get: store.get,
  subscribe: store.subscribe,
  wrote: (notice: PageNotice | null) => store.set({ writes: store.get().writes + 1, notice }),
  say: (notice: PageNotice | null) => store.set({ ...store.get(), notice }),
};
