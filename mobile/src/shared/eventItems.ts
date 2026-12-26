// Copied from lib/events/items.ts in the web app; keep the two in step.
import { displayName, type NameParts } from "./names";
import { BRING_ITEM_MAX } from "./bringList";
import { joinNames } from "./householdReply";

// "What's needed" on an event: the list of things to bring and jobs to do, as
// event_items_list() returns one date of it, and every string it shows.

export const ITEM_NAME_MAX = BRING_ITEM_MAX;
export const ITEM_NOTE_MAX = BRING_ITEM_MAX;
export const ITEM_NEEDED_MIN = 1;
export const ITEM_NEEDED_MAX = 99;

/** How a household's sign-up is named. `adults` are in the directory's order. */
export interface ItemHousehold {
  id: string;
  name: string;
  /** Another household in the group has the same name. */
  is_shared_name: boolean;
  adults: string[];
  /** The first name of who signed the household up, or of the member choosing. */
  signer: string | null;
}

export interface EventItem {
  id: string;
  name: string;
  needed: number;
  taken: number;
  is_every_date: boolean;
  /** An every-date item a host changed for this date only. */
  is_own_date: boolean;
  is_member_added: boolean;
  can_edit: boolean;
}

/** A person's own sign-up carries their name; a household's carries `household`. */
export interface ItemSignUp extends NameParts {
  id: string;
  item_id: string;
  profile_id: string | null;
  avatar_url: string | null;
  household: ItemHousehold | null;
  note: string | null;
  is_mine: boolean;
  is_ours: boolean;
  is_assigned: boolean;
}

/** One date's list. A member who sees only counts gets their own and their household's sign-ups and no others. */
export interface EventItemList {
  can_change: boolean;
  is_host: boolean;
  repeats: boolean;
  members_add_items: boolean;
  sees_names: boolean;
  my_household: ItemHousehold | null;
  items: EventItem[];
  signups: ItemSignUp[];
}

/** Someone a host can assign. */
export type AssignChoice = NameParts & { id: string; avatar_url: string | null; has_login: boolean };

export const ITEMS_COPY = {
  title: "What's needed",
  covered: "Everything is covered.",
  full: "Full",
  signUp: "Sign up",
  takeMineOff: "Take my name off",
  takeOursOff: "Take us off",
  editNote: "Edit note",
  who: "Who is signing up?",
  justMe: "Just me",
  note: "Note (optional)",
  noteHelp: "Such as what you're bringing.",
  addItem: "Add item",
  edit: "Edit",
  deleteItem: "Delete item",
  assign: "Assign someone",
  remove: "Remove",
  name: "Item or job",
  needed: "Number needed",
  save: "Save",
  cancel: "Cancel",
  addTo: "Add to",
  changeWhich: "Save your changes for this date only, or for every date.",
  thisDate: "This date only",
  everyDate: "Every date",
  membersAdd: "Let members add their own items",
  membersAddHelp: "Anyone in the group can add what they're bringing.",
  emptyHost: "Nothing on the list yet. Add what people should bring or do.",
  emptyMember: "Nothing on the list yet. Add what you're bringing.",
  search: "Search members",
  noneFound: "No members found.",
  noAccount: "No account, so we can't tell them.",
  deleteWhichTitle: "Delete which dates?",
  allDates: "All dates",
  deleteTitle: "Delete this item?",
  filled: "That one just filled up.",
  closed: "This list can't change now.",
  saveFailed: "Couldn't save. Try again.",
  loadFailed: "Couldn't load the list.",
} as const;

const length = (value: string) => [...value].length;
const oneLine = (value: string) => !/[\n\r]/.test(value);

/** An item's name as stored: trimmed, one line of 1 to 60 characters, or null when it is not one. */
export function itemName(value: string): string | null {
  const name = value.trim();
  return name && length(name) <= ITEM_NAME_MAX && oneLine(name) ? name : null;
}

/** A note as stored: trimmed, "" for none, or null when it is longer than one line of 60 characters. */
export function itemNote(value: string): string | null {
  const note = value.trim();
  return length(note) <= ITEM_NOTE_MAX && oneLine(note) ? note : null;
}

/** The number needed from what was typed: a whole number from 1 to 99, or null. */
export function itemNeeded(value: string): number | null {
  if (!/^\d{1,2}$/.test(value.trim())) return null;
  const needed = Number(value.trim());
  return needed >= ITEM_NEEDED_MIN && needed <= ITEM_NEEDED_MAX ? needed : null;
}

/** The household's name exactly as stored, with first names only when another household in the group shares it. */
export function householdLabel(household: ItemHousehold): string {
  if (!household.is_shared_name) return household.name;
  const names = household.adults.length > 0 ? household.adults : household.signer ? [household.signer] : [];
  return names.length > 0 ? `${household.name} (${joinNames(names)})` : household.name;
}

export const signUpLabel = (signUp: ItemSignUp): string =>
  signUp.household ? householdLabel(signUp.household) : displayName(signUp);

