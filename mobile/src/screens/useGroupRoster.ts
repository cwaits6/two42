import type { GroupRoster } from "@/data/directoryReads";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";

/**
 * One group's teams and labels for the Members filter, or nothing for a scope
 * that joins several groups. A failed read leaves the list unfiltered.
 */
export function useGroupRoster(groupId: string | null) {
  const { viewer } = useGroup();
  const { state, reload, refresh, refreshing } = useKeptLoad<GroupRoster | null>(
    "groupRoster",
    () => (groupId ? backend.groupRoster(viewer, groupId) : Promise.resolve(null)),
    [viewer.orgId, groupId],
    "/g/[groupId]/directory",
  );
  return {
    roster: state.status === "ready" ? state.data : null,
    loading: state.status === "loading",
    refreshing,
    failed: state.status === "failed",
    reload,
    refresh,
  };
}
