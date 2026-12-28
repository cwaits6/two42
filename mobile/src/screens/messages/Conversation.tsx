import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Platform, StyleSheet, View, type FlatListInstance } from "react-native";
import { useReducedMotion, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { reportable } from "@/data/messages/reportRequest";
import type { ChatMessage, ChatPerson, ConversationView, OpenConversation, PickedPhoto } from "@/data/messages/types";
import { DELETED_MEMBER, isShared } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { useStore } from "@/shared/store";
import { colors, READABLE_WIDTH, space } from "@/theme/tokens";
import { Icon } from "@/ui/Icon";
import { Button } from "@/ui/Button";
import { pageStyles } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { Composer } from "./Composer";
import { notJoinedLine } from "./listRows";
import { MessageActions } from "./MessageActions";
import { messageLine, MessageBubble, RepliesLink, ReplyCopy } from "./MessageBubble";
import { personById } from "./people";
import { PhotoViewer } from "./PhotoViewer";
import { ReplyThread } from "./ReplyThread";
import { SeenBy } from "./SeenBy";
import { SwipeRow } from "./SwipeRow";
import { buildTimeline, rootOf, threadOf, timeLabel } from "./timeline";

const AT_END_OFFSET = 40;

/** "Typing…" in a direct message; the first names in a chat. */
export function typingLine(view: Pick<ConversationView, "kind" | "typing">): string | null {
  if (view.typing.length === 0) return null;
  if (view.kind === "direct") return "Typing…";
  if (view.typing.length === 1) return `${view.typing[0]} is typing…`;
  return `${view.typing.slice(0, -1).join(", ")} and ${view.typing[view.typing.length - 1]} are typing…`;
}

function senderName(view: Pick<ConversationView, "people" | "former">, message: ChatMessage): string {
  if (message.mine) return "You";
  return (personById(view.people, message.senderId) ?? personById(view.former, message.senderId))?.name ?? DELETED_MEMBER;
}

/** What a shared chat says at its top to someone who joined after it had messages. */
export const JOINED_LATE_LINE = "Messages before you joined aren’t shown. Chats are end-to-end encrypted.";

/** The lines at the very top of a conversation, shown once everything older is on screen. */
function TopLines({ view }: { view: ConversationView }) {
  if (isShared(view.kind) && view.joinedLate) {
    return (
      <View style={styles.topLines}>
        <View style={styles.system} testID="conversation-joined-late">
          <Icon name="lock" size={12} tintColor={colors.muted} />
          <Text variant="caption" color={colors.muted} style={styles.joined}>
            {JOINED_LATE_LINE}
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.topLines}>
      <View style={styles.system} testID="conversation-encrypted">
        <Icon name="lock" size={12} tintColor={colors.muted} />
        <Text variant="caption" color={colors.muted}>
          Messages are end-to-end encrypted
        </Text>
      </View>
      {view.joinedLate ? (
        <Text variant="caption" color={colors.muted} style={styles.center}>
          Messages before you joined aren’t shown
        </Text>
      ) : null}
    </View>
  );
}

/** Report and block, from the route that has the viewer's blocks and can open the report. */
export type ConversationSafety = {
  /** Null until read. */
  blocked: ReadonlySet<string> | null;
  onReport: (messageId: string) => void;
  onToggleBlock: (person: ChatPerson, blocked: boolean) => void;
};

/** What a direct message shows in place of the composer once the viewer blocked the other person. */
export const blockedLine = (firstName: string) => `You blocked ${firstName}. Unblock them to send messages here.`;

/** What an event's chat shows in place of the composer once it is read-only. */
export const CLOSED_LINE = "This chat closed 7 days after the event. You can still read it.";

export function Conversation({
  viewer,
  conversation,
  headerHeight = 0,
  safety,
}: {
  viewer: Viewer;
  conversation: OpenConversation;
  /** The page starts under a solid header, and the keyboard is avoided from the window's top. */
  headerHeight?: number;
  safety?: ConversationSafety;
}) {
  const view = useStore(conversation);
  const insets = useSafeAreaInsets();
  const list = useRef<FlatListInstance>(null);
  // Held from when the conversation opened, so the line stays while the person reads past it.
  const [openedUnread, setOpenedUnread] = useState(view.firstUnreadId);
  // One opened again shows what this phone holds first; what was written since comes a moment later,
  // and the line goes above the first of it as if the conversation had opened with it.
  const [caughtUp, setCaughtUp] = useState(!view.catchingUp);
  if (!caughtUp && !view.catchingUp) {
    setCaughtUp(true);
    if (!openedUnread) setOpenedUnread(view.firstUnreadId);
  }
  const [now] = useState(() => new Date());
  const [heldId, setHeldId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reacting, setReacting] = useState(false);
  // The message whose conversation is shown over the blurred chat. Its original is found on each render,
  // since loading older messages can show that the original answers an earlier one.
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [seenOpen, setSeenOpen] = useState(false);
  // With Reduce Motion on, the message whose time a tap showed.
  const [timeShownId, setTimeShownId] = useState<string | null>(null);
  const still = useReducedMotion();
  const reveal = useSharedValue(0);
  const loadPhoto = useCallback((photoId: string) => conversation.photo(photoId), [conversation]);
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
  const pressed = heldId ? (view.messages.find((m) => m.id === heldId) ?? null) : null;
  // A menu open when the chat closes goes with it unless the message can still be reported.
  const held = pressed && (!view.closed || reportable(pressed)) ? pressed : null;
  const threadId = useMemo(() => (openedId ? rootOf(view.messages, openedId) : null), [view.messages, openedId]);
  const thread = useMemo(() => (threadId ? threadOf(view.messages, threadId) : []), [view.messages, threadId]);
  const nameOf = (message: ChatMessage) => senderName(view, message);
  const personOf = (id: string): Pick<ChatPerson, "id" | "name" | "photo"> =>
    id === viewer.userId
      ? { id, name: "You", photo: null }
      : (personById(view.people, id) ?? personById(view.former, id) ?? { id, name: DELETED_MEMBER, photo: null });
  const openThread = (messageId: string) => setOpenedId(messageId);
  const replyAfterMenu = useRef<string | null>(null);
  // iOS drops a modal or alert presented while the menu, or the thread under it, is still closing.
  const afterMenu = useRef<(() => void) | null>(null);
  const afterThread = useRef<(() => void) | null>(null);
  const heldSender = held && !held.mine ? (personById(view.people, held.senderId) ?? null) : null;
  const other = view.kind === "direct" ? (view.people[0] ?? null) : null;
  const blockedOther = !!other && !other.deleted && !!safety?.blocked?.has(other.id);
  const notice = view.closed ? CLOSED_LINE : blockedOther && other ? blockedLine(other.firstName) : null;
  const editing = editingId ? (view.messages.find((m) => m.id === editingId) ?? null) : null;

  // A reply's conversation or a photo over the chat hides its end: nothing new is read under them, and
  // closing them changes this callback, so the effects below read what arrived meanwhile.
  const covered = !!openedId || !!photoUri || seenOpen;
  const readIfAtEnd = useCallback(() => {
    if (atEnd.current && focused.current && !covered && caughtUp) conversation.markRead();
  }, [conversation, covered, caughtUp]);

  const unreadIndex = openedUnread ? items.findIndex((item) => item.kind === "new") : -1;
  const scrolledToUnread = useRef(false);
  const showCaughtUp = useEffectEvent(() => {
    // Someone reading further up stays where they are.
    if (unreadIndex < 0 || !scrolledToUnread.current || !atEnd.current) return;
    atEnd.current = unreadIndex < 3;
    list.current?.scrollToIndex({ index: unreadIndex, viewPosition: 0.5, animated: false });
  });
  // Before the effects that mark the conversation read, which ask whether its end is on screen.
  const openedCaughtUp = useRef(caughtUp);
  useEffect(() => {
    if (caughtUp && !openedCaughtUp.current) showCaughtUp();
  }, [caughtUp]);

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

  async function send(text: string, mentions: string[], photos: PickedPhoto[] = []) {
    if (!editing) {
      conversation.send(text, mentions, { photos });
      list.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    setEditingId(null);
    const result = await conversation.edit(editing.id, text, mentions);
    if (!result.ok) Alert.alert("Message not changed", result.message);
  }

  async function remove(id: string) {
    setHeldId(null);
    const result = await conversation.remove(id);
    if (!result.ok) Alert.alert("Message not deleted", result.message);
  }

  async function removeTheirs(id: string) {
    setHeldId(null);
    const result = await conversation.remove(id).catch(() => ({ ok: false as const, message: "Couldn’t remove the message. Try again." }));
    if (!result.ok) Alert.alert("Message not removed", result.message);
  }

  const typing = view.closed ? null : typingLine(view);

  function replyInThread(text: string, mentions: string[], photos: PickedPhoto[]) {
    // The original may be older than the loaded page; then the reply answers the first one shown.
    const target = thread[0];
    // Removed or deleted while the thread was open: the composer is gone, and nothing answers it.
    if (target && !target.removedByChurch && !target.deleted && !notice) conversation.send(text, mentions, { replyTo: target.id, photos });
  }

  // iOS shows one modal from a screen at a time, so over the thread these open from inside its modal.
  const overlays = (
    <>
      <MessageActions
        message={held}
        readOnly={view.closed}
        viewerId={viewer.userId}
        busy={reacting}
        onReact={async (emoji) => {
          const target = heldId;
          if (!target) return { ok: false as const, message: "Couldn’t save your reaction. Try again." };
          const result = await react(target, emoji);
          // Another message's menu may have opened while this one saved.
          if (result.ok) setHeldId((open) => (open === target ? null : open));
          return result;
        }}
        onReply={() => {
          // iOS drops a modal presented while another is still closing, so the thread waits for the menu to go.
          if (heldId && Platform.OS === "ios") replyAfterMenu.current = heldId;
          else if (heldId) openThread(heldId);
          setHeldId(null);
        }}
        onDismissed={() => {
          const id = replyAfterMenu.current;
          replyAfterMenu.current = null;
          if (id) openThread(id);
          const next = afterMenu.current;
          afterMenu.current = null;
          next?.();
        }}
        safety={
          safety
            ? {
                sender: heldSender,
                blocked: heldSender && safety.blocked ? safety.blocked.has(heldSender.id) : null,
                onReport: () => {
                  const id = heldId;
                  if (!id) return;
                  setHeldId(null);
                  // The report opens as its own screen, under any modal still up, so the thread closes first.
                  const report = () => safety.onReport(id);
                  const closeThread = () => {
                    if (openedId) {
                      afterThread.current = report;
                      setOpenedId(null);
                    } else report();
                  };
                  if (Platform.OS === "ios") afterMenu.current = closeThread;
                  else {
                    setOpenedId(null);
                    report();
                  }
                },
                onToggleBlock: () => {
                  const person = heldSender;
                  if (!person || !safety.blocked) return;
                  const blocked = safety.blocked.has(person.id);
                  setHeldId(null);
                  if (Platform.OS === "ios") afterMenu.current = () => safety.onToggleBlock(person, blocked);
                  else safety.onToggleBlock(person, blocked);
                },
              }
            : undefined
        }
        onEdit={() => {
          setOpenedId(null);
          setEditingId(heldId);
          setHeldId(null);
        }}
        onDelete={() => (heldId ? void remove(heldId) : undefined)}
        onRemove={view.canRemoveOthers && heldId ? () => void removeTheirs(heldId) : undefined}
        onClose={() => setHeldId(null)}
      />
      <SeenBy people={seenOpen ? view.seenBy : null} onClose={() => setSeenOpen(false)} />
      <PhotoViewer uri={photoUri} onClose={() => setPhotoUri(null)} />
    </>
  );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      style={pageStyles.page}
    >
      <FlatList
        ref={list}
        inverted
        testID="conversation-list"
        style={styles.list}
        contentContainerStyle={styles.content}
        data={items}
        keyExtractor={(item) => item.key}
        keyboardDismissMode="interactive"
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
              <Text variant="body" color={colors.muted} style={styles.center}>
                {notJoinedLine(view.notJoinedFor)}
              </Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={view.hasOlder ? undefined : <TopLines view={view} />}
        renderItem={({ item }) => {
          if (item.kind === "day") {
            return (
              <Text variant="label" color={colors.subtle} style={styles.divider} accessibilityRole="header">
                {item.label}
              </Text>
            );
          }
          if (item.kind === "new") {
            return (
              <Text variant="label" color={colors.clayText} style={styles.divider} testID="conversation-new">
                New messages
              </Text>
            );
          }
          const { message, reply } = item;
          const original = reply?.original ?? null;
          return (
            <View>
              {item.time ? (
                <Text variant="caption" color={colors.muted} style={styles.time}>
                  {item.time}
                </Text>
              ) : null}
              <View>
                {/* The connecting line, from an original down through the replies that follow it. */}
                {item.lineAbove ? <View style={[styles.thread, styles.threadAbove]} /> : null}
                {item.lineBelow ? <View style={[styles.thread, styles.threadBelow]} /> : null}
                {reply && !reply.joined ? (
                  <View style={message.mine ? styles.right : styles.left}>
                    <ReplyCopy
                      original={original ? { name: nameOf(original), text: messageLine(original) } : null}
                      mine={message.mine}
                      onPress={() => openThread(message.id)}
                    />
                  </View>
                ) : null}
                <SwipeRow
                  reveal={reveal}
                  time={timeLabel(message.at, zone)}
                  still={still}
                  timeShown={timeShownId === message.id}
                  canReply={!message.deleted && !message.removedByChurch && message.status === "sent" && !view.closed}
                  onReply={() => openThread(message.id)}
                >
                  <MessageBubble
                    message={message}
                    readOnly={view.closed}
                    senderName={nameOf(message)}
                    showSender={view.kind !== "direct" && item.startsRun}
                    time={timeLabel(message.at, zone)}
                    mentionable={view.people}
                    waitingFor={view.waitingFor}
                    seen={view.kind !== "chat" && view.seenId === message.id}
                    onSeen={isShared(view.kind) && view.seenBy.length > 0 ? () => setSeenOpen(true) : undefined}
                    replyToName={original ? nameOf(original) : null}
                    loadPhoto={loadPhoto}
                    onOpenPhoto={setPhotoUri}
                    onPress={still ? () => setTimeShownId((shown) => (shown === message.id ? null : message.id)) : undefined}
                    onLongPress={() => setHeldId(message.id)}
                    onRetry={() => retry(message.id)}
                    onReact={(emoji) => void react(message.id, emoji)}
                  />
                </SwipeRow>
                {item.replies ? (
                  <View style={message.mine ? styles.right : styles.left}>
                    <RepliesLink
                      count={item.replies.count}
                      people={item.replies.senderIds.map(personOf)}
                      mine={message.mine}
                      onPress={() => openThread(message.id)}
                    />
                  </View>
                ) : null}
              </View>
            </View>
          );
        }}
      />
      {typing ? (
        <Text variant="caption" color={colors.muted} style={styles.typing} accessibilityLiveRegion="polite" testID="conversation-typing">
          {typing}
        </Text>
      ) : null}
      <View style={{ paddingBottom: Math.max(insets.bottom, space.sm) }}>
        <View style={styles.readable}>
          {view.closed ? (
            <Text variant="callout" color={colors.subtle} style={styles.closed} testID="conversation-closed">
              {CLOSED_LINE}
            </Text>
          ) : blockedOther && other ? (
            <View style={styles.blocked} testID="conversation-blocked">
              <Text variant="callout" color={colors.muted} style={styles.center}>
                {blockedLine(other.firstName)}
              </Text>
              <Button kind="secondary" label="Unblock" onPress={() => safety?.onToggleBlock(other, true)} testID="conversation-unblock" />
            </View>
          ) : (
            <Composer
              key={editing?.id ?? "new"}
              people={view.people}
              editing={editing ? { text: editing.text } : null}
              onSend={(text, mentions, photos) => void send(text, mentions, photos)}
              onCancelEdit={() => setEditingId(null)}
              onTyping={() => conversation.typing()}
            />
          )}
        </View>
      </View>
      <ReplyThread
        thread={thread}
        zone={zone}
        still={still}
        senderName={nameOf}
        mentionable={view.people}
        loadPhoto={loadPhoto}
        onOpenPhoto={setPhotoUri}
        onSend={replyInThread}
        readOnly={view.closed}
        notice={notice}
        onTyping={() => conversation.typing()}
        onRetry={retry}
        onLongPress={(message) => setHeldId(message.id)}
        onReact={(messageId, emoji) => void react(messageId, emoji)}
        onClose={() => setOpenedId(null)}
        onDismissed={() => {
          const next = afterThread.current;
          afterThread.current = null;
          next?.();
        }}
      >
        {thread.length > 0 ? overlays : null}
      </ReplyThread>
      {thread.length === 0 ? overlays : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingHorizontal: space.lg, paddingVertical: space.sm, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  readable: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  topLines: { alignItems: "center", gap: space.xs, paddingVertical: space.lg },
  system: { flexDirection: "row", alignItems: "center", gap: space.xs },
  center: { textAlign: "center" },
  joined: { flexShrink: 1, textAlign: "center" },
  divider: { textAlign: "center", paddingVertical: space.md },
  time: { textAlign: "center", paddingTop: space.sm, paddingBottom: space.xs },
  typing: { paddingHorizontal: space.xl, paddingTop: space.xs },
  blocked: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  closed: { textAlign: "center", paddingHorizontal: space.lg, paddingVertical: space.md },
  empty: { paddingVertical: space.xxl, paddingHorizontal: space.lg },
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  thread: { position: "absolute", left: -space.sm - 1, width: 2, borderRadius: 1, backgroundColor: colors.hairline },
  threadAbove: { top: 0, height: "50%" },
  threadBelow: { bottom: 0, height: "50%" },
});
