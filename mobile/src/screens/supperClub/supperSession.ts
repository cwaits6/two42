import { createStore } from "@/shared/store";

export type PageNotice = { kind: "success" | "warning" | "error"; text: string };

type Session = { writes: number; notice: PageNotice | null };

const store = createStore<Session>({ writes: 0, notice: null });

/**
 * What the Supper club's forms tell its page when they close: that the rows
 * changed, so it reads again, and the line to show for it.
 */
export const supperSession = {
  get: store.get,
  subscribe: store.subscribe,
  wrote: (notice: PageNotice | null) => store.set({ writes: store.get().writes + 1, notice }),
  say: (notice: PageNotice | null) => store.set({ ...store.get(), notice }),
};
