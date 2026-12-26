import { itemRefusal, type AssignChoice, type ItemError } from "@/lib/events/items";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";
import { formatEventDate } from "@/lib/time/zone";

// Every change to "What's needed" is one database function, which decides who
// may and until when. Each of these says what to show when it refused.

export interface ItemResult {
  /** The line to show when it wasn't saved. */
  failure: string | null;
}

/** A day key such as "2031-11-02" as the event page names a date. */
export const itemDayLabel = (day: string): string => formatEventDate(`${day}T12:00:00Z`, "UTC");

/** A date of an event, keyed like an answer. */
export interface ItemDate {
  eventId: string;
  date: string;
}

type Ids = Record<string, string>;

const REFUSALS = new Set(["IT001", "IT002", "IT003", "IT004"]);

async function call(fn: string, args: Record<string, unknown>, ids: Ids) {
  const { data, error } = await createClient()
    .rpc(fn, args)
    .then(
      (result: { data: unknown; error: unknown }) => result,
      (thrown: unknown) => ({ data: null, error: thrown }),
    );
  // A refusal is the database's answer, not a fault.
  if (error && !REFUSALS.has((error as ItemError).code ?? "")) {
    logError("Failed to change or read an event's list of what's needed", error, { step: fn, ids });
  }
  return { data, error: (error ?? null) as ItemError | null };
}

async function write(fn: string, args: Record<string, unknown>, ids: Ids): Promise<ItemResult> {
  const { error } = await call(fn, args, ids);
  return { failure: error ? itemRefusal(error, itemDayLabel) : null };
}

/** A host's item, or with `forHousehold` and `note` a member's own, which they are signed up on. */
export const addItem = (
  { eventId, date }: ItemDate,
  item: { name: string; needed: number; everyDate: boolean; forHousehold?: boolean; note?: string },
): Promise<ItemResult> =>
  write(
    "event_item_add",
    {
      _event_id: eventId,
      _date: date,
      _name: item.name,
      _needed: item.needed,
      _every_date: item.everyDate,
      _for_household: item.forHousehold ?? false,
      _note: item.note ?? "",
    },
    { event: eventId },
  );

export const changeItem = (
  itemId: string,
  date: string,
  item: { name: string; needed: number; everyDate: boolean },
): Promise<ItemResult> =>
  write(
    "event_item_change",
    { _item_id: itemId, _date: date, _name: item.name, _needed: item.needed, _every_date: item.everyDate },
    { item: itemId },
  );

/** `seen` is how many sign-ups the person was told the delete takes; more than that and nothing is deleted. */
export const deleteItem = (itemId: string, date: string, everyDate: boolean, seen: number): Promise<ItemResult> =>
  write("event_item_delete", { _item_id: itemId, _date: date, _every_date: everyDate, _seen: seen }, { item: itemId });

/** How many sign-ups a delete would take with it. Null when that couldn't be read. */
export async function countItemSignUps(itemId: string, date: string, everyDate: boolean): Promise<number | null> {
  const { data, error } = await call(
    "event_item_signup_count",
    { _item_id: itemId, _date: date, _every_date: everyDate },
    { item: itemId },
  );
  return !error && typeof data === "number" ? data : null;
}

export const signUpForItem = (itemId: string, date: string, forHousehold: boolean, note: string): Promise<ItemResult> =>
  write(
    "event_item_sign_up",
    { _item_id: itemId, _date: date, _for_household: forHousehold, _note: note },
    { item: itemId },
  );

export const setSignUpNote = (signUpId: string, note: string): Promise<ItemResult> =>
  write("event_item_note_set", { _signup_id: signUpId, _note: note }, { signup: signUpId });

export const removeSignUp = (signUpId: string): Promise<ItemResult> =>
  write("event_item_signup_remove", { _signup_id: signUpId }, { signup: signUpId });

/** Who a host can put on the item. Null when they couldn't be read. */
export async function loadAssignChoices({ eventId, date }: ItemDate, itemId: string): Promise<AssignChoice[] | null> {
  const { data, error } = await call(
    "event_item_assign_choices",
    { _event_id: eventId, _item_id: itemId, _date: date },
    { event: eventId, item: itemId },
  );
  return !error && Array.isArray(data) ? (data as AssignChoice[]) : null;
}

export const assignItem = (itemId: string, date: string, profileId: string): Promise<ItemResult> =>
  write(
    "event_item_assign",
    { _item_id: itemId, _date: date, _profile_id: profileId },
    { item: itemId, profile: profileId },
  );

export const setMembersAddItems = (eventId: string, on: boolean): Promise<ItemResult> =>
  write("event_members_add_items_set", { _event_id: eventId, _on: on }, { event: eventId });
