import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import type { FamilyWrite } from "@/data/familyBackend";
import { logError } from "@/log";
import { orderFamily, SAVE_FAILED, type FamilyRow } from "@/shared/familyLinks";
import { useLoad } from "@/shared/useLoad";

import { familyChanged, familyChanges } from "./familyChanges";

/** A family list, read again after each change made anywhere in the app. `refreshes` counts the page's own refreshes. */
export function useFamilyRows(read: () => Promise<FamilyRow[]>, whose: string, refreshes = 0) {
  const { state, reload, refresh } = useLoad(read, [whose], "/profile/family");
  const [busy, setBusy] = useState(false);

  useEffect(() => familyChanges.subscribe(refresh), [refresh]);
  const readFor = useRef(refreshes);
  useEffect(() => {
    if (readFor.current === refreshes) return;
    readFor.current = refreshes;
    refresh();
  }, [refreshes, refresh]);

  /** Success shows only in the list; a failure says so and reads the list again too. */
  async function act(write: () => Promise<FamilyWrite>) {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await write()).ok) Alert.alert(SAVE_FAILED);
    } catch (error) {
      logError("Family save failed", error, { route: "/profile/family" });
      Alert.alert(SAVE_FAILED);
    } finally {
      setBusy(false);
      familyChanged();
    }
  }

  return { state, reload, busy, act, rows: state.status === "ready" ? orderFamily(state.data) : null };
}
