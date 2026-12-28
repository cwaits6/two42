import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { itemRefusal, type AssignChoice, type EventItemList, type ItemError } from "@/shared/eventItems";
import { formatEventDate } from "@/shared/zone";

import { ReadError, type WriteResult } from "./backend";

const ROUTE = "/g/[groupId]/calendar/[id]";
const ADD = "event_item_add";
/** The database's own answers to a change, each with a line of its own to show. */
const REFUSALS = new Set(["IT001", "IT002", "IT003", "IT004"]);

/** A day key such as "2031-11-02" as the event page names a date. */
export const itemDayLabel = (day: string): string => formatEventDate(`${day}T12:00:00Z`, "UTC");

/** A host's item, or with `forHousehold` and `note` a member's own, which they are signed up on. */
export type NewEventItem = { name: string; needed: number; everyDate: boolean; forHousehold?: boolean; note?: string };

/** A refused add with the database's code; none when no answer came, and the item may then have been added. */
export type ItemAdded = { ok: true } | { ok: false; message: string; code?: string };

export type EventItemChange = { name: string; needed: number; everyDate: boolean };

/**
 * "What's needed" on one date of an event. `eventId` and `date` are the keys the date's answers are saved under.
 * Reads throw ReadError when they couldn't be made; a write's refusal is the line to show.
 */
export type EventItemsBackend = {
  /** Null when the list isn't this person's to see. */
  eventItems(eventId: string, date: string): Promise<EventItemList | null>;
  addEventItem(eventId: string, date: string, item: NewEventItem): Promise<ItemAdded>;
  changeEventItem(itemId: string, date: string, change: EventItemChange): Promise<WriteResult>;
  /** `seen` is how many sign-ups the person was told the delete takes; more than that and nothing is deleted. */
  deleteEventItem(itemId: string, date: string, everyDate: boolean, seen: number): Promise<WriteResult>;
  /** How many sign-ups a delete would take with it. */
  itemSignUpCount(itemId: string, date: string, everyDate: boolean): Promise<number>;
  signUpForItem(itemId: string, date: string, signUp: { forHousehold: boolean; note: string }): Promise<WriteResult>;
  setItemNote(signUpId: string, note: string): Promise<WriteResult>;
  removeItemSignUp(signUpId: string): Promise<WriteResult>;
  /** The members a host can put on the item. */
  assignChoices(eventId: string, itemId: string, date: string): Promise<AssignChoice[]>;
  assignItem(itemId: string, date: string, profileId: string): Promise<WriteResult>;
  setMembersAddItems(eventId: string, on: boolean): Promise<WriteResult>;
};

export function createSupabaseEventItems(client: SupabaseClient): EventItemsBackend {
  async function read<T>(step: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(step, args);
    if (error) throw new ReadError(logError("Event items read failed", error, { route: ROUTE, step }), error);
    return data as T;
  }

  async function write(step: string, args: Record<string, unknown>, ids: Record<string, string>): Promise<ItemAdded> {
    const { error } = await client.rpc(step, args).then(
      (result) => result,
      (thrown: unknown) => ({ error: thrown }),
    );
    if (!error) return { ok: true };
    const refusal = error as ItemError;
    // A refusal is the database's answer, not a fault.
    if (!REFUSALS.has(refusal.code ?? "")) logError("Event items write failed", error, { route: ROUTE, step, ids });
    return { ok: false, message: itemRefusal(refusal, itemDayLabel), ...(step === ADD && refusal.code ? { code: refusal.code } : {}) };
  }

  return {
    async eventItems(eventId, date) {
      return (await read<EventItemList | null>("event_items_list", { _event_id: eventId, _date: date })) ?? null;
    },

    addEventItem: (eventId, date, item) =>
      write(
        ADD,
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
      ),

    changeEventItem: (itemId, date, change) =>
      write(
        "event_item_change",
        { _item_id: itemId, _date: date, _name: change.name, _needed: change.needed, _every_date: change.everyDate },
        { item: itemId },
      ),

    deleteEventItem: (itemId, date, everyDate, seen) =>
      write("event_item_delete", { _item_id: itemId, _date: date, _every_date: everyDate, _seen: seen }, { item: itemId }),

    async itemSignUpCount(itemId, date, everyDate) {
      const step = "event_item_signup_count";
      const count = await read<unknown>(step, { _item_id: itemId, _date: date, _every_date: everyDate });
      if (typeof count !== "number") throw new ReadError(logError("Event item sign-up count was empty", { code: "no_rows" }, { route: ROUTE, step }), { code: "no_rows" });
      return count;
    },

    signUpForItem: (itemId, date, signUp) =>
      write(
        "event_item_sign_up",
        { _item_id: itemId, _date: date, _for_household: signUp.forHousehold, _note: signUp.note },
        { item: itemId },
      ),

    setItemNote: (signUpId, note) => write("event_item_note_set", { _signup_id: signUpId, _note: note }, { signup: signUpId }),

    removeItemSignUp: (signUpId) => write("event_item_signup_remove", { _signup_id: signUpId }, { signup: signUpId }),

    async assignChoices(eventId, itemId, date) {
      return (await read<AssignChoice[] | null>("event_item_assign_choices", { _event_id: eventId, _item_id: itemId, _date: date })) ?? [];
    },

    assignItem: (itemId, date, profileId) =>
      write("event_item_assign", { _item_id: itemId, _date: date, _profile_id: profileId }, { item: itemId, profile: profileId }),

    setMembersAddItems: (eventId, on) => write("event_members_add_items_set", { _event_id: eventId, _on: on }, { event: eventId }),
  };
}
