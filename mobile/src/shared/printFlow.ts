// Copied from components/directory/print/printFlow.ts in the web app; keep the two in step.
import { failureMessage } from "./errorCopy";

export const PRINT_LABEL = "Print";
export const CONTACT_LIST = "Contact list";
export const GROUPS_HEADING = "Groups";
export const WITH_PHOTOS = "With photos";
export const WITHOUT_PHOTOS = "Without photos";
export const CHOOSE_A_GROUP = "Choose at least one group.";
export const MAKING = "Making the contact list…";
export const EMPTY_LIST = "No one in these groups is listed in the directory.";
export const LIST_FAILED = failureMessage("make the contact list");
export const LIST_OFFLINE = failureMessage("make the contact list", "network");

export type PrintStatus = "idle" | "making" | "empty" | "failed" | "offline";

/** The one line the print screen shows under its choices, if any. */
export function printMessage(status: PrintStatus, groupsChosen: number): { text: string; kind: "note" | "error" } | null {
  if (status === "making") return { text: MAKING, kind: "note" };
  if (groupsChosen === 0) return { text: CHOOSE_A_GROUP, kind: "note" };
  if (status === "empty") return { text: EMPTY_LIST, kind: "note" };
  if (status === "failed") return { text: LIST_FAILED, kind: "error" };
  if (status === "offline") return { text: LIST_OFFLINE, kind: "error" };
  return null;
}

/** Print is off with no group checked, and while a list is being made. */
export function canPrint(status: PrintStatus, groupsChosen: number): boolean {
  return status !== "making" && groupsChosen > 0;
}
