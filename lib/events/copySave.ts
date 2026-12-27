import type { ItemsToAdd } from "@/lib/events/copyEvent";
import type { EventItemList } from "@/lib/events/items";
import { logError } from "@/lib/log";
import type { createClient } from "@/lib/supabase/client";

type BrowserClient = ReturnType<typeof createClient>;
type Failure = { code?: string } | null;

const UNIQUE_VIOLATION = "23505";
/** The date ended while the copy was saving, and an ended date takes no items. */
const DATE_ENDED = "IT003";

/** What a copy holds that can only be stored once the new event exists. */
export interface CopiedParts {
  coHostIds: readonly string[];
  /** A contact who can only be one as a co-host; null when the event was saved with its contact. */
  contactId: string | null;
  membersAddItems: boolean;
  items: ItemsToAdd | null;
}

/** Stores the rest of a copy, each part whether or not another failed. True when all of it was stored. */
export async function saveCopiedParts(
  supabase: BrowserClient,
  event: { id: string; groupId: string },
  { coHostIds, contactId, membersAddItems, items }: CopiedParts,
): Promise<boolean> {
  let complete = true;
  const check = (step: string, error: Failure) => {
    if (!error) return;
    logError("Failed to copy part of an event", error, { route: "/g/[groupId]/calendar/new", step, ids: { event: event.id } });
    complete = false;
  };

  for (const id of coHostIds) {
    const { error } = await supabase.from("event_hosts").insert({ event_id: event.id, group_id: event.groupId, profile_id: id });
    check("event_hosts", error?.code === UNIQUE_VIOLATION ? null : error);
  }
  if (contactId) {
    const { data, error } = await supabase
      .from("events")
      .update({ contact_profile_id: contactId })
      .eq("id", event.id)
      .eq("group_id", event.groupId)
      .select("id");
    // A refused update matches no rows and reports no error.
    check("contact", error ?? (data.length === 0 ? { code: "no_rows" } : null));
  }
  if (membersAddItems) {
    const { error } = await supabase.rpc("event_members_add_items_set", { _event_id: event.id, _on: true });
    check("event_members_add_items_set", error);
  }
  const added: string[] = [];
  for (const item of items?.items ?? []) {
    const date = items!.date;
    const { error } = await supabase.rpc("event_item_add", {
      _event_id: event.id,
      _date: date,
      _name: item.name,
      _needed: item.needed,
      _every_date: item.everyDate,
    });
    if (error?.code === DATE_ENDED) break;
    const landed =
      !error || (!error.code && (await namedCount(supabase, event.id, date, item.name)) === added.filter((n) => n === item.name).length + 1);
    if (landed) added.push(item.name);
    else check("event_item_add", error);
  }
  return complete;
}

/** An add makes a new item each time, so one whose answer was lost is looked for and never sent again. By name, since others can add to the list meanwhile. Null when the list couldn't be read. */
async function namedCount(supabase: BrowserClient, eventId: string, date: string, name: string): Promise<number | null> {
  const { data, error } = await supabase.rpc("event_items_list", { _event_id: eventId, _date: date });
  return error || !data ? null : (data as unknown as EventItemList).items.filter((item) => item.name === name).length;
}
