import type { KeyValueStorage } from "@/groups/activeGroup";
import { logWarn } from "@/log";
import { createStore, type Store } from "@/shared/store";

export const APPEARANCES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export type AppearanceChoice = (typeof APPEARANCES)[number]["value"];

/** What the app is told to draw: one mode, or `unspecified` to follow the phone again. */
export type InterfaceStyle = "light" | "dark" | "unspecified";

const KEY = "two42.appearance";

const isSaved = (value: string | null): value is "light" | "dark" => value === "light" || value === "dark";

export type AppearanceStore = Pick<Store<AppearanceChoice>, "get" | "subscribe"> & {
  /** Reads the choice saved on this phone and applies it. Never rejects. */
  start(): Promise<void>;
  choose(choice: AppearanceChoice): Promise<void>;
};

/**
 * The Appearance setting, kept on the phone. `apply` sets the whole app's
 * interface style, which every dynamic color, the tab bar, sheets, alerts and
 * `useColorScheme()` follow.
 */
export function createAppearanceStore(storage: KeyValueStorage, apply: (style: InterfaceStyle) => void): AppearanceStore {
  const store = createStore<AppearanceChoice>("system");
  let chosen = false;

  function show(choice: AppearanceChoice) {
    store.set(choice);
    apply(choice === "system" ? "unspecified" : choice);
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    async start() {
      let saved: string | null = null;
      try {
        saved = await storage.getItem(KEY);
      } catch (error) {
        logWarn("Appearance could not be read", error, { route: "/settings" });
      }
      // A choice made while the read was pending is newer than what it returned.
      if (!chosen && isSaved(saved)) show(saved);
    },
    async choose(choice) {
      chosen = true;
      show(choice);
      try {
        if (choice === "system") await storage.removeItem(KEY);
        else await storage.setItem(KEY, choice);
      } catch (error) {
        // The choice still holds until the app is closed.
        logWarn("Appearance could not be saved", error, { route: "/settings" });
      }
    },
  };
}
