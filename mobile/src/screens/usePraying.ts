import { useState } from "react";
import { Alert } from "react-native";

import type { PrayerWallRow, Viewer } from "@/data/types";
import { backend } from "@/services";

type Rows = (change: (rows: PrayerWallRow[]) => PrayerWallRow[]) => void;

/** "I'm praying" on a list of requests: flips the row at once, and back if the save fails. */
export function usePraying(viewer: Viewer, updateRows: Rows) {
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());

  // Each toggle changes only its own row, against the list as it stands, so
  // saves on other requests in flight at the same time keep their result.
  // A row that already says so keeps its count.
  const flip = (id: string, on: boolean) =>
    updateRows((list) =>
      list.map((row) =>
        row.id === id && row.i_am_praying !== on ? { ...row, i_am_praying: on, praying_count: Math.max(0, row.praying_count + (on ? 1 : -1)) } : row,
      ),
    );

  const setBusy = (id: string, busy: boolean) =>
    setBusyIds((ids) => {
      const next = new Set(ids);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });

  async function toggle(request: PrayerWallRow) {
    const praying = !request.i_am_praying;
    setBusy(request.id, true);
    flip(request.id, praying);
    const result = await backend.setPraying(viewer, request, praying);
    setBusy(request.id, false);
    // Applied again on success: a read the first flip restarted may have read the row before the save.
    flip(request.id, result.ok ? praying : !praying);
    if (!result.ok) Alert.alert("Not saved", result.message);
  }

  return { busy: (id: string) => busyIds.has(id), toggle };
}
