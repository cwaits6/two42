import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { ChatPerson, ConversationView, OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { displayName, initials } from "@/shared/names";
import { useStore } from "@/shared/store";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { colors, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";
import { showActionSheet } from "@/ui/actionSheet";

import { conversationKey, keptConversations } from "./keptConversations";
import { markMessagesChanged } from "./messagesState";
import { nameInitials } from "./people";

const ROUTE = "/g/[groupId]/messages/[id]/details";

const LEAVE_FAILED = "Couldn’t leave the chat. Check your connection and try again.";
const MUTE_FAILED = "Couldn’t save. Check your connection and try again.";

export function leaveTitle(view: Pick<ConversationView, "name">): string {
  return view.name ? `Leave ${view.name}?` : "Leave this chat?";
}

/** The title over a conversation's people. */
export function peopleTitle(kind: ConversationView["kind"]): string {
  if (kind === "group") return "Group members";
  if (kind === "team") return "Team members";
  if (kind === "event") return "People in this chat";
  return kind === "chat" ? "Chat members" : "People";
}

/** Block and Unblock, and a way to reach the church admins. */
export type DetailsSafety = {
  /** Null until the viewer's blocks are read. */
  blocked: ReadonlySet<string> | null;
  onToggleBlock: (person: ChatPerson, blocked: boolean) => void;
  onContactChurch: () => void;
};

/**
 * Who is in the conversation, that it is encrypted, Mute or Unmute, Safety, and Leave chat for a chat.
 * A shared chat has no Leave: its people are the group's or the team's, or the hosts and everyone Going or Maybe.
 */
export function ChatDetails({
  viewer,
  conversation,
  onLeft,
  safety,
}: {
  viewer: Viewer;
  conversation: OpenConversation;
  onLeft: () => void;
  safety?: DetailsSafety;
}) {
  const view = useStore(conversation);
  const [leaving, setLeaving] = useState(false);
  // A reply that lands after the person left this screen moves nobody; the leave itself still counts.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );
  // Null until read, and when the read failed: the row waits rather than guess.
  const mutedRead = useKeptLoad("conversationMuted", () => backend.conversationMuted(viewer, view.id), [viewer.userId, view.id], ROUTE);
  const muted = mutedRead.state.status === "ready" ? mutedRead.state.data : null;
  const [muting, setMuting] = useState(false);

  // State updates only after a render, so a second press in the same frame still sees muting false.
  const muteSending = useRef(false);
  async function mute(next: boolean) {
    if (muteSending.current) return;
    muteSending.current = true;
    setMuting(true);
    const result = await backend.muteConversation(viewer, view.id, next).catch(() => ({ ok: false as const, message: MUTE_FAILED }));
    muteSending.current = false;
    setMuting(false);
    if (result.ok) mutedRead.updateData(() => next);
    else if (focused.current) Alert.alert("Not saved", result.message);
  }

  const own = { first_name: viewer.firstName, preferred_name: viewer.preferredName, last_name: viewer.lastName, suffix: viewer.suffix };

  async function leave() {
    setLeaving(true);
    const result = await backend.leaveChat(viewer, view.id).catch(() => ({ ok: false as const, message: LEAVE_FAILED }));
    setLeaving(false);
    if (!result.ok) {
      if (focused.current) Alert.alert("Still in the chat", result.message);
      return;
    }
    keptConversations.drop(conversationKey(viewer.userId, view.id));
    markMessagesChanged();
    if (focused.current) onLeft();
  }

  const direct = view.kind === "direct" ? (view.people[0] ?? null) : null;
  const blockable = (person: ChatPerson) => !!safety?.blocked && !person.deleted;
  function personActions(person: ChatPerson) {
    if (!safety?.blocked || !blockable(person)) return;
    const blocked = safety.blocked.has(person.id);
    showActionSheet(
      {
        title: person.name,
        options: [`${blocked ? "Unblock" : "Block"} ${person.firstName}`, "Cancel"],
        cancelButtonIndex: 1,
        destructiveButtonIndex: blocked ? undefined : 0,
      },
      (index) => {
        if (index === 0) safety.onToggleBlock(person, blocked);
      },
    );
  }

  return (
    <View style={styles.stack}>
      {view.name ? <Text variant="title">{view.name}</Text> : null}
      <View style={styles.encrypted} testID="details-encrypted">
        <Icon name="lock" size={16} tintColor={colors.subtle} />
        <Text variant="callout" color={colors.subtle} style={styles.grow}>
          End-to-end encrypted
        </Text>
      </View>
      <RowGroup title={peopleTitle(view.kind)}>
        <Row label={`${displayName(own)} (you)`} leading={<Avatar initials={initials(own)} size={40} photo={viewer.avatarUrl} />} />
        {view.people.map((person) => (
          <Row
            key={person.id}
            label={person.name}
            leading={<Avatar initials={person.deleted ? "" : nameInitials(person.name)} size={40} photo={person.photo} />}
            detail={safety?.blocked?.has(person.id) ? "Blocked" : null}
            onPress={view.kind === "chat" && blockable(person) ? () => personActions(person) : undefined}
            testID={`details-person-${person.id}`}
          />
        ))}
      </RowGroup>
      <RowGroup>
        <Row
          label={muted ? "Unmute" : "Mute"}
          detail={muted ? "You get no notifications from this conversation." : null}
          icon="bell"
          disabled={muted === null || muting}
          onPress={() => void mute(!muted)}
          testID="details-mute"
        />
      </RowGroup>
      {safety ? (
        <RowGroup title="Safety">
          {direct && !direct.deleted ? (
            <Row
              label={`${safety.blocked?.has(direct.id) ? "Unblock" : "Block"} ${direct.firstName}`}
              detail={safety.blocked?.has(direct.id) ? null : "Neither of you can send messages here. They aren’t told."}
              icon="handRaised"
              disabled={!safety.blocked}
              destructive={!safety.blocked?.has(direct.id)}
              onPress={() => safety.onToggleBlock(direct, !!safety.blocked?.has(direct.id))}
              testID="details-block"
            />
          ) : null}
          <Row
            label="Contact church admins"
            detail="Report a message by pressing and holding it."
            icon="email"
            onPress={safety.onContactChurch}
            testID="details-contact"
          />
        </RowGroup>
      ) : null}
      {view.kind === "chat" ? (
        <RowGroup>
          <Row
            label="Leave chat"
            destructive
            disabled={leaving}
            onPress={() =>
              Alert.alert(leaveTitle(view), "You stop getting its messages, and the ones on this phone are deleted.", [
                { text: "Cancel", style: "cancel" },
                { text: "Leave chat", style: "destructive", onPress: () => void leave() },
              ])
            }
            testID="details-leave"
          />
        </RowGroup>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  encrypted: { flexDirection: "row", alignItems: "center", gap: space.sm },
  grow: { flex: 1 },
});
