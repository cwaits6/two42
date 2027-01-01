import { createStore } from "@/shared/store";

/** Counts each family link or request saved here, for every mounted list and directory entry to read again. */
export const familyChanges = createStore(0);

export function familyChanged() {
  familyChanges.set(familyChanges.get() + 1);
}
