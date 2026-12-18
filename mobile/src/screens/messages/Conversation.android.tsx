import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, StyleSheet, View, type FlatListInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ChatMessage, ChatPerson, ConversationView, OpenConversation } from "@/data/messages/types";
import { DELETED_MEMBER } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { useStore } from "@/shared/store";
import { READABLE_WIDTH, space } from "@/theme/tokens";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { Composer } from "./Composer.android";
import { notJoinedLine } from "./listRows";
import { MessageActions } from "./MessageActions.android";
import { MessageBubble } from "./MessageBubble.android";
import { useMaterial } from "./parts.android";
import { personById } from "./people";
import { buildTimeline, timeLabel } from "./timeline";

const AT_END_OFFSET = 40;

/** "Typing…" in a direct message; the first names in a chat. */
export function typingLine(view: Pick<ConversationView, "kind" | "typing">): string | null {
  if (view.typing.length === 0) return null;
  if (view.kind === "direct") return "Typing…";
  if (view.typing.length === 1) return `${view.typing[0]} is typing…`;
  return `${view.typing.slice(0, -1).join(", ")} and ${view.typing[view.typing.length - 1]} are typing…`;
}

function senderName(people: readonly ChatPerson[], message: ChatMessage): string {
  if (message.mine) return "You";
  return personById(people, message.senderId)?.name ?? DELETED_MEMBER;
}

/** The lines at the very top of a conversation, shown once everything older is on screen. */
function TopLines({ view }: { view: ConversationView }) {
  const { roles } = useMaterial();
  const muted = roles.onSurfaceVariant;
  return (
    <View style={styles.topLines}>
      <View style={styles.system} testID="conversation-encrypted">
        <Icon name="lock" size={12} tintColor={muted} />
        <Text variant="caption" color={muted}>
          Messages are end-to-end encrypted
        </Text>
      </View>
      {view.joinedLate ? (
        <Text variant="caption" color={muted} style={styles.center}>
          Messages before you joined aren’t shown
        </Text>
      ) : null}
    </View>
  );
}

