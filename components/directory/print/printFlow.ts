import { failureMessage } from "@/lib/errorCopy";
import type { ContactList } from "@/lib/directory/print/contactList";
import type { NameCard } from "@/lib/directory/print/nameCards";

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

export const NAME_CARDS = "Name cards";
export const NAME_CARDS_INCLUDE_HIDDEN =
  "Includes people who hide their details from the directory, with only their name and photo.";
export const FOLD_IN_HALF = "Fold in half";
export const FOLD_IN_HALF_HELP = "Cut along the long dashed lines, then fold each card in half.";
export const BOTH_SIDES = "Print on both sides";
export const BOTH_SIDES_HELP = "Set your printer to print on both sides, flipping on the long edge.";
export const EMPTY_NAME_CARDS = "There's no one in these groups to make cards for.";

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

/** The same line while Name cards is chosen, which has its own sentence for no one to print. */
export function nameCardsMessage(status: PrintStatus, groupsChosen: number): ReturnType<typeof printMessage> {
  if (status === "empty" && groupsChosen > 0) return { text: EMPTY_NAME_CARDS, kind: "note" };
  return printMessage(status, groupsChosen);
}

/** Print is off with no group checked, and while a list is being made. */
export function canPrint(status: PrintStatus, groupsChosen: number): boolean {
  return status !== "making" && groupsChosen > 0;
}

const groupsQuery = (groupIds: string[]) => `groups=${groupIds.map(encodeURIComponent).join(",")}`;

export function contactListPath(groupId: string, groupIds: string[], withPhotos: boolean): string {
  return `/api/groups/${encodeURIComponent(groupId)}/contact-list?${groupsQuery(groupIds)}${withPhotos ? "" : "&photos=0"}`;
}

export function nameCardsPath(groupId: string, groupIds: string[]): string {
  return `/api/groups/${encodeURIComponent(groupId)}/name-cards?${groupsQuery(groupIds)}`;
}

type Unprinted = { status: "empty" | "failed" | "offline" };
export type ContactListRead = { status: "ready"; list: ContactList } | Unprinted;
export type NameCardsRead = { status: "ready"; cards: NameCard[] } | Unprinted;

/**
 * Reads what to print once; `parse` gives null for an answer that isn't it. Every answer but a
 * whole one is one of the print screen's messages: any refusal is the same failed read, and no
 * answer at all is the connection message.
 */
async function readOnce<T>(
  path: string,
  parse: (body: unknown) => T | Unprinted | null,
  fetcher: typeof fetch,
): Promise<T | Unprinted> {
  let response: Response;
  try {
    response = await fetcher(path, { cache: "no-store" });
  } catch {
    return { status: "offline" };
  }
  if (response.status !== 200) return { status: "failed" };
  try {
    return parse(await response.json()) ?? { status: "failed" };
  } catch {
    // A 200 that isn't JSON is the sign-in page.
    return { status: "failed" };
  }
}

export function readContactList(
  groupId: string,
  groupIds: string[],
  withPhotos: boolean,
  fetcher: typeof fetch = fetch,
): Promise<ContactListRead> {
  return readOnce<ContactListRead>(
    contactListPath(groupId, groupIds, withPhotos),
    (body) => {
      const { list } = body as { list?: ContactList };
      if (!list || !Array.isArray(list.entries)) return null;
      return list.entries.length === 0 ? { status: "empty" } : { status: "ready", list };
    },
    fetcher,
  );
}

export function readNameCards(groupId: string, groupIds: string[], fetcher: typeof fetch = fetch): Promise<NameCardsRead> {
  return readOnce<NameCardsRead>(
    nameCardsPath(groupId, groupIds),
    (body) => {
      const { cards } = body as { cards?: NameCard[] };
      if (!Array.isArray(cards)) return null;
      return cards.length === 0 ? { status: "empty" } : { status: "ready", cards };
    },
    fetcher,
  );
}
