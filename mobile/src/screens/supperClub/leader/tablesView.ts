// The Tables screen's setup and choices, built from the web's tables page and
// TablesEditor: the same draft, rules and words.

import { peopleOf } from "@/data/supperReads";
import type { LeaderRotation, LeaderRotationData, SupperTablesRead } from "@/data/supperLeaderTypes";
import { bringListFor } from "@/shared/bringList";
import { cantHostSuppers } from "@/shared/supperAttention";
import { pastPairsFromHistory } from "@/shared/supperHistory";
import { supperLengthLabel, supperWhen } from "@/shared/supperLabels";
import { formatAddress, partyName } from "@/shared/supperParty";
import {
  draftFromPublished,
  fitDraft,
  parseDraft,
  supperKey,
  withHeldTables,
  type Draft,
  type DraftTable,
  type ShuffleParty,
  type SupperFormat,
} from "@/shared/supperShuffle";

import { partyNames, shuffleParties } from "./rotationPage";

export type Option = { value: string; label: string };

export interface PublishedSupper {
  id: string;
  line: string;
  host: string;
  cantHost: boolean;
  /** Move supper, Change length and, when the rotation has it, What guests bring. */
  changeable: boolean;
  startsAt: string;
  lengthMinutes: number;
}

export interface TablesSetup {
  rotation: LeaderRotation;
  format: SupperFormat;
  published: boolean;
  dates: Option[];
  parties: ShuffleParty[];
  names: Record<string, string>;
  initialDraft: Draft | null;
  /** Suppers already held, as `supperKey(tableId, rotationDateId)`. */
  heldSuppers: string[];
  futureDateIds: string[];
  /** Suppers still to come whose host can't host: the published host, by `supperKey(tableId, rotationDateId)`. */
  cantHost: Record<string, string>;
  pastPairs: [string, string][];
  publishedSuppers: PublishedSupper[];
  /**
   * Changes with the table ids, dates, parties and the draft as read, so the editor reads its draft again: publishing
   * a held copy would undo a host or draft someone else changed.
   */
  key: string;
}

export function tablesSetup(
  read: SupperTablesRead & { rotation: LeaderRotation; data: LeaderRotationData },
  zone: string,
  now: Date,
): TablesSetup {
  const { rotation, data } = read;
  const { format } = rotation;
  const published = rotation.status === "published" || rotation.status === "ended";
  const names = Object.fromEntries(partyNames(data, read.partyPeople, "Someone who left"));
  const dates = data.dates.map((d) => ({ value: d.id, label: supperWhen(d.starts_at, zone) }));
  const dateIds = dates.map((d) => d.value);
  const fromPublished = published
    ? draftFromPublished(
        data.tables.map((t) => ({
          id: t.id,
          rotationDateId: t.rotation_date_id,
          position: t.position,
          partyIds: data.seats.filter((s) => s.table_id === t.id && !s.left_at).map((s) => s.party_id),
          hosts: data.suppers
            .filter((d) => d.table_id === t.id)
            .map((d) => ({ rotationDateId: d.rotation_date_id, partyId: d.host_party_id })),
        })),
        format,
        dateIds,
        0,
      )
    : null;
  const time = now.getTime();
  const heldSuppers = data.suppers
    .filter((d) => new Date(d.starts_at).getTime() <= time)
    .map((d) => supperKey(d.table_id, d.rotation_date_id));
  const held = new Set(heldSuppers);
  const parsed = read.draft ? parseDraft(read.draft) : null;
  const saved = parsed && fromPublished ? withHeldTables(parsed, fromPublished, dateIds, held) : parsed;
  const parties = shuffleParties(data);
  const fit = (draft: Draft | null) =>
    draft &&
    fitDraft(
      draft,
      format,
      dateIds,
      parties.map((p) => p.id),
      held,
    );
  const cantHost = cantHostSuppers(
    data.suppers.filter((d) => new Date(d.starts_at).getTime() > time),
    data.parties,
  );
  const cantHostIds = new Set(cantHost.map((d) => d.id));
  const addressOf = new Map(data.addresses.map((a) => [a.party_id, formatAddress(a)]));
  // A date is still to come while any of its suppers is: a host may have moved their table's supper past the date it was set on.
  const futureDateIds = data.dates
    .filter((sd) => {
      const onDate = data.suppers.filter((d) => d.rotation_date_id === sd.id);
      return onDate.length > 0
        ? onDate.some((d) => new Date(d.starts_at).getTime() > time)
        : new Date(sd.starts_at).getTime() > time;
    })
    .map((sd) => sd.id);

  const initialDraft = fit(saved) ?? fit(fromPublished);

  return {
    rotation,
    format,
    published,
    dates,
    parties,
    names,
    initialDraft,
    heldSuppers,
    futureDateIds,
    cantHost: Object.fromEntries(cantHost.map((d) => [supperKey(d.table_id, d.rotation_date_id), d.host_party_id])),
    pastPairs: pastPairsFromHistory(
      parties.map((p) => ({ id: p.id, profileIds: peopleOf(data, p.id) })),
      read.pastTables,
    ),
    publishedSuppers: published
      ? data.suppers.map((d) => {
          const table = data.tables.find((t) => t.id === d.table_id);
          const number = table ? data.tables.filter((t) => t.rotation_date_id === table.rotation_date_id).indexOf(table) + 1 : "";
          const address = d.host_party_id ? addressOf.get(d.host_party_id) : undefined;
          return {
            id: d.id,
            line: `Table ${number} · ${supperWhen(d.starts_at, zone)} · ${supperLengthLabel(d.length_minutes)}`,
            host: `${d.host_party_id ? `Host: ${names[d.host_party_id] ?? ""}` : "No host"}${address ? ` · ${address}` : ""}`,
            cantHost: cantHostIds.has(d.id),
            changeable: rotation.status === "published" && new Date(d.starts_at).getTime() > time,
            startsAt: d.starts_at,
            lengthMinutes: d.length_minutes,
          };
        })
      : [],
    key: [data.tables.map((t) => t.id), [...dateIds].sort(), parties.map((party) => party.id).sort(), JSON.stringify(initialDraft)].join("|"),
  };
}

