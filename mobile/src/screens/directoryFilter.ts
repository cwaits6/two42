import { EMPTY_FILTER, type RosterFilter } from "@/shared/rosterFilter";
import { createStore } from "@/shared/store";

/**
 * The teams and labels chosen in the Members filter, with the group they belong
 * to: the sheet that changes them is a screen of its own. A choice made for one
 * group never applies to another.
 */
export const directoryFilter = createStore<{ groupId: string | null; filter: RosterFilter }>({
  groupId: null,
  filter: EMPTY_FILTER,
});

export function filterFor(state: { groupId: string | null; filter: RosterFilter }, groupId: string | null): RosterFilter {
  return groupId && state.groupId === groupId ? state.filter : EMPTY_FILTER;
}
