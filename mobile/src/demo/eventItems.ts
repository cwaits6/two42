import type { EventDetail, WriteResult } from "@/data/backend";
import { ReadError } from "@/data/backend";
import { itemDayLabel, type EventItemsBackend, type ItemAdded } from "@/data/eventItems";
import type { Event, FamilyMemberRelationship } from "@/data/types";
import { dateState } from "@/shared/cancelled";
import {
  ITEM_NEEDED_MAX,
  ITEM_NEEDED_MIN,
  itemName,
  itemNote,
  itemRefusal,
  type EventItem,
  type ItemHousehold,
  type ItemSignUp,
} from "@/shared/eventItems";
import type { NameParts } from "@/shared/names";

/** A member of a group who is not pending, as the list's rules read them. */
export type ItemMember = NameParts & {
  id: string;
  avatar_url: string | null;
  family_id: string | null;
  relationship: FamilyMemberRelationship | null;
  /** Hidden from the directory: never named with a household. */
  is_unlisted: boolean;
  has_login: boolean;
};

type Item = {
  id: string;
  /** The event, or the repeating event for any of its dates. */
  eventId: string;
  /** Null for an item on every date. */
  date: string | null;
  name: string;
  needed: number;
  memberAdded: boolean;
  addedBy: string | null;
  /** An every-date item is on the dates that end after this and not after `closedAt`. */
  openedAt: number;
  closedAt: number | null;
  createdAt: number;
  /** A date's own name and number, or its removal, for an every-date item. */
  own: Map<string, { name: string; needed: number } | "removed">;
};

type SignUp = {
  id: string;
  itemId: string;
  date: string;
  profileId: string | null;
  familyId: string | null;
  note: string | null;
  signedUpBy: string | null;
  assignedBy: string | null;
};

/** An item the demo starts with, and who is on it. */
export type SeededItem = {
  id: string;
  eventId: string;
  date: string | null;
  name: string;
  needed: number;
  signUps: { id: string; date: string; profileId?: string; familyId?: string; note?: string; signedUpBy: string; assignedBy?: string }[];
};

const RELATIONSHIP_ORDER = ["primary", "spouse", "child", "parent", "sibling"];
const NOT_ALLOWED = { code: "42501" };
const BAD_INPUT = { code: "22023" };

const refuse = (error: { code: string; details?: string }): WriteResult => ({ ok: false, message: itemRefusal(error, itemDayLabel) });
const refuseAdd = (error: { code: string }): ItemAdded => ({ ok: false, message: itemRefusal(error, itemDayLabel), code: error.code });
const DONE: WriteResult = { ok: true };
const firstNameOf = (p: NameParts) => p.preferred_name?.trim() || p.first_name?.trim() || null;

/**
 * "What's needed" on the demo's own lists, with the database's rules: the number needed, a household counting
 * once, who sees names, who can act for a household, and a date that has ended or is cancelled only being read.
 */