/** What guests bring at one published supper, as the web's tables page hands it to BringListDialog. */
export function leaderBringList(
  read: SupperTablesRead & { rotation: LeaderRotation; data: LeaderRotationData },
  groupId: string,
  supperId: string,
  zone: string,
) {
  const { rotation, data } = read;
  const d = data.suppers.find((s) => s.id === supperId);
  if (!d) return null;
  const firstNames = new Map(read.partyPeople.map((p) => [p.id, p.firstName]));
  return {
    supper: { id: d.id, rotationId: rotation.id, groupId, tableId: d.table_id, label: supperWhen(d.starts_at, zone) },
    ...bringListFor(d, data, (partyId) =>
      partyName(peopleOf(data, partyId).map((id) => firstNames.get(id) ?? "Someone who left")),
    ),
  };
}

/**
 * Once published, a party off a table is seated by hand at one with room,
 * which changes no other table: for each date still to come when tables
 * change each supper, for the rotation otherwise.
 */
export function waitingList(
  draft: Draft | null,
  published: boolean,
  format: SupperFormat,
  dateIds: string[],
  future: Set<string>,
  parties: ShuffleParty[],
): { dateId: string | null; party: ShuffleParty }[] {
  if (!draft || !published) return [];
  if (format === "new_tables") {
    return dateIds
      .filter((d) => future.has(d))
      .flatMap((d) =>
        parties
          .filter((p) => !draft.tables.some((t) => t.rotationDateId === d && t.partyIds.includes(p.id)))
          .map((party) => ({ dateId: d, party })),
      );
  }
  return unseated(draft, parties).map((party) => ({ dateId: null, party }));
}

export function unseated(draft: Draft | null, parties: ShuffleParty[]): ShuffleParty[] {
  return draft ? parties.filter((p) => !draft.tables.some((t) => t.partyIds.includes(p.id))) : [];
}

/** The draft's tables, one group per date when tables change each supper. */
export function tableGroups(draft: Draft | null, format: SupperFormat, dateIds: string[]) {
  if (!draft) return [];
  return format === "new_tables"
    ? dateIds.map((d) => ({ dateId: d as string | null, tables: draft.tables.filter((t) => t.rotationDateId === d) }))
    : [{ dateId: null as string | null, tables: draft.tables }];
}

/** Move to another table, or swap with a party at one, as "move:key" and "swap:key:partyId". */
export function moveChoices(tables: DraftTable[], from: DraftTable, names: Record<string, string>): Option[] {
  return tables
    .filter((o) => o.key !== from.key)
    .flatMap((o) => [
      { value: `move:${o.key}`, label: `Move to Table ${tables.indexOf(o) + 1}` },
      ...o.partyIds.map((other) => ({
        value: `swap:${o.key}:${other}`,
        label: `Swap with ${names[other] ?? "party"} (Table ${tables.indexOf(o) + 1})`,
      })),
    ]);
}

/** Reads a moveChoices value back; a new-tables key carries its own colon ("dateId:2"), party ids do not. */
export function parseMoveChoice(choice: string): { kind: "move" | "swap"; key: string; other: string } {
  const rest = choice.slice(choice.indexOf(":") + 1);
  if (choice.startsWith("move:")) return { kind: "move", key: rest, other: "" };
  const cut = rest.lastIndexOf(":");
  return { kind: "swap", key: rest.slice(0, cut), other: rest.slice(cut + 1) };
}

/** Why publish is held, and the leader's warnings, in the web's words. */
export const BLOCKED = "Every supper needs a host, and every date needs tables, before you can publish.";
export const NO_DRAFT = "Shuffle to make a draft of the tables. Only leaders see it until you publish.";
export const WAITING_HELP =
  "Seat each party at a table with room. Nobody else moves, and only that table gets an email when you publish.";

export function publishCopy(published: boolean) {
  return published
    ? {
        label: "Publish changes",
        title: "Publish these changes?",
        description: "Each person whose table or host changed gets one email. Nobody else does.",
      }
    : {
        label: "Publish tables",
        title: "Publish tables?",
        description: "Each person sees their own table and gets one email with their suppers, dates and host.",
      };
}