export function Conversation({
  viewer,
  conversation,
  headerHeight = 0,
}: {
  viewer: Viewer;
  conversation: OpenConversation;
  /** The page starts under the top bar, and the keyboard is avoided from the window's top. */
  headerHeight?: number;
}) {
  const view = useStore(conversation);
  const insets = useSafeAreaInsets();
  const { values, roles } = useMaterial();
  const list = useRef<FlatListInstance>(null);
  // Held from when the conversation opened, so the line stays while the person reads past it.
  const [openedUnread] = useState(view.firstUnreadId);
  const [now] = useState(() => new Date());
  const [heldId, setHeldId] = useState<string | null>(null);
  // The message whose time shows because it was tapped; a second tap hides it.
  const [timedId, setTimedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reacting, setReacting] = useState(false);
  const retried = useRef(new Set<string>());
  // Not at the end until the list shows where the unread messages start, so none is marked read unseen.
  const atEnd = useRef(!openedUnread);
  const listHeight = useRef(0);
  const contentHeight = useRef(0);
  // A list that fits on the screen can't be scrolled to its end: it is all in view.
  const fits = () => listHeight.current > 0 && contentHeight.current > 0 && contentHeight.current <= listHeight.current;
  const focused = useRef(false);

  const zone = viewer.timeZone;
  // Newest first, because the list is drawn upside down to rest at its end.
  const items = useMemo(
    () => buildTimeline(view.messages, { zone, now, firstUnreadId: openedUnread }).reverse(),
    [view.messages, zone, now, openedUnread],
  );
  const held = heldId ? (view.messages.find((m) => m.id === heldId) ?? null) : null;
  const editing = editingId ? (view.messages.find((m) => m.id === editingId) ?? null) : null;

  const readIfAtEnd = useCallback(() => {
    if (atEnd.current && focused.current) conversation.markRead();
  }, [conversation]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      readIfAtEnd();
      return () => {
        focused.current = false;
      };
    }, [readIfAtEnd]),
  );
  const newest = view.messages[view.messages.length - 1]?.id;
  useEffect(() => {
    readIfAtEnd();
  }, [newest, readIfAtEnd]);

  // A message is sent again once per tap: the guard lifts when it is seen to have left Not sent.
  useEffect(
    () =>
      conversation.subscribe(() => {
        for (const id of retried.current) {
          if (conversation.get().messages.find((m) => m.id === id)?.status !== "failed") retried.current.delete(id);
        }
      }),
    [conversation],
  );

  const unreadIndex = openedUnread ? items.findIndex((item) => item.kind === "new") : -1;
  const scrolledToUnread = useRef(false);
  function showUnread(height: number) {
    listHeight.current = height;
    if (scrolledToUnread.current) return;
    scrolledToUnread.current = true;
    atEnd.current = unreadIndex < 3 || fits();
    if (unreadIndex >= 0) list.current?.scrollToIndex({ index: unreadIndex, viewPosition: 0.5, animated: false });
    readIfAtEnd();
  }

  function retry(id: string) {
    if (retried.current.has(id)) return;
    retried.current.add(id);
    conversation.retry(id);
  }

  async function react(messageId: string, emoji: string) {
    setReacting(true);
    const result = await conversation.react(messageId, emoji).catch(() => ({ ok: false as const, message: "Couldn’t save your reaction. Try again." }));
    setReacting(false);
    if (!result.ok) Alert.alert("Reaction not saved", result.message);
    return result;
  }

  async function send(text: string, mentions: string[]) {
    if (!editing) {
      conversation.send(text, mentions);
      list.current?.scrollToOffset({ offset: 0, animated: true });
      return true;
    }
    const result = await conversation
      .edit(editing.id, text, mentions)
      .catch(() => ({ ok: false as const, message: "Couldn’t change your message. Try again." }));
    if (!result.ok) {
      Alert.alert("Message not changed", result.message);
      return false;
    }
    setEditingId(null);
    return true;
  }

  async function remove(id: string) {
    setHeldId(null);
    const result = await conversation.remove(id);
    if (!result.ok) Alert.alert("Message not deleted", result.message);
  }

  const typing = typingLine(view);

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      style={[styles.page, { backgroundColor: values.paper }]}
    >
      <FlatList
        ref={list}
        inverted
        testID="conversation-list"
        style={styles.list}
        contentContainerStyle={styles.content}
        data={items}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        onLayout={(event) => showUnread(event.nativeEvent.layout.height)}
        onContentSizeChange={(_, height) => {
          contentHeight.current = height;
          if (!atEnd.current && scrolledToUnread.current && fits()) {
            atEnd.current = true;
            readIfAtEnd();
          }
        }}
        onScrollToIndexFailed={({ averageItemLength, index }) => {
          list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
        }}
        onScroll={(event) => {
          const wasAtEnd = atEnd.current;
          atEnd.current = event.nativeEvent.contentOffset.y <= AT_END_OFFSET;
          if (atEnd.current && !wasAtEnd) readIfAtEnd();
        }}
        scrollEventThrottle={100}
        onEndReached={() => {
          if (view.hasOlder) void conversation.loadOlder();
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          view.notJoinedFor ? (
            // Drawn upside down with the list, so turned back over.
            <View style={styles.empty}>
              <Text variant="body" color={roles.onSurfaceVariant} style={styles.center}>
                {notJoinedLine(view.notJoinedFor)}
              </Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={view.hasOlder ? undefined : <TopLines view={view} />}
        renderItem={({ item }) => {
          if (item.kind === "day") {
            return (
              <Text variant="label" color={values.subtle} style={styles.divider} accessibilityRole="header">
                {item.label}
              </Text>
            );
          }
          if (item.kind === "new") {
            return (
              <Text variant="label" color={values.clayText} style={styles.divider} testID="conversation-new">
                New messages
              </Text>
            );
          }
          const { message } = item;
          return (
            <View>
              {item.time ? (
                <Text variant="caption" color={roles.onSurfaceVariant} style={styles.time}>
                  {item.time}
                </Text>
              ) : null}
              <MessageBubble
                message={message}
                senderName={senderName(view.people, message)}
                showSender={view.kind === "chat" && item.startsRun}
                time={timeLabel(message.at, zone)}
                mentionable={view.people}
                waitingFor={view.waitingFor}
                timeShown={timedId === message.id}
                seen={view.kind === "direct" && view.seenId === message.id}
                onPress={() => setTimedId((shown) => (shown === message.id ? null : message.id))}
                onLongPress={() => setHeldId(message.id)}
                onRetry={() => retry(message.id)}
                onReact={(emoji) => void react(message.id, emoji)}
              />
            </View>
          );
        }}
      />
      {typing ? (
        <Text variant="caption" color={roles.onSurfaceVariant} style={styles.typing} accessibilityLiveRegion="polite" testID="conversation-typing">
          {typing}
        </Text>
      ) : null}
      <View style={{ paddingBottom: Math.max(insets.bottom, space.sm) }}>
        <View style={styles.readable}>
          <Composer
            key={editing?.id ?? "new"}
            people={view.people}
            editing={editing ? { text: editing.text } : null}
            onSend={(text, mentions) => send(text, mentions)}
            onCancelEdit={() => setEditingId(null)}
            onTyping={() => conversation.typing()}
          />
        </View>
      </View>
      <MessageActions
        message={held}
        viewerId={viewer.userId}
        busy={reacting}
        onReact={async (emoji) => {
          const id = heldId;
          if (!id) return { ok: false as const, message: "Couldn’t save your reaction. Try again." };
          const result = await react(id, emoji);
          // The sheet may have been closed and opened on another message meanwhile.
          if (result.ok) setHeldId((current) => (current === id ? null : current));
          return result;
        }}
        onEdit={() => {
          setEditingId(heldId);
          setHeldId(null);
        }}
        onDelete={() => (heldId ? void remove(heldId) : undefined)}
        onClose={() => setHeldId(null)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { flex: 1 },
  content: { paddingHorizontal: space.lg, paddingVertical: space.sm, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  readable: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  topLines: { alignItems: "center", gap: space.xs, paddingVertical: space.lg },
  system: { flexDirection: "row", alignItems: "center", gap: space.xs },
  center: { textAlign: "center" },
  divider: { textAlign: "center", paddingVertical: space.md },
  time: { textAlign: "center", paddingTop: space.sm, paddingBottom: space.xs },
  typing: { paddingHorizontal: space.xl, paddingTop: space.xs },
  empty: { paddingVertical: space.xxl, paddingHorizontal: space.lg },
});
