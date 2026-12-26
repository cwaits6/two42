import { ReadError } from "@/data/backend";
import type { GettingThereBackend } from "@/data/gettingThere";
import type { Event } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";
import { NO_GETTING_THERE, type ContactPerson, type GettingThereValues } from "@/shared/gettingThere";
import { dayKey } from "@/shared/zone";

export type DemoGettingThere = GettingThereBackend & {
  /** Keeps the values a new event was added with. */
  keep(rootEventId: string, values: Partial<GettingThereValues>): void;
};

/**
 * "Getting there" on the demo's own list, held for each event or series and never for one date of
 * it. The contact's number follows the database's rule: only on the days the shown date runs, to
 * someone Going with a spot or Maybe, or to the group when the event asks for no RSVPs.
 */
export function createDemoGettingThere({
  events,
  values = new Map(),
  zone,
  canEdit,
  hosts,
  person,
  phoneOf,
  isListed,
  isMember,
  answered,
  now = () => new Date(),
}: {
  events: Event[];
  values?: Map<string, GettingThereValues>;
  zone: string;
  /** Whether the signed-in person edits the event, or with no event adds one to the group. */
  canEdit: (groupId: string, rootEventId: string | null) => boolean;
  /** The event's hosts, or with no event the hosts a new one in the group would have. */
  hosts: (groupId: string, rootEventId: string | null) => string[];
  /** Null for someone the signed-in person can't be shown. */
  person: (id: string) => ContactPerson | null;
  phoneOf: (id: string) => string | null;
  /** Whether the directory lists the person to the signed-in person. */
  isListed: (id: string) => boolean;
  isMember: (groupId: string) => boolean;
  /** Whether the signed-in person's answer for the date is Going with a spot or Maybe. */
  answered: (root: Event, date: string) => boolean;
  now?: () => Date;
}): DemoGettingThere {
  const rootOf = (groupId: string, id: string) => events.find((e) => e.group_id === groupId && e.id === id && !e.series_id);
  const day = (iso: string) => dayKey(iso, zone);
  const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  const plusDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  /** The first and last calendar day of the date, or null when it is cancelled or not a date of the event. */
  const daysOf = (root: Event, date: string): { first: string; last: string; own: Event | null } | null => {
    if (root.is_cancelled || root.event_cancelled_at) return null;
    const own = events.find((e) => e.series_id === root.id && day(e.series_occurrence_date ?? e.start_time) === date) ?? null;
    if (own) {
      if (own.is_cancelled || own.date_cancelled_at) return null;
      return { first: day(own.start_time), last: day(own.end_time ?? own.start_time), own };
    }
    if (!root.recurrence_frequency && day(root.start_time) !== date) return null;
    return { first: date, last: plusDays(date, daysBetween(day(root.start_time), day(root.end_time ?? root.start_time))), own };
  };

  const phoneFor = (root: Event, date: string, contactId: string) => {
    if (!hosts(root.group_id, root.id).includes(contactId)) return null;
    const days = daysOf(root, date);
    const today = day(now().toISOString());
    if (!days || today < days.first || today > days.last) return null;
    const asks = days.own?.is_rsvp_enabled ?? root.is_rsvp_enabled;
    const reads = asks ? answered(root, date) : isMember(root.group_id);
    return reads && isListed(contactId) ? phoneOf(contactId) : null;
  };

  return {
    keep(rootEventId, kept) {
      values.set(rootEventId, { ...NO_GETTING_THERE, ...values.get(rootEventId), ...kept });
    },

    async eventGettingThere(_viewer, groupId, rootEventId, date) {
      const root = rootOf(groupId, rootEventId);
      if (!root) throw new ReadError("Getting there read failed");
      const { contact_profile_id: contactId, ...texts } = values.get(rootEventId) ?? NO_GETTING_THERE;
      const contact = contactId ? person(contactId) : null;
      return { ...texts, contact, contactId, phone: contact && contactId ? phoneFor(root, date, contactId) : null };
    },

    async eventContactChoices(_viewer, groupId, rootEventId) {
      if (rootEventId && !rootOf(groupId, rootEventId)) return [];
      if (!canEdit(groupId, rootEventId)) return [];
      return hosts(groupId, rootEventId).flatMap((id) => person(id) ?? []);
    },

    async saveGettingThere(_viewer, groupId, rootEventId, change) {
      const allowed = !!rootOf(groupId, rootEventId) && canEdit(groupId, rootEventId);
      const contact = change.contact_profile_id;
      if (!allowed || (contact && !hosts(groupId, rootEventId).includes(contact))) {
        return { ok: false, message: failureMessage("save the event") };
      }
      values.set(rootEventId, { ...NO_GETTING_THERE, ...values.get(rootEventId), ...change });
      return { ok: true };
    },
  };
}
