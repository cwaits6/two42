import { useEffect } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { createStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";

/** Counts each saved change to a group's Supper club setting, for the Group tab to read again. */
const areaChanges = createStore(0);

export function groupAreasChanged() {
  areaChanges.set(areaChanges.get() + 1);
}

/**
 * Which of the Group tab's rows the viewer gets beyond the ones everyone
 * has: Serving for a member on a team or anyone who manages teams, Supper club
 * when the group has it on. Neither shows until its read answers yes.
 * `refreshing` is the Group tab's own pull to refresh, which reads these again.
 */
export function useGroupAreas(refreshing = false): { serving: boolean; supperClub: boolean } {
  const { viewer, group } = useGroup();
  const { state, refresh } = useLoad(
    async () => {
      const [serving, supperClub] = await Promise.all([
        backend.servingOffered(viewer, group),
        backend.supperClubEnabled(viewer, group.groupId),
      ]);
      return { serving, supperClub };
    },
    [group.groupId, group.isLeader, group.permissions.join(",")],
    "/g/[groupId]/group",
  );
  useEffect(() => {
    if (refreshing) refresh();
  }, [refreshing, refresh]);
  useEffect(() => areaChanges.subscribe(() => refresh()), [refresh]);
  return state.status === "ready" ? state.data : { serving: false, supperClub: false };
}
