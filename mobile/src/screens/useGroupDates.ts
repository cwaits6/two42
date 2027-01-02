import type { MemberDates } from "@/shared/memberSince";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useKeptLoad } from "@/shared/useKeptLoad";

const NONE: Record<string, MemberDates> = {};

/**
 * Each person's dates in the one group the directory shows, or nothing for a scope that joins
 * several groups. A failed read leaves the entries without dates.
 */
export function useGroupDates(groupId: string | null) {
  const { viewer } = useGroup();
  const { state, refresh } = useKeptLoad<Record<string, MemberDates>>(
    "groupDates",
    () => (groupId ? backend.groupDates(viewer, groupId) : Promise.resolve(NONE)),
    [viewer.orgId, groupId],
    "/g/[groupId]/directory",
  );
  return { dates: state.status === "ready" ? state.data : NONE, refresh };
}
