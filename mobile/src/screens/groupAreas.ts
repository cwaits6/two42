import { useEffect, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";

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
  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  useEffect(() => {
    if (refreshing) again.current();
  }, [refreshing]);
  return state.status === "ready" ? state.data : { serving: false, supperClub: false };
}
