import { useRouter, type Href } from "expo-router";
import { useRef } from "react";
import { Alert } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";

import { useMessageableIds, useMessagesEnabled } from "./messagesState";

const START_FAILED = "Couldn’t start the message. Check your connection and try again.";

/**
 * What a Directory entry's Message button does, or undefined where there is
 * none: Messages is off, the entry is the viewer's own, or the person can't
 * be messaged, as someone without an account can't.
 */
export function useMessagePerson(): (personId: string) => (() => void) | undefined {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const messageable = useMessageableIds(viewer, useMessagesEnabled(viewer));
  const starting = useRef(false);

  async function start(personId: string) {
    if (starting.current) return;
    starting.current = true;
    const result = await backend.startDirect(viewer, personId).catch(() => ({ ok: false as const, message: START_FAILED }));
    starting.current = false;
    if (!result.ok) {
      Alert.alert("Message not started", result.message);
      return;
    }
    router.navigate(`/g/${group.groupId}/messages/${result.conversationId}` as Href);
  }

  return (personId) => (personId !== viewer.userId && messageable.has(personId) ? () => void start(personId) : undefined);
}
