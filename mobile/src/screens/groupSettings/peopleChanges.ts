import { createStore } from "@/shared/store";

/**
 * A message a form leaves for the page it closes back to, taken once. The form's own screen is
 * gone by the time the page shows it.
 */
function handoff() {
  let held: string | null = null;
  return {
    leave(message: string) {
      held = message;
    },
    take(): string | null {
      const message = held;
      held = null;
      return message;
    },
  };
}

export const inviteAdded = handoff();
export const labelSaved = handoff();
export const memberChanged = handoff();
export const memberAdded = handoff();

/** Counts each change to a group's members, for the Directory and the member menus to read again. */
export const rosterChanges = createStore(0);

export function rosterChanged() {
  rosterChanges.set(rosterChanges.get() + 1);
}

export const permissionsSaved = handoff();
