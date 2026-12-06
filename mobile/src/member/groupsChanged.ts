import { createStore } from "@/shared/store";

/**
 * Bumped by a screen outside the member area that changes the member's
 * groups, such as joining through an invite link, so the groups are read
 * again without leaving the screens underneath.
 */
export const groupsChanged = createStore(0);

export function markGroupsChanged(): void {
  groupsChanged.set(groupsChanged.get() + 1);
}
