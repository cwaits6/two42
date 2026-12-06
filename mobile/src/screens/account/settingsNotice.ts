import { createStore } from "@/shared/store";

/**
 * What a form opened from Settings says once it has closed, shown by Settings beneath it.
 * The form is its own screen, so the sentence is handed over rather than passed down.
 */
const store = createStore<string | null>(null);

export const settingsNotice = {
  leave(text: string) {
    store.set(text);
  },
  take(): string | null {
    const notice = store.get();
    store.set(null);
    return notice;
  },
};
