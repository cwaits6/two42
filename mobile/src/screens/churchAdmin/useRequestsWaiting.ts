import { useEffect } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { keepWhenUnread } from "@/shared/keepUnread";
import { useKeptLoad } from "@/shared/useKeptLoad";

/**
 * How many requests wait on a church admin, read again each time the screen comes back to the
 * front, since they are decided on other screens. Never read for anyone else; null while unknown.
 */
export function useRequestsWaiting(viewer: Viewer, refreshing = false): number | null {
  const admin = viewer.role === "admin";
  const { state, reread } = useKeptLoad(
    "churchRequestsWaiting",
    () => (admin ? backend.churchRequestsWaiting(viewer) : Promise.resolve(null)),
    [viewer.userId, admin],
    "/profile/admin",
    { merge: keepWhenUnread },
  );
  useEffect(() => {
    if (refreshing && admin) reread();
  }, [refreshing, admin, reread]);
  return admin && state.status === "ready" ? state.data : null;
}
