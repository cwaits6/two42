import { failureMessage } from "@/lib/errorCopy";
import type { ContactList } from "@/lib/directory/print/contactList";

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

export function contactListPath(groupId: string, groupIds: string[], withPhotos: boolean): string {
  const query = `groups=${groupIds.map(encodeURIComponent).join(",")}${withPhotos ? "" : "&photos=0"}`;
  return `/api/groups/${encodeURIComponent(groupId)}/contact-list?${query}`;
}

export type ContactListRead =
  | { status: "ready"; list: ContactList }
  | { status: "empty" | "failed" | "offline" };

/**
 * Reads the list once. Every answer but a whole list is one of the print screen's messages: any
 * refusal is the same failed read, and no answer at all is the connection message.
 */
export async function readContactList(
  groupId: string,
  groupIds: string[],
  withPhotos: boolean,
  fetcher: typeof fetch = fetch,
): Promise<ContactListRead> {
  let response: Response;
  try {
    response = await fetcher(contactListPath(groupId, groupIds, withPhotos), { cache: "no-store" });
  } catch {
    return { status: "offline" };
  }
  if (response.status !== 200) return { status: "failed" };
  try {
    const { list } = (await response.json()) as { list?: ContactList };
    if (!list || !Array.isArray(list.entries)) return { status: "failed" };
    return list.entries.length === 0 ? { status: "empty" } : { status: "ready", list };
  } catch {
    // A 200 that isn't the list is the sign-in page.
    return { status: "failed" };
  }
}
