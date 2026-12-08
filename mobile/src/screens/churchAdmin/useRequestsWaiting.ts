import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";

/**
 * How many requests wait on a church admin, read again each time the screen comes back to the
 * front, since they are decided on other screens. Never read for anyone else; null while unknown.
 */
export function useRequestsWaiting(viewer: Viewer, refreshing = false): number | null {
  const admin = viewer.role === "admin";
  const { state, refresh } = useLoad(
    () => (admin ? backend.churchRequestsWaiting(viewer) : Promise.resolve(null)),
    [viewer.userId, admin],
    "/profile/admin",
  );
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  useEffect(() => {
    if (refreshing && admin) again.current();
  }, [refreshing, admin]);
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current && admin) again.current();
      shown.current = true;
    }, [admin]),
  );
  return admin && state.status === "ready" ? state.data : null;
}
