// The rotation page whoever manages the Supper club opens, built from the web's
// rotation page, RotationActions, RotationDates and SignUpList: the same rules and words.

import { peopleOf } from "@/data/supperReads";
import type { LeaderRotation, LeaderRotationData, SupperRotationRead } from "@/data/supperLeaderTypes";
import type { Person } from "@/data/supperTypes";
import { rotationAttention } from "@/shared/supperAttention";
import { rotationDateStarts } from "@/shared/supperDates";
import { FORMAT_LABELS, howOftenLabel, STATUS_LABELS, supperWhen } from "@/shared/supperLabels";
import { formatAddress, partyName } from "@/shared/supperParty";
import { hostsNeeded, tooFewHosts, type ShuffleParty } from "@/shared/supperShuffle";
import { formatEventDate } from "@/shared/zone";

const LEFT = "Someone who left the group";

export interface SignUpRow {
  id: string;
  names: string;
  /** "2 people · Hosts, 8 seats · Waiting for a table" */
  detail: string;
  address: string | null;
  foodNotes: string | null;
  removable: boolean;
}

export interface RotationPageView {
  rotation: LeaderRotation;
  subtitle: string;
  published: boolean;
  /** Dates, sign-ups and the rotation itself change until it ends. */
  editable: boolean;
  actions: {
    openSignUps: boolean;
    tables: "Make tables" | "View tables" | null;
    edit: boolean;
    end: boolean;
    startNext: boolean;
    delete: boolean;
  };
  attention: { cantHost: string[]; hostLeft: string[]; waiting: string | null; room: string | null } | null;
  about: { label: string; value: string }[];
  dates: { id: string; startsAt: string; when: string }[];
  /** The dates the rotation's schedule proposes, for Propose dates again; empty once tables are published. */
  proposed: string[];
  moveDescription: string;
  deleteDescription: string;
  signUps: {
    canChange: boolean;
    counts: { label: string; value: number }[];
    tooFewHosts: string | null;
    rows: SignUpRow[];
    /** Members of the group in no party yet. */
    available: Person[];
  };
}

/** A day, "YYYY-MM-DD", as the web's rotation page writes it. */
export function dayLabel(date: string): string {
  return formatEventDate(`${date}T12:00:00Z`, "UTC");
}

/** The parties still in the rotation, as the shuffle takes them. */
export function shuffleParties(data: LeaderRotationData): ShuffleParty[] {
  return data.parties
    .filter((p) => p.status !== "withdrawn")
    .map((p) => ({
      id: p.id,
      size: peopleOf(data, p.id).length === 2 ? 2 : 1,
      canHost: p.can_host,
      seats: p.seats,
      preferredDateId: p.preferred_rotation_date_id,
      unavailableDateIds: data.unavailable.filter((u) => u.party_id === p.id).map((u) => u.rotation_date_id),
    }));
}

/** Each party's people by name, "Henry and Chloe Mockingham", by party id. */
export function partyNames(data: LeaderRotationData, people: Person[], left = LEFT): Map<string, string> {
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  return new Map(data.parties.map((p) => [p.id, partyName(peopleOf(data, p.id).map((id) => nameOf.get(id) ?? left))]));
}

