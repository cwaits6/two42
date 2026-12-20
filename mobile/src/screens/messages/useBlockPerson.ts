import { useGroup } from "@/member/GroupContext";
import { displayName, type NameParts } from "@/shared/names";

import { setBlocked, toggleBlock, useBlockedIds } from "./blocks";
import { useMessagesEnabled } from "./messagesState";

export type BlockAction = { firstName: string; blocked: boolean; block: () => void; unblock: () => void };

/**
 * Block and Unblock for a Directory entry, or undefined where there is none:
 * the entry is the viewer's own, or the person can't sign in. Offered whether
 * or not the church has Messages on, since a block also hides their posts.
 */
export function useBlockPerson(): (person: NameParts & { id: string; has_login?: boolean }) => BlockAction | undefined {
  const { viewer } = useGroup();
  const messagesOn = useMessagesEnabled(viewer);
  const blockedIds = useBlockedIds(viewer);
  return (person) => {
    if (!blockedIds || person.id === viewer.userId || person.has_login === false) return undefined;
    const firstName = person.preferred_name?.trim() || person.first_name?.trim() || displayName(person);
    const target = { id: person.id, firstName };
    return {
      firstName,
      blocked: blockedIds.has(person.id),
      block: () => toggleBlock(viewer, target, false, messagesOn),
      unblock: () => void setBlocked(viewer, target, false),
    };
  };
}
