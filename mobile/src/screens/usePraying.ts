import { useState } from "react";
import { Alert } from "react-native";

import type { PrayerWallRow, Viewer } from "@/data/types";
import { backend } from "@/services";
import type { ShowDialog } from "@/ui/dialog";

type Rows = (change: (rows: PrayerWallRow[]) => PrayerWallRow[]) => void;

/** "I'm praying" on a list of requests: flips the row at once, and back if the save fails, which `show` says. */
export function usePraying(viewer: Viewer, updateRows: Rows, show: ShowDialog = Alert.alert) {
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());

  // Each toggle changes only its own row, against the list as it stands, so
  // saves on other requests in flight at the same time keep their result.
  const flip = (id: string, on: boolean) =>
    updateRows((list) =>
      list.map((row) =>
        row.id === id ? { ...row, i_am_praying: on, praying_count: Math.max(0, row.praying_count + (on ? 1 : -1)) } : row,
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
    if (!result.ok) {
      flip(request.id, !praying);
      show("Not saved", result.message);
    }
  }

  return { busy: (id: string) => busyIds.has(id), toggle };
}