export function rotationPage(
  read: SupperRotationRead & { rotation: LeaderRotation; data: LeaderRotationData },
  zone: string,
  now: Date,
): RotationPageView {
  const { rotation, data } = read;
  const { status, format } = rotation;
  const published = status === "published";
  const editable = status !== "ended";
  const names = partyNames(data, read.partyPeople);
  const parties = shuffleParties(data);
  const dateIds = data.dates.map((d) => d.id);

  const attention = rotationAttention({
    status,
    format,
    parties: data.parties,
    shuffleParties: parties,
    tables: data.tables,
    seats: data.seats,
    suppers: data.suppers,
    dateIds,
    tableSizeMax: rotation.table_size_max,
    now,
  });
  const tableNumber = (tableId: string) => {
    const table = data.tables.find((t) => t.id === tableId);
    return table ? data.tables.filter((t) => t.rotation_date_id === table.rotation_date_id).indexOf(table) + 1 : 0;
  };
  const tableName = (tableId: string) => {
    const dateId = data.tables.find((t) => t.id === tableId)?.rotation_date_id;
    const date = dateId ? data.dates.find((d) => d.id === dateId) : undefined;
    return `Table ${tableNumber(tableId)}${date ? `, ${supperWhen(date.starts_at, zone)}` : ""}`;
  };
  const supperLine = (supperId: string) => {
    const d = data.suppers.find((x) => x.id === supperId);
    if (!d) return "";
    const host = d.host_party_id ? (names.get(d.host_party_id) ?? "") : "No host";
    return `Table ${tableNumber(d.table_id)} · ${supperWhen(d.starts_at, zone)} · ${host}`;
  };
  const needsAttention = attention.cantHost.length + attention.hostLeft.length + attention.waiting.length > 0;

  const active = data.parties.filter((p) => p.status !== "withdrawn");
  const hosts = active.filter((p) => p.can_host);
  const peopleCount = active.reduce((sum, p) => sum + peopleOf(data, p.id).length, 0);
  const seats = hosts.reduce((sum, p) => sum + (p.seats ?? 0), 0);
  const needed = hostsNeeded(
    parties.reduce((sum, p) => sum + p.size, 0),
    rotation.table_size_max,
  );
  const canChange = status === "open" || published;
  const signedUp = new Set(data.members.map((m) => m.profile_id));

  return {
    rotation,
    subtitle: `${STATUS_LABELS[status]} · ${FORMAT_LABELS[format]}`,
    published,
    editable,
    actions: {
      openSignUps: status === "draft",
      tables: status === "open" ? "Make tables" : published ? "View tables" : null,
      edit: editable,
      end: published,
      startNext: status === "ended",
      delete: status === "draft",
    },
    attention: needsAttention
      ? {
          cantHost: attention.cantHost.map(supperLine),
          hostLeft: attention.hostLeft.map(supperLine),
          waiting: attention.waiting.length > 0 ? attention.waiting.map((id) => names.get(id) ?? "").join("; ") : null,
          room:
            attention.waiting.length === 0
              ? null
              : attention.room.length > 0
                ? `Room at ${attention.room.map((r) => `${tableName(r.tableId)} (${r.free} ${r.free === 1 ? "seat" : "seats"})`).join("; ")}.`
                : "No table has a free seat.",
        }
      : null,
    about: [
      { label: "Runs", value: `${dayLabel(rotation.starts_on)} to ${dayLabel(rotation.ends_on)}` },
      { label: "How often", value: howOftenLabel(rotation) },
      { label: "Table size", value: `${rotation.table_size_min} to ${rotation.table_size_max} people` },
      { label: "Sign-ups close", value: dayLabel(rotation.signup_closes_on) },
    ],
    dates: data.dates.map((d) => ({ id: d.id, startsAt: d.starts_at, when: supperWhen(d.starts_at, zone) })),
    proposed: status === "draft" || status === "open" ? rotationDateStarts(rotation, zone) : [],
    moveDescription: published
      ? "Each table's supper on this date moves too, unless its host already moved it. The people at those tables get an email."
      : "Choose the new date and time.",
    deleteDescription: published
      ? "Each table's supper on this date is deleted too. The people at those tables get an email saying it's off."
      : "It comes off the rotation's dates.",
    signUps: {
      canChange,
      counts: [
        { label: "Parties", value: active.length },
        { label: "Hosts", value: hosts.length },
        { label: "People", value: peopleCount },
        { label: "Seats", value: seats },
      ],
      tooFewHosts: tooFewHosts(format, parties, dateIds, rotation.table_size_max)
        ? format === "new_tables"
          ? `Too few hosts: each supper needs ${needed} free that night.`
          : `Too few hosts: ${peopleCount} people need ${needed} tables, and ${hosts.length} ${hosts.length === 1 ? "party offers" : "parties offer"} to host.`
        : null,
      rows: data.parties.map((p) => {
        const address = data.addresses.find((a) => a.party_id === p.id);
        const count = peopleOf(data, p.id).length;
        return {
          id: p.id,
          names: names.get(p.id) ?? "",
          detail: [
            count === 2 ? "2 people" : "1 person",
            p.can_host ? `Hosts, ${p.seats ?? 0} seats` : null,
            p.status === "waitlisted" ? "Waiting for a table" : null,
            p.status === "withdrawn" ? "Withdrawn" : null,
          ]
            .filter(Boolean)
            .join(" · "),
          address: p.can_host && address ? formatAddress(address) : null,
          foodNotes: data.notes.find((n) => n.party_id === p.id)?.food_notes ?? null,
          removable: canChange && p.status !== "withdrawn",
        };
      }),
      available: read.groupPeople.filter((p) => !signedUp.has(p.id)),
    },
  };
}

/** What Remove party asks, by whether tables are published. */
export function removePartyCopy(names: string, published: boolean): { title: string; description: string } {
  return {
    title: "Remove this party?",
    description: published
      ? `${names}: their seats at suppers still to come are freed. Suppers that have happened keep them.`
      : `${names}: this party comes off the rotation's sign-ups.`,
  };
}