export function createDemoEventItems({
  events,
  seeded,
  me,
  detail,
  hosts,
  members,
  householdName,
  now = () => Date.now(),
}: {
  events: Event[];
  seeded: SeededItem[];
  me: () => string;
  /** The event as the signed-in person reads it on `date`; null when that date isn't on its calendar. */
  detail: (event: Event, date: string) => Promise<EventDetail | null>;
  /** Whether the signed-in person is one of the event's hosts. */
  hosts: (event: Event) => Promise<boolean>;
  /** The group's members who are not pending. */
  members: (groupId: string) => ItemMember[];
  householdName: (familyId: string) => string | null;
  now?: () => number;
}): {
  backend: EventItemsBackend;
  /** A deleted account's own sign-ups go, and with `lastOf` those of the household it was the last person in. Items it added stay. */
  forget(profileId: string, lastOf: string | null): void;
} {
  const items: Item[] = seeded.map(({ signUps: _, ...item }, index) => ({
    ...item,
    memberAdded: false,
    addedBy: null,
    openedAt: 0,
    closedAt: null,
    createdAt: index,
    own: new Map(),
  }));
  const signUps: SignUp[] = seeded.flatMap((item) =>
    item.signUps.map((s) => ({
      id: s.id,
      itemId: item.id,
      date: s.date,
      profileId: s.profileId ?? null,
      familyId: s.familyId ?? null,
      note: s.note ?? null,
      signedUpBy: s.signedUpBy,
      assignedBy: s.assignedBy ?? null,
    })),
  );
  const membersAdd = new Set<string>();
  let made = 0;
  const newId = () => `d1000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;

  function forget(profileId: string, lastOf: string | null) {
    const gone = (s: SignUp) => s.profileId === profileId || (!!lastOf && s.familyId === lastOf);
    signUps.splice(0, signUps.length, ...signUps.filter((s) => !gone(s)));
    for (const item of items) if (item.addedBy === profileId) item.addedBy = null;
    for (const s of signUps) for (const key of ["signedUpBy", "assignedBy"] as const) if (s[key] === profileId) s[key] = null;
  }

  const rootOf = (eventId: string) => {
    const event = events.find((e) => e.id === eventId);
    return event?.series_id ? events.find((e) => e.id === event.series_id) : event;
  };
  const memberOf = (groupId: string, id: string) => members(groupId).find((p) => p.id === id);
  /** The household the signed-in person can act for on the group's events; null without one, or outside the group. */
  const myHome = (groupId: string) => memberOf(groupId, me())?.family_id ?? null;

  /** The date as the signed-in person reads it. An unknown date counts as ended, so nothing changes on it. */
  async function dateOf(root: Event, date: string) {
    const [read, isHost] = await Promise.all([detail(root, date).catch(() => null), hosts(root)]);
    if (!read) return { endsAt: 0, open: false, isHost };
    const endsAt = Date.parse(read.event.end_time ?? read.event.start_time);
    return { endsAt, open: dateState(read.event, read.event.start_time) === "on" && endsAt > now(), isHost };
  }

  /** The item as `date` shows it; null when it isn't on that date. */
  function shown(item: Item, date: string, endsAt: number) {
    const own = item.own.get(date);
    if (own === "removed") return null;
    const here =
      item.date === date || (item.date === null && endsAt > item.openedAt && (item.closedAt === null || endsAt <= item.closedAt));
    return here ? { name: own?.name ?? item.name, needed: own?.needed ?? item.needed, isOwnDate: !!own } : null;
  }

  const on = (itemId: string, date: string) => signUps.filter((s) => s.itemId === itemId && s.date === date);
  /** Whether a member-added item has a sign-up other than its adder's own or their household's. */
  function hasOtherSignUp(item: Item, groupId: string) {
    const home = item.addedBy ? (memberOf(groupId, item.addedBy)?.family_id ?? null) : null;
    return signUps.some((s) => s.itemId === item.id && s.profileId !== item.addedBy && (s.familyId === null || s.familyId !== home));
  }
  const ownItem = (item: Item, root: Event) =>
    !!memberOf(root.group_id, me()) && item.memberAdded && item.addedBy === me();

  function household(groupId: string, familyId: string, signer: string | null): ItemHousehold {
    const group = members(groupId);
    const name = householdName(familyId) ?? "";
    const same = (other: string) => (householdName(other) ?? "").trim().toLowerCase() === name.trim().toLowerCase();
    const named = signer ? group.find((p) => p.id === signer) : undefined;
    return {
      id: familyId,
      name,
      is_shared_name: group.some((p) => !p.is_unlisted && !!p.family_id && p.family_id !== familyId && same(p.family_id)),
      adults: group
        .filter((p) => p.family_id === familyId && p.relationship !== "child" && !p.is_unlisted)
        .map((p) => ({ id: p.id, name: firstNameOf(p), rank: RELATIONSHIP_ORDER.indexOf(p.relationship ?? "") }))
        .flatMap((p) => (p.name ? [{ ...p, name: p.name, rank: p.rank < 0 ? 10 : p.rank }] : []))
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((p) => p.name),
      signer: named && !named.is_unlisted ? firstNameOf(named) : null,
    };
  }

  /** The item a change is about and the date it is made on, for someone who may change it; a refusal otherwise. */
  async function held(itemId: string, date: string) {
    const item = items.find((i) => i.id === itemId);
    const root = item ? rootOf(item.eventId) : undefined;
    if (!item || !root) return { refusal: refuse(NOT_ALLOWED) };
    const at = await dateOf(root, date);
    if (!at.isHost && !(ownItem(item, root) && !hasOtherSignUp(item, root.group_id))) return { refusal: refuse(NOT_ALLOWED) };
    if (!at.open) return { refusal: refuse({ code: "IT003" }) };
    const here = shown(item, date, at.endsAt);
    if (!here) return { refusal: refuse(BAD_INPUT) };
    return { item, root, at, here };
  }

  /** The dates among `dates` that have ended. */
  async function ended(root: Event, dates: Iterable<string>) {
    const past = new Set<string>();
    for (const date of new Set(dates)) if ((await dateOf(root, date)).endsAt <= now()) past.add(date);
    return past;
  }
  const datesOf = (item: Item) => [...signUps.filter((s) => s.itemId === item.id).map((s) => s.date), ...item.own.keys()];

  /** Leaves the dates that have ended with the item as it was: a closed copy takes their sign-ups and own versions. */
  function keepEnded(item: Item, past: Set<string>) {
    const copy: Item = { ...item, id: newId(), closedAt: now(), own: new Map() };
    items.push(copy);
    for (const s of signUps) if (s.itemId === item.id && past.has(s.date)) s.itemId = copy.id;
    for (const [date, own] of [...item.own]) {
      if (!past.has(date)) continue;
      copy.own.set(date, own);
      item.own.delete(date);
    }
    item.openedAt = now();
  }

  async function signUp(itemId: string, date: string, forHousehold: boolean, note: string, assigned?: string): Promise<WriteResult> {
    const item = items.find((i) => i.id === itemId);
    const root = item ? rootOf(item.eventId) : undefined;
    const self = root ? memberOf(root.group_id, me()) : undefined;
    if (!item || !root || !self) return refuse(NOT_ALLOWED);
    const at = await dateOf(root, date);
    if (assigned !== undefined && !at.isHost) return refuse(NOT_ALLOWED);
    if (!at.open) return refuse({ code: "IT003" });
    const here = shown(item, date, at.endsAt);
    const clean = itemNote(note);
    if (!here || clean === null) return refuse(BAD_INPUT);
    if (assigned !== undefined && !memberOf(root.group_id, assigned)) return refuse(BAD_INPUT);
    if (forHousehold && !self.family_id) return refuse(NOT_ALLOWED);
    const profileId = forHousehold ? null : (assigned ?? self.id);
    const familyId = forHousehold ? self.family_id : null;
    // A second tap changes nothing.
    if (on(itemId, date).some((s) => (forHousehold ? s.familyId === familyId : s.profileId === profileId))) return DONE;
    if (on(itemId, date).length >= here.needed) return refuse({ code: "IT001" });
    signUps.push({ id: newId(), itemId, date, profileId, familyId, note: clean || null, signedUpBy: self.id, assignedBy: assigned ? self.id : null });
    return DONE;
  }

  /** The sign-up, for the person on it or someone who can act for its household; `asHost` lets a host in too. */
  async function heldSignUp(signUpId: string, asHost: boolean) {
    const signUp = signUps.find((s) => s.id === signUpId);
    const item = signUp ? items.find((i) => i.id === signUp.itemId) : undefined;
    const root = item ? rootOf(item.eventId) : undefined;
    if (!signUp || !root) return null;
    const at = await dateOf(root, signUp.date);
    const self = memberOf(root.group_id, me());
    const theirs = !!self && (signUp.profileId === self.id || (!!signUp.familyId && signUp.familyId === self.family_id));
    if (!theirs && !(asHost && at.isHost)) return { refusal: refuse(NOT_ALLOWED) };
    if (!at.open) return { refusal: refuse({ code: "IT003" }) };
    return { signUp };
  }

  const backend: EventItemsBackend = {
    async eventItems(eventId, date) {
      const root = rootOf(eventId);
      const self = root ? memberOf(root.group_id, me()) : undefined;
      if (!root || !self) return null;
      const at = await dateOf(root, date);
      const home = myHome(root.group_id);
      const sees = at.isHost || root.show_attendee_list;
      const listed = items
        .filter((item) => item.eventId === root.id)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .flatMap((item) => {
          const here = shown(item, date, at.endsAt);
          return here ? [{ item, here }] : [];
        });
      return {
        can_change: at.open,
        is_host: at.isHost,
        repeats: !!root.recurrence_frequency,
        members_add_items: membersAdd.has(root.id),
        sees_names: sees,
        my_household: home ? household(root.group_id, home, self.id) : null,
        items: listed.map(
          ({ item, here }): EventItem => ({
            id: item.id,
            name: here.name,
            needed: here.needed,
            taken: on(item.id, date).length,
            is_every_date: item.date === null,
            is_own_date: here.isOwnDate,
            is_member_added: item.memberAdded,
            can_edit: at.open && (at.isHost || (ownItem(item, root) && !hasOtherSignUp(item, root.group_id))),
          }),
        ),
        signups: listed.flatMap(({ item }) =>
          on(item.id, date)
            .filter((s) => sees || s.profileId === self.id || (!!home && s.familyId === home))
            .map((s): ItemSignUp => {
              const person = s.profileId ? memberOf(root.group_id, s.profileId) : undefined;
              return {
                id: s.id,
                item_id: item.id,
                profile_id: s.profileId,
                first_name: person?.first_name ?? null,
                last_name: person?.last_name ?? null,
                preferred_name: person?.preferred_name ?? null,
                suffix: person?.suffix ?? null,
                avatar_url: person?.avatar_url ?? null,
                household: s.familyId ? household(root.group_id, s.familyId, s.signedUpBy) : null,
                note: s.note,
                is_mine: s.profileId === self.id,
                is_ours: !!home && s.familyId === home,
                is_assigned: s.assignedBy !== null,
              };
            }),
        ),
      };
    },

    async addEventItem(eventId, date, { name, needed, everyDate, forHousehold = false, note = "" }) {
      const root = rootOf(eventId);
      if (!root || !memberOf(root.group_id, me())) return refuseAdd(NOT_ALLOWED);
      const at = await dateOf(root, date);
      if (!at.isHost && !membersAdd.has(root.id)) return refuseAdd(NOT_ALLOWED);
      const clean = itemName(name);
      const inRange = Number.isInteger(needed) && needed >= ITEM_NEEDED_MIN && needed <= ITEM_NEEDED_MAX;
      if (!clean || !inRange || (!at.isHost && needed !== 1)) return refuseAdd(BAD_INPUT);
      if (!at.open) return refuseAdd({ code: "IT003" });
      const item: Item = {
        id: newId(),
        eventId: root.id,
        date: at.isHost && everyDate && root.recurrence_frequency ? null : date,
        name: clean,
        needed,
        memberAdded: !at.isHost,
        addedBy: me(),
        openedAt: now(),
        closedAt: null,
        createdAt: now(),
        own: new Map(),
      };
      items.push(item);
      if (at.isHost) return DONE;
      // The member who adds an item has its sign-up, or the item isn't added.
      const taken = await signUp(item.id, date, forHousehold, note);
      if (!taken.ok) items.splice(items.indexOf(item), 1);
      return taken;
    },

    async changeEventItem(itemId, date, { name, needed, everyDate }) {
      const change = await held(itemId, date);
      if (change.refusal) return change.refusal;
      const { item, root, at, here } = change;
      const clean = itemName(name);
      if (!clean || !Number.isInteger(needed) || needed < ITEM_NEEDED_MIN || needed > ITEM_NEEDED_MAX) return refuse(BAD_INPUT);
      if (!at.isHost && needed !== here.needed) return refuse(NOT_ALLOWED);
      if (item.date === null && everyDate && !here.isOwnDate) {
        const past = await ended(root, datesOf(item));
        // Each date it reaches: not ended, and not on its own.
        const reached = signUps.filter((s) => s.itemId === item.id && !past.has(s.date) && !item.own.has(s.date)).map((s) => s.date);
        const over = [...new Set(reached)].sort().find((day) => reached.filter((d) => d === day).length > needed);
        if (over) {
          return refuse({ code: "IT002", details: JSON.stringify({ count: reached.filter((d) => d === over).length, date: over }) });
        }
        keepEnded(item, past);
        item.name = clean;
        item.needed = needed;
        return DONE;
      }
      const taken = on(item.id, date).length;
      if (taken > needed) return refuse({ code: "IT002", details: JSON.stringify({ count: taken, date: null }) });
      if (item.date === null) item.own.set(date, { name: clean, needed });
      else Object.assign(item, { name: clean, needed });
      return DONE;
    },

    async deleteEventItem(itemId, date, everyDate, seen) {
      const change = await held(itemId, date);
      if (change.refusal) return change.refusal;
      const { item, root } = change;
      if ((await backend.itemSignUpCount(itemId, date, everyDate)) > seen) return refuse({ code: "IT004" });
      const drop = (gone: (s: SignUp) => boolean) => signUps.splice(0, signUps.length, ...signUps.filter((s) => !gone(s)));
      if (item.date !== null) {
        items.splice(items.indexOf(item), 1);
        drop((s) => s.itemId === item.id);
      } else if (!everyDate) {
        drop((s) => s.itemId === item.id && s.date === date);
        item.own.set(date, "removed");
      } else {
        // The dates that have ended keep it, with their sign-ups.
        const past = await ended(root, datesOf(item));
        drop((s) => s.itemId === item.id && !past.has(s.date));
        for (const day of [...item.own.keys()]) if (!past.has(day)) item.own.delete(day);
        item.closedAt = now();
      }
      return DONE;
    },

    async itemSignUpCount(itemId, date, everyDate) {
      const item = items.find((i) => i.id === itemId);
      const root = item ? rootOf(item.eventId) : undefined;
      if (!item || !root) throw new ReadError("demo");
      if (!(await dateOf(root, date)).isHost && !ownItem(item, root)) throw new ReadError("demo");
      if (!(everyDate && item.date === null)) return on(item.id, date).length;
      const past = await ended(root, datesOf(item));
      return signUps.filter((s) => s.itemId === item.id && !past.has(s.date)).length;
    },

    signUpForItem: (itemId, date, { forHousehold, note }) => signUp(itemId, date, forHousehold, note),

    async setItemNote(signUpId, note) {
      const change = await heldSignUp(signUpId, false);
      if (!change) return refuse(NOT_ALLOWED);
      if (change.refusal) return change.refusal;
      const clean = itemNote(note);
      if (clean === null) return refuse(BAD_INPUT);
      change.signUp.note = clean || null;
      return DONE;
    },

    async removeItemSignUp(signUpId) {
      const change = await heldSignUp(signUpId, true);
      // Gone already: the same to the caller.
      if (!change) return DONE;
      if (change.refusal) return change.refusal;
      // A second removal can arrive while the first is still on its way.
      const at = signUps.indexOf(change.signUp);
      if (at >= 0) signUps.splice(at, 1);
      return DONE;
    },

    async assignChoices(eventId, itemId, date) {
      const root = rootOf(eventId);
      if (!root || !memberOf(root.group_id, me()) || !(await dateOf(root, date)).isHost) return [];
      const taken = new Set(on(itemId, date).map((s) => s.profileId));
      return members(root.group_id)
        .filter((p) => !taken.has(p.id))
        .map(({ id, first_name, last_name, preferred_name, suffix, avatar_url, has_login }) => ({
          id,
          first_name,
          last_name,
          preferred_name,
          suffix,
          avatar_url,
          has_login,
        }));
    },

    assignItem: (itemId, date, profileId) => signUp(itemId, date, false, "", profileId),

    async setMembersAddItems(eventId, on) {
      const root = rootOf(eventId);
      if (!root || !memberOf(root.group_id, me())) return refuse(NOT_ALLOWED);
      if (!(await hosts(root))) return refuse(NOT_ALLOWED);
      if (on) membersAdd.add(root.id);
      else membersAdd.delete(root.id);
      return DONE;
    },
  };
  return { backend, forget };
}
