import { useState } from "react";
import { Alert } from "react-native";

import type { PrayerWallRow, Viewer } from "@/data/types";
import { backend } from "@/services";

/** "I'm praying" on a list of requests: flips the row at once, and back if the save fails. */
export function usePraying(viewer: Viewer, rows: PrayerWallRow[], setRows: (rows: PrayerWallRow[]) => void) {
  const [busyId, setBusyId] = useState<string | null>(null);

  async function toggle(request: PrayerWallRow) {
    const praying = !request.i_am_praying;
    const flip = (list: PrayerWallRow[], on: boolean) =>
      list.map((row) =>
        row.id === request.id
          ? { ...row, i_am_praying: on, praying_count: Math.max(0, row.praying_count + (on ? 1 : -1)) }
          : row,
      );
    setBusyId(request.id);
    setRows(flip(rows, praying));
    const result = await backend.setPraying(viewer, request, praying);
    setBusyId(null);
    if (!result.ok) {
      setRows(rows);
      Alert.alert("Not saved", result.message);
    }
  }

  return { busyId, toggle };
}
