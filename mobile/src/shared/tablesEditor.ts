// Copied from components/supperClub/TablesEditor.tsx in the web app; keep the two in step.
// Holds only the members the app uses.
import type { DraftTable, SupperFormat } from "./supperShuffle";

export type HostPick = { id: string; label: string; partyId: string | null; dateIds: string[] };

/**
 * The host selects a table offers, over its dates still open to a new host.
 * A one-host table shows one select while those dates share a host, and one
 * per date once they differ, as after a stand-in is published; a date whose
 * host can't host has its own stand-in picker and is left out.
 */
export function hostPicks(
  t: DraftTable,
  format: SupperFormat,
  isHeld: (rotationDateId: string) => boolean,
  isCantHost: (rotationDateId: string) => boolean,
  dateLabel: Map<string, string>
): HostPick[] {
  const open = t.hosts.filter((h) => !isHeld(h.rotationDateId));
  const perDate = (hosts: typeof open) =>
    hosts.map((h) => ({
      id: `host-${t.key}-${h.rotationDateId}`,
      label: format === "new_tables" ? "Host" : `Host on ${dateLabel.get(h.rotationDateId) ?? "this date"}`,
      partyId: h.partyId,
      dateIds: [h.rotationDateId],
    }));
  if (format !== "same_table_one_host") return perDate(open);
  const regular = open.filter((h) => !isCantHost(h.rotationDateId));
  const hosts = new Set(regular.flatMap((h) => (h.partyId ? [h.partyId] : [])));
  if (hosts.size > 1) return perDate(regular);
  if (regular.length === 0) return [];
  const partyId = [...hosts][0] ?? null;
  // A date the host can't host stays with its own stand-in picker.
  const dateIds = regular.filter((h) => h.partyId === partyId || h.partyId === null).map((h) => h.rotationDateId);
  return [{ id: `host-${t.key}`, label: "Host", partyId, dateIds }];
}
