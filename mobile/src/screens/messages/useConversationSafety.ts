import { useRouter, type Href } from "expo-router";

import type { Viewer } from "@/data/types";
import { useGroup } from "@/member/GroupContext";

import { toggleBlock, useBlockedIds } from "./blocks";
import type { ConversationSafety } from "./Conversation";

/** Report and block for an open conversation: the viewer's blocks, and the report opened as a modal. */
export function useConversationSafety(viewer: Viewer, conversationId: string): ConversationSafety {
  const router = useRouter();
  const { group } = useGroup();
  const blocked = useBlockedIds(viewer);
  return {
    blocked,
    onReport: (messageId) =>
      router.push({ pathname: `/g/${group.groupId}/messages/${conversationId}/report`, params: { message: messageId } } as Href),
    onToggleBlock: (person, isBlocked) => toggleBlock(viewer, { id: person.id, firstName: person.firstName }, isBlocked),
  };
}
