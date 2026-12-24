// A Supper club only the demo backend has: supabase/seed.sql seeds none. Group A
// has a rotation with its tables published; Group B has one taking sign-ups.
import { DateTime } from "luxon";

import type { SupperBackend } from "@/data/supperBackend";
import { addressFields, currentRotation, managesSupperClub, peopleOf } from "@/data/supperReads";
import type { AddressRow, PartyRow, Person, RotationData, RotationRow, SupperClubRead, SupperRow } from "@/data/supperTypes";
import { movedNotice } from "@/shared/emailOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { addressRow, NO_ADDRESS } from "@/shared/hostingFields";
import { isReplyStatus } from "@/shared/supperLabels";
import { formatAddress, partyName } from "@/shared/supperParty";
import { dayKey } from "@/shared/zone";

import type { DemoDeletions } from "./deletion";
import { DEMO_ADMIN_ID } from "./photos";
import { DEMO_GROUPS, DEMO_HOUSEHOLDS, DEMO_PEOPLE } from "./seedPeople";
import { DEMO_SETUP_MEMBER } from "./setupMember";

const ZONE = "America/New_York";
const [GROUP_A, GROUP_B] = DEMO_GROUPS.map((group) => group.id);

const HENRY = "a0000000-0000-0000-0000-000000000111";
const CHLOE = "a0000000-0000-0000-0000-000000000112";
const AVA = "a0000000-0000-0000-0000-000000000101";
const NOAH = "a0000000-0000-0000-0000-000000000102";
const GRACE = "a0000000-0000-0000-0000-000000000109";
const OWEN = "a0000000-0000-0000-0000-000000000110";
const ETHAN = "a0000000-0000-0000-0000-000000000108";

