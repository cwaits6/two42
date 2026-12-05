export type GroupChoice = { kind: "group"; groupId: string } | { kind: "all" } | { kind: "find" };

let chosen: GroupChoice | null = null;

/**
 * Hands the choice made in the Switch group sheet to the group screen beneath it.
 * The sheet closes first and the group screen opens the choice once it has focus
 * again: closing the sheet and replacing the screen that presents it in one step
 * leaves the native sheet on screen.
 */
export const groupSwitch = {
  choose(groupId: string) {
    chosen = { kind: "group", groupId };
  },
  chooseAll() {
    chosen = { kind: "all" };
  },
  /** Find a group, which opens over the group screen once the sheet has closed. */
  findAGroup() {
    chosen = { kind: "find" };
  },
  take(): GroupChoice | null {
    const choice = chosen;
    chosen = null;
    return choice;
  },
};
