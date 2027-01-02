import { logError } from "@/log";
import type { CroppedPhoto } from "@/screens/pickPhoto";
import { type CoHost } from "@/shared/coHosts";
import { copiedCoHosts, type CopiedItem, type ItemsLater, type ItemsToAdd } from "@/shared/copyEvent";
import { coverOf, type CoverShape } from "@/shared/coverPhoto";
import type { ContactPerson, GettingThereValues } from "@/shared/gettingThere";
import type { EventQuestion } from "@/shared/questions";
import { replyKey } from "@/shared/replies";

import { ReadError, type Backend } from "./backend";
import type { EditableEvent } from "./eventColumns";
import type { EventFormSettings } from "./eventWrites";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/new";
/** The date takes no items: it ended while the copy was saving, or it was cancelled. */
const DATE_CLOSED = "IT003";

/** Everything the form of a copy starts from, read once when it opens. */
export type EventCopySource = {
  /** The whole event's settings with the title, place, times and Ask for RSVPs of the date copied. */
  event: EditableEvent;
  showAsHost: boolean;
  membersAddItems: boolean;
  there: GettingThereValues;
  coHosts: CoHost[];
  /** With ids of their own: the save refuses one another event holds. */
  questions: EventQuestion[];
  items: CopiedItem[];
  cover: { photo: CroppedPhoto; shape: CoverShape; description: string } | null;
  /** Who can host for the group. */
  contactChoices: ContactPerson[];
  messagesOn: boolean;
  settings: EventFormSettings;
};

type CopyReads = Pick<
  Backend,
  "event" | "eventForEdit" | "eventQuestions" | "eventGettingThere" | "eventItems" | "eventContactChoices" | "messagesEnabled" | "eventFormSettings" | "coverFile"
>;

/**
 * An event as a copy starts from it, or null when the group has no such event or its date was deleted. Throws
 * ReadError when any part couldn't be read: a form never opens with a part missing.
 */
export async function readEventCopy(
  backend: CopyReads,
  viewer: Viewer,
  groupId: string,
  { eventId, occurrence }: { eventId: string; occurrence: string | null },
  newId: () => string,
): Promise<EventCopySource | null> {
  const unread = (step: string) => new ReadError(logError("Event to copy read failed", { code: "unread" }, { route: ROUTE, step }), { code: "unread" });
  const detail = await backend.event(viewer, groupId, eventId, occurrence);
  if (!detail || detail.isDateGone) return null;
  const shown = detail.event;
  if (detail.hosts === "unavailable") throw unread("event_hosts");
  const key = replyKey(shown, viewer.timeZone);
  const root = await backend.eventForEdit(viewer, groupId, shown.series_id ?? shown.id);
  if (!root) return null;
  const cover = coverOf(root);
  const [asks, there, list, contactChoices, messagesOn, settings, photo] = await Promise.all([
    backend.eventQuestions(viewer, root.id),
    backend.eventGettingThere(viewer, groupId, root.id, key.date),
    backend.eventItems(key.eventId, key.date),
    backend.eventContactChoices(viewer, groupId, null),
    backend.messagesEnabled(viewer),
    backend.eventFormSettings(viewer, groupId),
    cover ? backend.coverFile(cover.url) : null,
  ]);
  if (!list) throw unread("event_items_list");
  if (!settings.sharing) throw unread("group_settings");
  const { title, description, location, start_time, end_time, is_rsvp_enabled } = shown;
  return {
    event: { ...root, title, description, location, start_time, end_time, is_rsvp_enabled },
    showAsHost: root.created_by === viewer.userId ? root.show_maker_as_host : true,
    membersAddItems: list.members_add_items,
    there: { parking: there.parking, entrance: there.entrance, accessibility: there.accessibility, contact_profile_id: there.contactId },
    coHosts: copiedCoHosts(detail.hosts, viewer.userId),
    questions: asks.asked.map((q) => ({ ...q, id: newId(), choices: q.choices.map((choice) => ({ ...choice, id: newId() })) })),
    items: list.items.map(({ id, name, needed, is_every_date }) => ({ id, name, needed, everyDate: is_every_date })),
    cover: cover && photo ? { photo, shape: cover.shape, description: cover.description ?? "" } : null,
    contactChoices,
    messagesOn,
    settings,
  };
}

/** What a copy holds that can only be stored once the new event exists. */
export type CopiedParts = {
  coHostIds: readonly string[];
  /** A contact who can only be one as a co-host; null when the event was saved with its contact. */
  contactId: string | null;
  membersAddItems: boolean;
  items: ItemsToAdd | null;
  itemsLater: ItemsLater;
};

type CopyWrites = Pick<Backend, "addCoHost" | "saveGettingThere" | "setMembersAddItems" | "addEventItem" | "eventItems">;

/** Stores the rest of a copy, each part whether or not another failed. True when all of it was stored. */
export async function saveCopiedParts(
  backend: CopyWrites,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  { coHostIds, contactId, membersAddItems, items, itemsLater }: CopiedParts,
): Promise<boolean> {
  let complete = true;
  for (const id of coHostIds) if (!(await backend.addCoHost(viewer, groupId, eventId, id)).ok) complete = false;
  // The database takes a co-host as the contact only once they are a co-host.
  if (contactId && !(await backend.saveGettingThere(viewer, groupId, eventId, { contact_profile_id: contactId })).ok) complete = false;
  if (membersAddItems && !(await backend.setMembersAddItems(eventId, true)).ok) complete = false;
  const added: Added[] = [];
  let rest = items;
  for (let next = 0; rest && next < rest.items.length; ) {
    const { date } = rest;
    const item = rest.items[next];
    const result = await backend.addEventItem(eventId, date, item);
    if (!result.ok && result.code === DATE_CLOSED) {
      const later = itemsLater(rest.items.slice(next));
      // A date that hasn't ended was refused for another reason, so the items are missing.
      if (later?.date === date) return false;
      rest = later;
      next = 0;
      continue;
    }
    next += 1;
    // An add makes a new item each time, so one whose answer was lost is looked for and never sent again.
    const expected = () => added.filter((other) => isSame(other, item) && (other.everyDate || other.date === date)).length + 1;
    const landed = result.ok || (!result.code && (await sameCount(backend, eventId, date, item)) === expected());
    if (landed) added.push({ ...item, date });
    else complete = false;
  }
  return complete;
}

type Item = ItemsToAdd["items"][number];
type Added = Item & { date: string };
const isSame = (a: Item, b: Item) => a.name === b.name && a.needed === b.needed;

/** Members can add to the list meanwhile, so theirs don't count. Null when the list couldn't be read. */
async function sameCount(backend: CopyWrites, eventId: string, date: string, item: Item): Promise<number | null> {
  const list = await backend.eventItems(eventId, date).catch(() => null);
  return list ? list.items.filter((held) => !held.is_member_added && held.name === item.name && held.needed === item.needed).length : null;
}
