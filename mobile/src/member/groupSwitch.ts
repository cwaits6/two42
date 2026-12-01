let chosen: string | null = null;

/**
 * Hands the group picked in the Switch group sheet to the group screen beneath it.
 * The sheet closes first and the group screen opens the choice once it has focus
 * again: closing the sheet and replacing the screen that presents it in one step
 * leaves the native sheet on screen.
 */
export const groupSwitch = {
  choose(groupId: string) {
    chosen = groupId;
  },
  take(): string | null {
    const groupId = chosen;
    chosen = null;
    return groupId;
  },
};
