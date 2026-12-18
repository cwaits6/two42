import { useCallback, useEffect } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { createStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";

/** Counts each saved change to a group's Supper club or Group chat setting, for the Group tab to read again. */
const areaChanges = createStore(0);

const ROUTE = "/g/[groupId]/group";

export function groupAreasChanged() {
  areaChanges.set(areaChanges.get() + 1);
}

/**
 * Which of the Group tab's rows the viewer gets beyond the ones everyone
 * has: Serving for a member on a team or anyone who manages teams, Supper club
 * when the group has it on, Group chat when the viewer can read the group's
 * chat, as its conversation id. None shows until its read answers yes.
 * `refreshing` is the Group tab's own pull to refresh, which reads these again.
 */
export function useGroupAreas(refreshing = false): { serving: boolean; supperClub: boolean; groupChat: string | null } {
  const { viewer, group } = useGroup();
  const deps = [group.groupId, group.isLeader, group.permissions.join(",")];
  // One read each, so a slow or failed one costs only its own row.
  const serving = useLoad(() => backend.servingOffered(viewer, group), deps, ROUTE);
  const supperClub = useLoad(() => backend.supperClubEnabled(viewer, group.groupId), deps, ROUTE);
  const groupChat = useLoad(() => backend.groupChat(viewer, group.groupId), deps, ROUTE);
  const refreshServing = serving.refresh;
  const refreshSupperClub = supperClub.refresh;
  const refreshGroupChat = groupChat.refresh;
  const refresh = useCallback(() => {
    refreshServing();
    refreshSupperClub();
    refreshGroupChat();
  }, [refreshServing, refreshSupperClub, refreshGroupChat]);
  useEffect(() => {
    if (refreshing) refresh();
  }, [refreshing, refresh]);
  useEffect(() => areaChanges.subscribe(() => refresh()), [refresh]);
  return {
    serving: serving.state.status === "ready" && serving.state.data,
    supperClub: supperClub.state.status === "ready" && supperClub.state.data,
    groupChat: groupChat.state.status === "ready" ? groupChat.state.data : null,
  };
}
