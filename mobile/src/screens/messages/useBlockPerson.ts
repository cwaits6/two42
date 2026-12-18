import { useGroup } from "@/member/GroupContext";
import { displayName, type NameParts } from "@/shared/names";

import { toggleBlock, useBlockedIds } from "./blocks";
import { useMessageableIds, useMessagesEnabled } from "./messagesState";

export type BlockAction = { label: string; blocked: boolean; run: () => void };

/**
 * Block or Unblock for a Directory entry, or undefined where there is none:
 * Messages is off, the entry is the viewer's own, or the person can't be
 * messaged. Someone blocked is no longer messageable, so they keep Unblock.
 */
export function useBlockPerson(): (person: NameParts & { id: string }) => BlockAction | undefined {
  const { viewer } = useGroup();
  const enabled = useMessagesEnabled(viewer);
  const messageable = useMessageableIds(viewer, enabled);
  const blockedIds = useBlockedIds(viewer);
  return (person) => {
    if (!enabled || !blockedIds || person.id === viewer.userId) return undefined;
    const blocked = blockedIds.has(person.id);
    if (!blocked && !messageable.has(person.id)) return undefined;
    const firstName = person.preferred_name?.trim() || person.first_name?.trim() || displayName(person);
    return {
      label: `${blocked ? "Unblock" : "Block"} ${firstName}`,
      blocked,
      run: () => toggleBlock(viewer, { id: person.id, firstName }, blocked),
    };
  };
}
