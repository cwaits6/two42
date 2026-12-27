import type { ItemsLater, ItemsToAdd } from "@/lib/events/copyEvent";
import type { EventItemList } from "@/lib/events/items";
import { logError } from "@/lib/log";
import type { createClient } from "@/lib/supabase/client";

type BrowserClient = ReturnType<typeof createClient>;
type Failure = { code?: string } | null;

const UNIQUE_VIOLATION = "23505";
/** The date takes no items: it ended while the copy was saving, or it was cancelled. */
const DATE_CLOSED = "IT003";

/** What a copy holds that can only be stored once the new event exists. */
export interface CopiedParts {
  coHostIds: readonly string[];
  /** A contact who can only be one as a co-host; null when the event was saved with its contact. */
  contactId: string | null;
  membersAddItems: boolean;
  items: ItemsToAdd | null;
  itemsLater: ItemsLater;
}

/** Stores the rest of a copy, each part whether or not another failed. True when all of it was stored. */
export async function saveCopiedParts(
  supabase: BrowserClient,
  event: { id: string; groupId: string },
  { coHostIds, contactId, membersAddItems, items, itemsLater }: CopiedParts,
): Promise<boolean> {
  let complete = true;
  const check = (step: string, error: Failure) => {
    if (!error) return;
    logError("Failed to copy part of an event", error, { step, ids: { event: event.id } });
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
  const added: Added[] = [];
  let rest = items;
  for (let next = 0; rest && next < rest.items.length; ) {
    const { date } = rest;
    const item = rest.items[next];
    const { error } = await supabase.rpc("event_item_add", {
      _event_id: event.id,
      _date: date,
      _name: item.name,
      _needed: item.needed,
      _every_date: item.everyDate,
    });
    if (error?.code === DATE_CLOSED) {
      const later = itemsLater(rest.items.slice(next));
      // A date that hasn't ended was refused for another reason, so the items are missing.
      if (later?.date === date) {
        check("event_item_add", error);
        break;
      }
      rest = later;
      next = 0;
      continue;
    }
    next += 1;
    const expected = () => added.filter((other) => isSame(other, item) && (other.everyDate || other.date === date)).length + 1;
    const landed = !error || (!error.code && (await sameCount(supabase, event.id, date, item)) === expected());
    if (landed) added.push({ ...item, date });
    else check("event_item_add", error);
  }
  return complete;
}

type Item = ItemsToAdd["items"][number];
type Added = Item & { date: string };
const isSame = (a: Item, b: Item) => a.name === b.name && a.needed === b.needed;

/** An add makes a new item each time, so one whose answer was lost is looked for and never sent again. Members can add to the list meanwhile, so theirs don't count. Null when the list couldn't be read. */
async function sameCount(supabase: BrowserClient, eventId: string, date: string, item: Item): Promise<number | null> {
  const { data, error } = await supabase.rpc("event_items_list", { _event_id: eventId, _date: date });
  if (error || !data) return null;
  return (data as unknown as EventItemList).items.filter((held) => !held.is_member_added && held.name === item.name && held.needed === item.needed).length;
}