export const isFull = (item: Pick<EventItem, "taken" | "needed">): boolean => item.taken >= item.needed;

/** "1 of 2", or "Full" when no more are needed. */
export const takenLabel = (item: Pick<EventItem, "taken" | "needed">): string =>
  isFull(item) ? ITEMS_COPY.full : `${item.taken} of ${item.needed}`;

/** "2 still open", or "Everything is covered." when no item is open. Null for an empty list. */
export function openLabel(items: readonly Pick<EventItem, "taken" | "needed">[]): string | null {
  if (items.length === 0) return null;
  const open = items.filter((item) => !isFull(item)).length;
  return open === 0 ? ITEMS_COPY.covered : `${open} still open`;
}

export const signUpsOf = (list: EventItemList, itemId: string): ItemSignUp[] =>
  list.signups.filter((signUp) => signUp.item_id === itemId);

/** Whether the list can take a new item from this person. */
export const canAddItem = (list: EventItemList): boolean =>
  list.can_change && (list.is_host || list.members_add_items);

/** A member sees no section when the list has no items and they cannot add one. */
export const showsList = (list: EventItemList | null): list is EventItemList =>
  !!list && (list.items.length > 0 || canAddItem(list));

/** What an empty list says to someone who can add to it. */
export const emptyText = (list: EventItemList): string =>
  list.is_host ? ITEMS_COPY.emptyHost : ITEMS_COPY.emptyMember;

export interface SignUpChoices {
  /** Whether the item offers this person "Sign up". */
  canSignUp: boolean;
  /** The household option of "Who is signing up?", or null when the choice does not show. */
  household: string | null;
  /** What the choice starts on. */
  startsOn: "household" | "me";
}

/**
 * Who can be signed up on an item. The choice shows only for a member whose
 * household is not on the item yet, and starts on the household. Someone on
 * the item in their own name is offered no "Sign up".
 */
export function signUpChoices(list: EventItemList, item: EventItem): SignUpChoices {
  const signUps = signUpsOf(list, item.id);
  const mine = signUps.some((signUp) => signUp.is_mine);
  const ours = signUps.some((signUp) => signUp.is_ours);
  const household = list.my_household && !ours ? householdLabel(list.my_household) : null;
  return {
    canSignUp: list.can_change && !isFull(item) && !mine,
    household,
    startsOn: household ? "household" : "me",
  };
}

/** The household option for a member who adds their own item: nobody is on it yet. */
export const addChoiceHousehold = (list: EventItemList): string | null =>
  list.my_household ? householdLabel(list.my_household) : null;

/** The button that takes a sign-up off for the people it belongs to. */
export const takeOffLabel = (signUp: ItemSignUp): string =>
  signUp.household ? ITEMS_COPY.takeOursOff : ITEMS_COPY.takeMineOff;

/** Whether an item's edit or delete asks which dates. A date on its own is changed alone. */
export const asksWhichDates = (item: EventItem, action: "change" | "delete"): boolean =>
  item.is_every_date && (action === "delete" || !item.is_own_date);

const signUps = (count: number) => (count === 1 ? "1 sign-up" : `${count} sign-ups`);

/** What a host is asked before an item with sign-ups is deleted. Null when it has none. */
export function deleteConfirmText(count: number, everyDate: boolean): string | null {
  if (count <= 0) return null;
  return everyDate
    ? `It has ${signUps(count)} on dates still to come. Nobody will be told.`
    : `It has ${signUps(count)}. Nobody will be told.`;
}

/** `dateLabel` is the date the page shows, such as "Sunday, November 2". */
export const deleteWhichText = (dateLabel: string): string =>
  `This event repeats. Delete this item from only the ${dateLabel} date, or from every date?`;

export interface ItemError {
  code?: string | null;
  details?: string | null;
}

/** The line to show when the database refused a change. `dateLabel` names a day key such as "2031-11-02". */
export function itemRefusal(error: ItemError, dateLabel: (day: string) => string): string {
  if (error.code === "IT001") return ITEMS_COPY.filled;
  if (error.code === "IT003") return ITEMS_COPY.closed;
  if (error.code === "IT002") {
    try {
      const { count, date } = JSON.parse(error.details ?? "") as { count?: unknown; date?: unknown };
      if (typeof count === "number") {
        return typeof date === "string"
          ? `${count} already signed up on ${dateLabel(date)}. Remove one first.`
          : `${count} already signed up. Remove one first.`;
      }
    } catch {
      // Falls through to the plain line.
    }
  }
  return ITEMS_COPY.saveFailed;
}

/** The members whose name holds what was typed, in name order. */
export function searchAssignChoices<P extends AssignChoice>(people: readonly P[], query: string): P[] {
  const wanted = query.trim().toLowerCase();
  return people
    .filter((person) => !wanted || displayName(person).toLowerCase().includes(wanted))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)) || a.id.localeCompare(b.id));
}
