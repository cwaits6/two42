import { createContext, useContext } from "react";

import type { GroupMembership, Viewer } from "@/data/types";

export type GroupScope = { viewer: Viewer; group: GroupMembership };

export const GroupContext = createContext<GroupScope | null>(null);

/** The signed-in member and the group whose tabs are open. */
export function useGroup(): GroupScope {
  const scope = useContext(GroupContext);
  if (!scope) throw new Error("useGroup outside a group");
  return scope;
}
