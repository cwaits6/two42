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
export const memberAdded = handoff();

/** Counts each change to a group's members or a household's photo, for the Directory and the member menus to read again. */
export const rosterChanges = createStore(0);

export function rosterChanged() {
  rosterChanges.set(rosterChanges.get() + 1);
}

let changedMember: { memberId: string; message: string } | null = null;

/**
 * Counts a change to one member and tells their entry what happened. The message lasts only while
 * the listeners run, so an entry opened later, or another person's, never shows it.
 */
export function memberChanged(memberId: string, message: string) {
  changedMember = { memberId, message };
  rosterChanged();
  changedMember = null;
}

/** What the change being told now says about this member, for a rosterChanges listener. */
export const memberChangedMessage = (memberId: string) => (changedMember?.memberId === memberId ? changedMember.message : null);

/** Counts each permissions save, for a list already in view when a save lands. */
export const permissionsChanges = createStore(0);

let savedPermissions: { groupId: string; message: string } | null = null;

/** The same handoff, kept to the group it was saved in. */
export const permissionsSaved = {
  leave(groupId: string, message: string) {
    savedPermissions = { groupId, message };
    permissionsChanges.set(permissionsChanges.get() + 1);
  },
  take(groupId: string): string | null {
    const saved = savedPermissions;
    savedPermissions = null;
    return saved?.groupId === groupId ? saved.message : null;
  },
};
