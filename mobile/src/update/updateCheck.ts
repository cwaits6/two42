import Constants from "expo-constants";

import { createStore } from "@/shared/store";

import { readMinimum } from "./minimum";
import { isBelowMinimum, parse } from "./version";

/** `unknown` until the first answer; the app runs as normal in it. */
export type UpdateStatus = "unknown" | "supported" | "required";

const store = createStore<UpdateStatus>("unknown");
let inFlight: Promise<void> | null = null;

async function read(): Promise<void> {
  const minimum = await readMinimum();
  // A read that failed, or a minimum that isn't a plain version, says
  // nothing either way: it neither locks an app that was working nor reopens
  // one already told to update.
  if (minimum === null || !parse(minimum)) return;
  store.set(isBelowMinimum(Constants.expoConfig?.version, minimum) ? "required" : "supported");
}

export const updateCheck = {
  get: store.get,
  subscribe: store.subscribe,
  /** Asks the server again. A call made while one is running joins it. */
  check(): Promise<void> {
    inFlight ??= read().finally(() => {
      inFlight = null;
    });
    return inFlight;
  },
};
