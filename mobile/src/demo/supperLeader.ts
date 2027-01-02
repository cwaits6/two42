// The leader's side of the demo Supper club, over the same rows the member's side reads, so a
// change made here shows on the Supper club page. Nothing here sends email.
import type { SupperLeaderBackend } from "@/data/supperLeaderBackend";
import type { LeaderRotation, LeaderRotationData, SupperRotationRead } from "@/data/supperLeaderTypes";
import type { Person } from "@/data/supperTypes";
import { deletedNotice, movedNotice, publishedNotice, rotationDeletedNotice } from "@/shared/emailOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { addressRow } from "@/shared/hostingFields";
import { parseDraft, type Draft } from "@/shared/supperShuffle";
import { dayKey } from "@/shared/zone";

import { DEMO_SUPPER, DEMO_SUPPER_ACCOUNTS, type DemoSupperStore } from "./supperClub";

const ZONE = "America/New_York";
const SENT = { sent: 0, unsent: false };
const DATE_HAPPENED = "A date whose suppers have happened stays.";
const TABLES_CHANGED = "The tables changed since you confirmed them. Check them and publish again.";
const ROTATION_CHANGED = "The rotation has changed. Refresh and try again.";
const ANOTHER_ROTATION = "Another rotation in this group is taking sign-ups or running.";

type Extra = Omit<LeaderRotation, "id" | "title" | "status" | "format" | "signup_closes_on" | "previous_rotation_id" | "bring_list_enabled">;