const id = (kind: string, n: number) => `5${kind}000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

export const DEMO_SUPPER = {
  rotationA: id("a", 1),
  rotationB: id("a", 2),
  hostParty: id("b", 1),
  nextSupper: id("e", 2),
  laterSupper: id("e", 3),
};

/** Each group's About hosting text; Group B's is longer than the sign-up form shows at first. */
export const DEMO_ABOUT_HOSTING: Record<string, string> = {
  [GROUP_A]: "The host provides the main dish and a table. Guests bring the rest.\n\nA simple meal is fine.",
  [GROUP_B]: [
    "The host opens their home and makes the main dish. Guests bring sides, bread, drinks and dessert.",
    "A simple meal is fine. Soup and bread, or pizza, is plenty.",
    "Supper lasts about two hours. Guests help clear the table before they go.",
    "If the date stops working for you, tell the leader and they will find another host.",
  ].join("\n\n"),
};

export type DemoSupperRotation = Rotation;
type Rotation = RotationRow & { group_id: string; created_at: string };
type Party = PartyRow & { rotation_id: string };
export type DemoSupperStore = Store;
type Store = Omit<RotationData, "parties" | "members" | "dates" | "suppers" | "seats"> & {
  rotations: Rotation[];
  dates: { id: string; rotation_id: string; starts_at: string }[];
  parties: Party[];
  members: { party_id: string; profile_id: string }[];
  seats: { table_id: string; party_id: string; left_at: string | null }[];
  suppers: (SupperRow & { rotation_id: string })[];
  feedLinks: Set<string>;
  /** Accounts deleted since the seed, whom no list of people names. */
  deleted: Set<string>;
};

function daysFromToday(days: number, time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return DateTime.now().setZone(ZONE).startOf("day").plus({ days }).set({ hour, minute }).toUTC().toISO()!;
}

function homeAddress(partyId: string, familyName: string): AddressRow {
  const home = DEMO_HOUSEHOLDS.find((h) => h.family_name === familyName)!;
  return {
    party_id: partyId,
    address_line1: home.address_line1,
    address_line2: null,
    city: home.city,
    state: home.state,
    postal_code: home.postal_code,
  };
}

export function seedDemoSupper(): Store {
  return seed();
}

function seed(): Store {
  const party = (n: number, rotation_id: string, fields: Partial<PartyRow> = {}): Party => ({
    id: id("b", n),
    rotation_id,
    status: "signed_up",
    can_host: true,
    seats: 8,
    preferred_rotation_date_id: null,
    kids_welcome: true,
    access_notes: null,
    pets: null,
    ...fields,
  });
  const { rotationA, rotationB } = DEMO_SUPPER;
  const table = id("c", 1);
  const [mockingham, sampleton, testwell, waiting] = [1, 2, 3, 4].map((n) => id("b", n));
  const dates = [
    { id: id("d", 1), rotation_id: rotationA, starts_at: daysFromToday(-23, "18:00") },
    { id: id("d", 2), rotation_id: rotationA, starts_at: daysFromToday(5, "18:00") },
    { id: id("d", 3), rotation_id: rotationA, starts_at: daysFromToday(33, "18:00") },
    { id: id("d", 4), rotation_id: rotationB, starts_at: daysFromToday(24, "18:30") },
    { id: id("d", 5), rotation_id: rotationB, starts_at: daysFromToday(52, "18:30") },
  ];
  const supper = (n: number, host: string): Store["suppers"][number] => ({
    id: id("e", n),
    rotation_id: rotationA,
    table_id: table,
    rotation_date_id: dates[n - 1].id,
    starts_at: dates[n - 1].starts_at,
    length_minutes: 120,
    host_party_id: host,
    host_unavailable: false,
  });
  const suppers = [supper(1, testwell), supper(2, mockingham), supper(3, sampleton)];
  return {
    rotations: [
      {
        id: rotationA,
        group_id: GROUP_A,
        title: "Winter suppers",
        status: "published",
        format: "same_table_rotating",
        signup_closes_on: dayKey(daysFromToday(-40, "12:00"), ZONE),
        previous_rotation_id: null,
        bring_list_enabled: true,
        created_at: daysFromToday(-60, "12:00"),
      },
      {
        id: rotationB,
        group_id: GROUP_B,
        title: "Spring suppers",
        status: "open",
        format: "new_tables",
        signup_closes_on: dayKey(daysFromToday(10, "12:00"), ZONE),
        previous_rotation_id: null,
        bring_list_enabled: false,
        created_at: daysFromToday(-3, "12:00"),
      },
    ],
    dates,
    parties: [
      party(1, rotationA),
      party(2, rotationA),
      party(3, rotationA, { seats: 6 }),
      party(4, rotationA, { status: "waitlisted", can_host: false, seats: null, kids_welcome: null }),
    ],
    members: [
      { party_id: mockingham, profile_id: HENRY },
      { party_id: mockingham, profile_id: CHLOE },
      { party_id: sampleton, profile_id: AVA },
      { party_id: sampleton, profile_id: NOAH },
      { party_id: testwell, profile_id: GRACE },
      { party_id: testwell, profile_id: OWEN },
      { party_id: waiting, profile_id: ETHAN },
    ],
    addresses: [
      homeAddress(mockingham, "Mockingham"),
      homeAddress(sampleton, "Sampleton"),
      homeAddress(testwell, "Testwell"),
    ],
    notes: [{ party_id: testwell, food_notes: "Owen is vegetarian." }],
    unavailable: [],
    seats: [mockingham, sampleton, testwell].map((party_id) => ({ table_id: table, party_id, left_at: null })),
    suppers,
    replies: [
      { supper_id: suppers[1].id, profile_id: AVA, status: "going" },
      { supper_id: suppers[1].id, profile_id: GRACE, status: "going" },
      { supper_id: suppers[1].id, profile_id: OWEN, status: "going" },
      { supper_id: suppers[1].id, profile_id: NOAH, status: "not_going" },
    ],
    contributions: [
      { supper_id: suppers[0].id, party_id: mockingham, item: "Bread" },
      { supper_id: suppers[0].id, party_id: sampleton, item: "Side" },
      { supper_id: suppers[1].id, party_id: sampleton, item: "Dessert" },
      { supper_id: suppers[2].id, party_id: mockingham, item: "Salad" },
    ],
    feedLinks: new Set(),
    deleted: new Set(),
  };
}

export const DEMO_SUPPER_ACCOUNTS = (store: Store) => ACCOUNTS.filter((p) => !store.deleted.has(p.id));

/**
 * Deletes an account's replies and calendar link, and its sign-ups unless someone else signed up
 * with it: a shared sign-up, with its address and food notes, stays with that person.
 */
function forgetSupperAccount(store: Store, profileId: string): void {
  store.deleted.add(profileId);
  store.replies = store.replies.filter((r) => r.profile_id !== profileId);
  store.feedLinks.delete(profileId);
  store.members = store.members.filter((m) => m.profile_id !== profileId);
  const gone = new Set(store.parties.filter((p) => !store.members.some((m) => m.party_id === p.id)).map((p) => p.id));
  store.parties = store.parties.filter((p) => !gone.has(p.id));
  store.addresses = store.addresses.filter((a) => !gone.has(a.party_id));
  store.notes = store.notes.filter((n) => !gone.has(n.party_id));
  store.unavailable = store.unavailable.filter((u) => !gone.has(u.party_id));
  store.seats = store.seats.filter((seat) => !gone.has(seat.party_id));
  store.contributions = store.contributions.filter((c) => !gone.has(c.party_id));
  for (const supper of store.suppers) if (supper.host_party_id && gone.has(supper.host_party_id)) supper.host_party_id = null;
}

const ACCOUNTS = [
  ...DEMO_PEOPLE.filter((p) => p.email),
  { id: DEMO_ADMIN_ID, first_name: "Local", last_name: "Admin", family_id: null, groups: [{ id: GROUP_A }, { id: GROUP_B }] },
  { ...DEMO_SETUP_MEMBER, family_id: null },
];

const personOf = (p: (typeof ACCOUNTS)[number]): Person => ({
  id: p.id,
  name: `${p.first_name} ${p.last_name}`,
  firstName: p.first_name,
  familyId: p.family_id,
});

/** Fixture Supper club for the simulator checks: reads give each person what row security would, and writes change it. */
export function createDemoSupper(
  me: () => string,
  store: Store = seed(),
  deletions?: DemoDeletions,
  aboutHosting: (groupId: string) => string | null = (groupId) => DEMO_ABOUT_HOSTING[groupId] ?? null,
): SupperBackend {
  deletions?.onDelete((profileId) => forgetSupperAccount(store, profileId));
  const accounts = () => DEMO_SUPPER_ACCOUNTS(store);
  // Counts up only: a withdrawn party leaves the list, and its id must not be given out again.
  let partyCount = store.parties.length;
  const refused = (action: string) => ({ ok: false as const, message: failureMessage(action) });
  const groupPeople = (groupId: string) =>
    accounts()
      .filter((p) => p.groups.some((g) => g.id === groupId))
      .map(personOf)
      .sort((a, b) => a.name.localeCompare(b.name));
  const partyOf = (rotationId: string, profileId: string) =>
    store.parties.find(
      (p) => p.rotation_id === rotationId && store.members.some((m) => m.party_id === p.id && m.profile_id === profileId),
    );

  /** One rotation's rows: all of them for whoever manages it, else the viewer's own party and tables. */
  function rotationData(rotation: Rotation, everything: boolean): RotationData {
    const mine = partyOf(rotation.id, me())?.id;
    const inRotation = new Set(store.parties.filter((p) => p.rotation_id === rotation.id).map((p) => p.id));
    const myTables = new Set(store.seats.filter((s) => s.party_id === mine && !s.left_at).map((s) => s.table_id));
    const atMyTables = new Set(store.seats.filter((s) => myTables.has(s.table_id)).map((s) => s.party_id));
    const suppers = store.suppers
      .filter((d) => d.rotation_id === rotation.id && (everything || myTables.has(d.table_id)))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
    const hosting = new Set(suppers.filter((d) => d.host_party_id === mine).map((d) => d.table_id));
    const readable = (partyId: string) => inRotation.has(partyId) && (everything || partyId === mine || atMyTables.has(partyId));
    const own = (partyId: string) => inRotation.has(partyId) && (everything || partyId === mine);
    const supperIds = new Set(suppers.map((d) => d.id));
    return {
      dates: store.dates.filter((d) => d.rotation_id === rotation.id).map(({ id: dateId, starts_at }) => ({ id: dateId, starts_at })),
      parties: store.parties.filter((p) => own(p.id)).map(({ rotation_id: _, ...p }) => p),
      members: store.members.filter((m) => (rotation.status === "open" ? inRotation.has(m.party_id) : readable(m.party_id))),
      addresses: store.addresses.filter((a) => own(a.party_id) || suppers.some((d) => d.host_party_id === a.party_id)),
      notes: store.notes.filter(
        (n) => own(n.party_id) || store.seats.some((s) => s.party_id === n.party_id && hosting.has(s.table_id)),
      ),
      unavailable: store.unavailable.filter((u) => own(u.party_id)),
      seats: store.seats.filter((s) => readable(s.party_id)),
      suppers: suppers.map(({ rotation_id: _, ...d }) => d),
      replies: store.replies.filter((r) => supperIds.has(r.supper_id)),
      contributions: store.contributions.filter((c) => supperIds.has(c.supper_id)),
    };
  }

  return {
    supperClubEnabled: async (_viewer, groupId) => groupId === GROUP_A || groupId === GROUP_B,

    async supperClub(viewer, group): Promise<SupperClubRead> {
      const canManage = managesSupperClub(group);
      const rotation = currentRotation(
        store.rotations
          .filter((r) => r.group_id === group.groupId && (canManage || r.status !== "draft"))
          .sort((a, b) => b.created_at.localeCompare(a.created_at)),
      ) as Rotation | null;
      const none: SupperClubRead = {
        canManage,
        aboutHosting: aboutHosting(group.groupId),
        rotation: rotation && (({ group_id: _, created_at: __, ...row }) => row)(rotation),
        data: null,
        groupPeople: null,
        tablePeople: [],
        last: null,
        prefill: NO_ADDRESS,
        hasFeedLink: false,
      };
      if (!rotation || rotation.status === "draft") return none;
      const data = rotationData(rotation, canManage);
      const people = groupPeople(group.groupId);
      const mine = partyOf(rotation.id, viewer.userId);
      if (rotation.status === "open") {
        if (dayKey(new Date().toISOString(), ZONE) > rotation.signup_closes_on) return { ...none, data };
        const self = accounts().find((p) => p.id === viewer.userId);
        const home = DEMO_HOUSEHOLDS.find((h) => h.id === self?.family_id);
        return { ...none, data, groupPeople: people, prefill: home && !mine ? addressFields(home) : NO_ADDRESS };
      }
      const named = new Set(data.members.map((m) => m.profile_id));
      return {
        ...none,
        data,
        tablePeople: accounts().filter((p) => named.has(p.id)).map(personOf).sort((a, b) => a.name.localeCompare(b.name)),
        groupPeople: !mine && rotation.status === "published" ? people : null,
        hasFeedLink: store.feedLinks.has(viewer.userId),
      };
    },

    async supperSignUp(viewer, input) {
      let partyId = input.partyId;
      const rotation = store.rotations.find((r) => r.id === input.rotationId);
      if (rotation?.status !== "open" || dayKey(new Date().toISOString(), ZONE) > rotation.signup_closes_on) {
        return { ok: false, message: "Sign-ups are closed.", partyId: partyId ?? null };
      }
      if (!partyId) {
        const people = input.partnerId ? [viewer.userId, input.partnerId] : [viewer.userId];
        if (people.some((profileId) => partyOf(input.rotationId, profileId))) {
          return { ok: false, message: "Someone in this party is already signed up for this rotation.", partyId: null };
        }
        partyId = id("b", ++partyCount);
        store.parties.push({
          id: partyId,
          rotation_id: input.rotationId,
          status: "signed_up",
          can_host: false,
          seats: null,
          preferred_rotation_date_id: null,
          kids_welcome: null,
          access_notes: null,
          pets: null,
        });
        for (const profile_id of people) store.members.push({ party_id: partyId, profile_id });
      }
      const party = store.parties.find((p) => p.id === partyId);
      if (!party) return { ok: false, message: failureMessage("save your sign-up"), partyId };
      const { canHost } = input;
      Object.assign(party, {
        can_host: canHost,
        seats: canHost ? Number(input.seats) : null,
        preferred_rotation_date_id:
          canHost && input.format === "same_table_rotating" && input.preferredDateId ? input.preferredDateId : null,
        kids_welcome: canHost ? input.kidsWelcome : null,
        access_notes: (canHost && input.accessNotes.trim()) || null,
        pets: (canHost && input.pets.trim()) || null,
      });
      store.addresses = store.addresses.filter((a) => a.party_id !== partyId);
      if (canHost) {
        const { rotation_id: _, group_id: __, ...row } = addressRow(
          { party_id: partyId, rotation_id: input.rotationId, group_id: input.groupId },
          input.address,
        );
        store.addresses.push(row);
      }
      store.notes = store.notes.filter((n) => n.party_id !== partyId);
      if (input.foodNotes.trim()) store.notes.push({ party_id: partyId, food_notes: input.foodNotes.trim() });
      store.unavailable = store.unavailable.filter((u) => u.party_id !== partyId);
      if (input.format === "new_tables" && canHost) {
        for (const rotation_date_id of input.unavailable) store.unavailable.push({ party_id: partyId, rotation_date_id });
      }
      return { ok: true };
    },

    async supperRemoveSignUp(_viewer, partyId) {
      if (!store.parties.some((p) => p.id === partyId)) return refused("withdraw");
      store.parties = store.parties.filter((p) => p.id !== partyId);
      store.members = store.members.filter((m) => m.party_id !== partyId);
      store.addresses = store.addresses.filter((a) => a.party_id !== partyId);
      store.notes = store.notes.filter((n) => n.party_id !== partyId);
      store.unavailable = store.unavailable.filter((u) => u.party_id !== partyId);
      return { ok: true };
    },

    async supperWithdraw(_viewer, partyId, label) {
      const party = store.parties.find((p) => p.id === partyId);
      if (!party) return refused(label.toLowerCase());
      party.status = "withdrawn";
      // Seats at suppers still to come are freed; this fixture's tables each have one to come.
      const left = new Date().toISOString();
      for (const seat of store.seats) if (seat.party_id === partyId) seat.left_at = left;
      return { ok: true };
    },

    async supperJoinWaitlist(viewer, rotationId, partnerId) {
      const people = partnerId ? [viewer.userId, partnerId] : [viewer.userId];
      if (people.some((profileId) => partyOf(rotationId, profileId))) {
        return { ok: false, message: "Someone in this party is already signed up for this rotation." };
      }
      const partyId = id("b", ++partyCount);
      store.parties.push({
        id: partyId,
        rotation_id: rotationId,
        status: "waitlisted",
        can_host: false,
        seats: null,
        preferred_rotation_date_id: null,
        kids_welcome: null,
        access_notes: null,
        pets: null,
      });
      for (const profile_id of people) store.members.push({ party_id: partyId, profile_id });
      return { ok: true };
    },

    async supperReply(_viewer, supperId, profileId, status) {
      if (!store.suppers.some((d) => d.id === supperId)) return refused("save the reply");
      store.replies = store.replies.filter((r) => !(r.supper_id === supperId && r.profile_id === profileId));
      store.replies.push({ supper_id: supperId, profile_id: profileId, status });
      return { ok: true };
    },

    async supperSaveBringList(_viewer, { supper, items, cleared }) {
      const touched = new Set([...items.map((i) => i.partyId), ...cleared]);
      store.contributions = store.contributions.filter((c) => !(c.supper_id === supper.id && touched.has(c.party_id)));
      for (const { partyId, item } of items) store.contributions.push({ supper_id: supper.id, party_id: partyId, item });
      return { ok: true };
    },

    async supperHostUnavailable(_viewer, supperId, value) {
      const supper = store.suppers.find((d) => d.id === supperId);
      if (!supper) return refused("save that");
      supper.host_unavailable = value;
      return { ok: true };
    },

    async supperLength(_viewer, supperId, minutes) {
      const supper = store.suppers.find((d) => d.id === supperId);
      if (!supper) return refused("change the length");
      supper.length_minutes = minutes;
      return { ok: true };
    },

    async supperMove(supperId, startsAt) {
      const supper = store.suppers.find((d) => d.id === supperId);
      if (!supper) return refused("move the supper");
      const outcome = { sent: 0, unsent: false };
      if (Date.parse(supper.starts_at) === Date.parse(startsAt)) {
        return { ok: true, notice: movedNotice("Supper moved.", { ...outcome, unchanged: true }) };
      }
      if (!(Date.parse(supper.starts_at) > Date.now())) {
        return { ok: false, message: "This supper has already happened, so it can't be moved." };
      }
      if (!(Date.parse(startsAt) > Date.now())) return { ok: false, message: "Pick a date in the future." };
      supper.starts_at = new Date(startsAt).toISOString();
      supper.host_unavailable = false;
      store.replies = store.replies.filter((r) => r.supper_id !== supperId);
      return { ok: true, notice: movedNotice("Supper moved.", outcome) };
    },

    async supperFeedLink() {
      store.feedLinks.add(me());
      return { ok: true, url: "https://demo.invalid/api/supper-club/feed.ics?token=demo" };
    },

    async nextSupper(viewer, groupId) {
      const rotation = store.rotations.find((r) => r.group_id === groupId && r.status === "published");
      const party = rotation && partyOf(rotation.id, viewer.userId);
      if (!rotation || !party) return null;
      const tables = new Set(store.seats.filter((s) => s.party_id === party.id && !s.left_at).map((s) => s.table_id));
      const now = Date.now();
      const supper = store.suppers
        .filter((d) => tables.has(d.table_id) && Date.parse(d.starts_at) > now)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
      if (!supper) return null;
      const isHost = supper.host_party_id === party.id;
      const address = store.addresses.find((a) => a.party_id === supper.host_party_id);
      const reply = store.replies.find((r) => r.supper_id === supper.id && r.profile_id === viewer.userId)?.status;
      const hosts = supper.host_party_id
        ? peopleOf(store, supper.host_party_id).map((profileId) => accounts().find((p) => p.id === profileId)?.first_name ?? "")
        : [];
      return {
        startsAt: supper.starts_at,
        rotationTitle: rotation.title,
        isHost,
        hostNames: isHost ? null : partyName(hosts.filter(Boolean)) || null,
        address: address ? formatAddress(address) : null,
        reply: reply && isReplyStatus(reply) ? reply : null,
        bringing:
          rotation.bring_list_enabled && !isHost
            ? (store.contributions.find((c) => c.supper_id === supper.id && c.party_id === party.id)?.item ?? null)
            : null,
      };
    },
  };
}
