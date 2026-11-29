"use client";

import {
  useActiveGroup,
  useDiscoveryOn,
  useGroupMemberships,
} from "@/components/groups/GroupProvider";
import { can } from "@/lib/groups/abilities";
import { buildSidebar, type SidebarItem } from "@/lib/groups/nav";
import { firstGroupSettingsSection } from "@/lib/groups/settingsNav";
import { useGroupWaitingRequests, useSidebar } from "./SidebarContext";

/** The page list for the current viewer and path. */
export function useSidebarModel(): SidebarItem[] {
  const { hasServingAccess, supperClubGroupIds, orgName } = useSidebar();
  const memberships = useGroupMemberships();
  const activeGroup = useActiveGroup();
  const discoveryOn = useDiscoveryOn();
  const opensSettings = activeGroup !== null && firstGroupSettingsSection(activeGroup) !== null;
  const answersRequests = activeGroup !== null && can(activeGroup, "members");
  const waitingRequests = useGroupWaitingRequests(answersRequests ? activeGroup.id : null);
  return buildSidebar({
    memberships,
    activeGroup,
    discoveryOn,
    opensSettings,
    waitingRequests,
    hasServingAccess,
    supperClubGroupIds,
    orgName,
  });
}