const id = (kind: string, n: number) => `5${kind}000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

/** The form's columns the member side's rows don't carry, from a rotation's dates. */
function extraFor(store: DemoSupperStore, rotationId: string, format: string): Extra {
  const days = store.dates.filter((d) => d.rotation_id === rotationId).map((d) => dayKey(d.starts_at, ZONE)).sort();
  const first = days[0] ?? dayKey(new Date().toISOString(), ZONE);
  const last = days[days.length - 1] ?? first;
  return {
    starts_on: first,
    ends_on: last,
    length_months: null,
    repeat_kind: "weeks",
    repeat_weeks: 4,
    repeat_week_of_month: null,
    weekday: new Date(`${first}T12:00:00Z`).getUTCDay(),
    default_start_time: format === "new_tables" ? "18:30:00" : "18:00:00",
    table_size_min: 6,
    table_size_max: 8,
    allow_back_to_back_hosting: false,
  };
}

/** Fixture leader screens for the simulator checks: whoever manages the group's Supper club reads and changes every row. */
export function createDemoSupperLeader(store: DemoSupperStore): SupperLeaderBackend {
  const extras = new Map<string, Extra>(store.rotations.map((r) => [r.id, extraFor(store, r.id, r.format)]));
  const tables = new Map<string, LeaderRotationData["tables"]>([
    [DEMO_SUPPER.rotationA, [{ id: id("c", 1), rotation_date_id: null, position: 0 }]],
  ]);
  const drafts = new Map<string, unknown>();
  let count = 100;
  const next = (kind: string) => id(kind, ++count);
  const refused = (action: string) => ({ ok: false as const, message: failureMessage(action) });

  const people = (ids: (p: { id: string; groups: { id: string }[] }) => boolean): Person[] =>
    DEMO_SUPPER_ACCOUNTS(store)
      .filter(ids)
      .map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, firstName: p.first_name, familyId: p.family_id }))
      .sort((a, b) => a.name.localeCompare(b.name));

  const rotationOf = (groupId: string, rotationId: string): LeaderRotation | null => {
    const row = store.rotations.find((r) => r.id === rotationId && r.group_id === groupId);
    if (!row) return null;
    const { group_id: _, created_at: __, ...rest } = row;
    return { ...rest, ...(extras.get(row.id) ?? extraFor(store, row.id, row.format)) };
  };

  function read(groupId: string, rotationId: string): SupperRotationRead {
    const rotation = rotationOf(groupId, rotationId);
    if (!rotation) return { rotation: null, data: null, partyPeople: [], groupPeople: [] };
    const inRotation = new Set(store.parties.filter((p) => p.rotation_id === rotation.id).map((p) => p.id));
    const suppers = store.suppers
      .filter((d) => d.rotation_id === rotation.id)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
    const supperIds = new Set(suppers.map((d) => d.id));
    const members = store.members.filter((m) => inRotation.has(m.party_id));
    const named = new Set(members.map((m) => m.profile_id));
    return {
      rotation,
      data: {
        dates: store.dates
          .filter((d) => d.rotation_id === rotation.id)
          .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
          .map(({ id: dateId, starts_at }) => ({ id: dateId, starts_at })),
        parties: store.parties.filter((p) => inRotation.has(p.id)).map(({ rotation_id: _, ...p }) => p),
        members,
        addresses: store.addresses.filter((a) => inRotation.has(a.party_id)),
        notes: store.notes.filter((n) => inRotation.has(n.party_id)),
        unavailable: store.unavailable.filter((u) => inRotation.has(u.party_id)),
        seats: store.seats.filter((s) => inRotation.has(s.party_id)),
        suppers: suppers.map(({ rotation_id: _, ...d }) => d),
        replies: store.replies.filter((r) => supperIds.has(r.supper_id)),
        contributions: store.contributions.filter((c) => supperIds.has(c.supper_id)),
        tables: tables.get(rotation.id) ?? [],
      },
      partyPeople: people((p) => named.has(p.id)),
      groupPeople: people((p) => p.groups.some((g) => g.id === groupId)),
    };
  }

  const dateOf = (dateId: string) => store.dates.find((d) => d.id === dateId);
  const happened = (dateId: string) =>
    store.suppers.some((d) => d.rotation_date_id === dateId && Date.parse(d.starts_at) <= Date.now());

  return {
    supperRotation: async (_viewer, group, rotationId) => read(group.groupId, rotationId),
    supperTables: async (_viewer, group, rotationId) => ({
      ...read(group.groupId, rotationId),
      draft: drafts.get(rotationId) ?? null,
      pastTables: [],
    }),
    supperRotationForm: async (_viewer, group, { rotationId, fromId }) => ({
      rotation: rotationId || fromId ? rotationOf(group.groupId, (rotationId ?? fromId)!) : null,
      takenTitles: store.rotations.filter((r) => r.group_id === group.groupId && r.id !== rotationId).map((r) => r.title),
    }),

    async supperRotationAdd(_viewer, groupId, row, previousRotationId, starts) {
      const rotationId = next("a");
      const { title, format, signup_closes_on, bring_list_enabled, ...extra } = row;
      store.rotations.push({
        id: rotationId,
        group_id: groupId,
        title,
        status: "draft",
        format,
        signup_closes_on,
        previous_rotation_id: previousRotationId,
        bring_list_enabled,
        created_at: new Date().toISOString(),
      });
      extras.set(rotationId, extra);
      for (const starts_at of starts) store.dates.push({ id: next("d"), rotation_id: rotationId, starts_at });
      return { ok: true, rotationId, datesAdded: true };
    },

    async supperRotationSave(_viewer, rotationId, row) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (!rotation) return refused("save the rotation");
      const { title, format, signup_closes_on, bring_list_enabled, ...extra } = row;
      Object.assign(rotation, {
        ...(title === undefined ? {} : { title }),
        ...(format === undefined ? {} : { format }),
        ...(signup_closes_on === undefined ? {} : { signup_closes_on }),
        ...(bring_list_enabled === undefined ? {} : { bring_list_enabled }),
      });
      extras.set(rotationId, { ...extras.get(rotationId)!, ...extra });
      return { ok: true };
    },

    async supperRotationOpen(_viewer, rotationId) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (!rotation) return refused("open sign-ups");
      const running = store.rotations.some(
        (r) => r.group_id === rotation.group_id && r.id !== rotationId && (r.status === "open" || r.status === "published"),
      );
      if (running) return { ok: false, message: ANOTHER_ROTATION };
      rotation.status = "open";
      return { ok: true };
    },

    async supperRotationEnd(_viewer, rotationId) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (!rotation) return refused("end the rotation");
      rotation.status = "ended";
      return { ok: true };
    },

    async supperRotationDelete(rotationId, status) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (!rotation) return refused("delete the rotation");
      if (rotation.status !== status) return { ok: false, message: ROTATION_CHANGED };
      const parties = new Set(store.parties.filter((p) => p.rotation_id === rotationId).map((p) => p.id));
      const suppers = new Set(store.suppers.filter((d) => d.rotation_id === rotationId).map((d) => d.id));
      store.rotations = store.rotations
        .filter((r) => r.id !== rotationId)
        .map((r) => (r.previous_rotation_id === rotationId ? { ...r, previous_rotation_id: null } : r));
      store.dates = store.dates.filter((d) => d.rotation_id !== rotationId);
      store.parties = store.parties.filter((p) => !parties.has(p.id));
      store.members = store.members.filter((m) => !parties.has(m.party_id));
      store.addresses = store.addresses.filter((a) => !parties.has(a.party_id));
      store.notes = store.notes.filter((n) => !parties.has(n.party_id));
      store.unavailable = store.unavailable.filter((u) => !parties.has(u.party_id));
      store.seats = store.seats.filter((s) => !parties.has(s.party_id));
      store.suppers = store.suppers.filter((d) => !suppers.has(d.id));
      store.replies = store.replies.filter((r) => !suppers.has(r.supper_id));
      store.contributions = store.contributions.filter((c) => !suppers.has(c.supper_id));
      tables.delete(rotationId);
      drafts.delete(rotationId);
      extras.delete(rotationId);
      return { ok: true, notice: rotationDeletedNotice(SENT) };
    },

    async supperDateAdd(_viewer, rotationId, _groupId, startsAt) {
      const extra = extras.get(rotationId);
      if (!extra) return refused("add the date");
      const day = dayKey(startsAt, ZONE);
      if (day < extra.starts_on || day > extra.ends_on) return { ok: false, message: "Choose a date within the rotation." };
      store.dates.push({ id: next("d"), rotation_id: rotationId, starts_at: new Date(startsAt).toISOString() });
      return { ok: true };
    },

    async supperDatesPropose(rotationId, starts) {
      // As the database does: a date still listed keeps its id, and answers naming a dropped one go with it.
      const listed = new Set(starts.map((s) => Date.parse(s)));
      const dropped = new Set(
        store.dates.filter((d) => d.rotation_id === rotationId && !listed.has(Date.parse(d.starts_at))).map((d) => d.id),
      );
      store.dates = store.dates.filter((d) => !dropped.has(d.id));
      store.unavailable = store.unavailable.filter((u) => !dropped.has(u.rotation_date_id));
      for (const party of store.parties) {
        if (party.preferred_rotation_date_id && dropped.has(party.preferred_rotation_date_id)) party.preferred_rotation_date_id = null;
      }
      const kept = new Set(store.dates.filter((d) => d.rotation_id === rotationId).map((d) => Date.parse(d.starts_at)));
      for (const starts_at of new Set(starts)) {
        if (kept.has(Date.parse(starts_at))) continue;
        kept.add(Date.parse(starts_at));
        store.dates.push({ id: next("d"), rotation_id: rotationId, starts_at });
      }
      return { ok: true };
    },

    async supperDateMove(dateId, startsAt) {
      const date = dateOf(dateId);
      if (!date) return refused("move the date");
      if (Date.parse(date.starts_at) === Date.parse(startsAt)) {
        return { ok: true, notice: movedNotice("Date moved.", { ...SENT, unchanged: true }) };
      }
      if (happened(dateId)) return { ok: false, message: DATE_HAPPENED };
      // Each table's supper on the date moves with it, unless its host moved it on its own.
      for (const supper of store.suppers) {
        if (supper.rotation_date_id !== dateId || supper.starts_at !== date.starts_at) continue;
        supper.starts_at = new Date(startsAt).toISOString();
        supper.host_unavailable = false;
        store.replies = store.replies.filter((r) => r.supper_id !== supper.id);
      }
      date.starts_at = new Date(startsAt).toISOString();
      return { ok: true, notice: movedNotice("Date moved.", SENT) };
    },

    async supperDateDelete(dateId) {
      if (!dateOf(dateId)) return refused("delete the date");
      if (happened(dateId)) return { ok: false, message: DATE_HAPPENED };
      const gone = new Set(store.suppers.filter((d) => d.rotation_date_id === dateId).map((d) => d.id));
      store.suppers = store.suppers.filter((d) => !gone.has(d.id));
      store.replies = store.replies.filter((r) => !gone.has(r.supper_id));
      store.contributions = store.contributions.filter((c) => !gone.has(c.supper_id));
      store.dates = store.dates.filter((d) => d.id !== dateId);
      return { ok: true, notice: deletedNotice(SENT) };
    },

    async supperDraftSave(_viewer, rotationId, _groupId, draft: Draft) {
      drafts.set(rotationId, JSON.parse(JSON.stringify(draft)));
      return { ok: true };
    },

    async supperPublish(rotationId, confirmed) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (JSON.stringify(drafts.get(rotationId)) !== JSON.stringify(confirmed)) {
        return { ok: false, message: TABLES_CHANGED, reload: true };
      }
      const draft = parseDraft(drafts.get(rotationId));
      if (!rotation || !draft) return { ok: false, message: "Check the tables and try again." };
      const now = new Date().toISOString();
      const kept = tables.get(rotationId) ?? [];
      const published: LeaderRotationData["tables"] = [];
      const changed = new Set<string>();
      draft.tables.forEach((t, position) => {
        const tableId = t.tableId ?? next("c");
        published.push({ id: tableId, rotation_date_id: t.rotationDateId, position });
        for (const seat of store.seats) {
          if (seat.table_id === tableId && !seat.left_at && !t.partyIds.includes(seat.party_id)) seat.left_at = now;
        }
        for (const partyId of t.partyIds) {
          if (store.seats.some((s) => s.table_id === tableId && s.party_id === partyId && !s.left_at)) continue;
          store.seats.push({ table_id: tableId, party_id: partyId, left_at: null });
          changed.add(partyId);
          const party = store.parties.find((p) => p.id === partyId);
          if (party?.status === "waitlisted") party.status = "signed_up";
        }
        for (const host of t.hosts) {
          const supper = store.suppers.find((d) => d.table_id === tableId && d.rotation_date_id === host.rotationDateId);
          if (supper) {
            if (Date.parse(supper.starts_at) > Date.now() && supper.host_party_id !== host.partyId) {
              supper.host_party_id = host.partyId;
              supper.host_unavailable = false;
              changed.add(tableId);
            }
            continue;
          }
          const date = dateOf(host.rotationDateId);
          if (!date) continue;
          store.suppers.push({
            id: next("e"),
            rotation_id: rotationId,
            table_id: tableId,
            rotation_date_id: date.id,
            starts_at: date.starts_at,
            length_minutes: 120,
            host_party_id: host.partyId,
            host_unavailable: false,
          });
          changed.add(tableId);
        }
      });
      tables.set(rotationId, [...kept.filter((k) => !published.some((p) => p.id === k.id)), ...published]);
      rotation.status = "published";
      drafts.delete(rotationId);
      return { ok: true, notice: publishedNotice({ ...SENT, changed: changed.size }) };
    },

    async supperHostingDetails(_viewer, { party, rotationId, groupId, seats, address }) {
      const row = store.parties.find((p) => p.id === party.id);
      if (!row) return refused("save the hosting details");
      const { rotation_id: _, group_id: __, ...stored } = addressRow({ party_id: party.id, rotation_id: rotationId, group_id: groupId }, address);
      store.addresses = [...store.addresses.filter((a) => a.party_id !== party.id), stored];
      row.can_host = true;
      row.seats = Number(seats);
      return { ok: true };
    },

    async supperPartyAdd(rotationId, profileIds) {
      const rotation = store.rotations.find((r) => r.id === rotationId);
      if (!rotation) return refused("add the party");
      const taken = store.members.some(
        (m) => profileIds.includes(m.profile_id) && store.parties.some((p) => p.id === m.party_id && p.rotation_id === rotationId),
      );
      if (taken) return { ok: false, message: "Someone in this party is already signed up for this rotation." };
      const partyId = next("b");
      store.parties.push({
        id: partyId,
        rotation_id: rotationId,
        status: rotation.status === "published" ? "waitlisted" : "signed_up",
        can_host: false,
        seats: null,
        preferred_rotation_date_id: null,
        kids_welcome: null,
        access_notes: null,
        pets: null,
      });
      for (const profile_id of profileIds) store.members.push({ party_id: partyId, profile_id });
      return { ok: true };
    },

    async supperPartyRemove(_viewer, partyId, published) {
      const party = store.parties.find((p) => p.id === partyId);
      if (!party) return refused("remove the party");
      if (published) {
        party.status = "withdrawn";
        const left = new Date().toISOString();
        for (const seat of store.seats) if (seat.party_id === partyId && !seat.left_at) seat.left_at = left;
        return { ok: true };
      }
      store.parties = store.parties.filter((p) => p.id !== partyId);
      store.members = store.members.filter((m) => m.party_id !== partyId);
      return { ok: true };
    },
  };
}
