import { BlurView } from "expo-blur";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useColorScheme, type ScrollViewInstance } from "react-native";
import { useEffect, useRef, type ReactNode } from "react";
import Animated, { FadeIn, FadeInDown, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ChatMessage, ChatPerson, PickedPhoto } from "@/data/messages/types";
import { colors, MIN_TARGET, READABLE_WIDTH, space } from "@/theme/tokens";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { Composer } from "./Composer";
import { MessageBubble, type LoadPhoto } from "./MessageBubble";
import { timeLabel } from "./timeline";

/**
 * One conversation within the chat, over the blurred rest of it: the original and its replies
 * joined by the line, and a composer that replies there. Closing it, with X or a tap on empty
 * space, leaves the chat where it was. With Reduce Motion on, it appears without sliding.
 */
export function ReplyThread({
  thread,
  zone,
  still,
  senderName,
  mentionable,
  loadPhoto,
  onOpenPhoto,
  onSend,
  onTyping,
  onRetry,
  onLongPress,
  onReact,
  onClose,
  onDismissed,
  notice = null,
  readOnly = false,
  children,
}: {
  /** The original first, then its replies; empty keeps the view closed. */
  thread: ChatMessage[];
  zone: string;
  still: boolean;
  senderName: (message: ChatMessage) => string;
  mentionable: readonly ChatPerson[];
  loadPhoto: LoadPhoto;
  onOpenPhoto: (uri: string) => void;
  onSend: (text: string, mentions: string[], photos: PickedPhoto[]) => void;
  onTyping: () => void;
  onRetry: (messageId: string) => void;
  onLongPress: (message: ChatMessage) => void;
  onReact: (messageId: string, emoji: string) => void;
  onClose: () => void;
  /** iOS: the view has finished closing, so a screen can open over the chat. */
  onDismissed?: () => void;
  /** Shown in place of the composer while the viewer can't send here. */
  notice?: string | null;
  /** The chat has closed: its messages take no reaction and no retry. */
  readOnly?: boolean;
  /** Sheets opened from the thread: iOS presents them only from inside its modal. */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  // The newest reply sits at the end, just above the composer: kept in view as replies arrive and the keyboard opens.
  const toEnd = () => scroll.current?.scrollToEnd({ animated: !still });
  const dark = useColorScheme() === "dark";
  const original = thread[0] ?? null;
  const motion = still ? ReduceMotion.Always : ReduceMotion.System;
  const drawn = useSharedValue(still ? 1 : 0);
  const shown = !!original;
  useEffect(() => {
    if (!shown) return;
    drawn.set(0);
    drawn.set(still ? 1 : withTiming(1, { duration: 320 }));
  }, [shown, still, drawn]);
  const lineStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: drawn.get() }] }));
  return (
    <Modal visible={!!original} transparent animationType="fade" onRequestClose={onClose} onDismiss={onDismissed} accessibilityViewIsModal>
      <BlurView intensity={80} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.page, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          <Text variant="label" color={colors.subtle} style={styles.grow} accessibilityRole="header">
            Conversation
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed && styles.dim]}
            testID="reply-thread-close"
          >
            <Icon name="close" size={20} tintColor={colors.espresso} />
          </Pressable>
        </View>
        <ScrollView
          ref={scroll}
          style={styles.grow}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          onContentSizeChange={toEnd}
          onLayout={toEnd}
          testID="reply-thread"
        >
          {/* Empty space closes the view; the messages themselves sit above this layer. */}
          <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} testID="reply-thread-backdrop" />
          <View style={styles.thread}>
            {thread.length > 1 ? <Animated.View style={[styles.line, lineStyle]} /> : null}
            {thread.map((message, index) => (
              <Animated.View
                key={message.id}
                entering={
                  index === 0
                    ? FadeIn.duration(220).reduceMotion(motion)
                    : FadeInDown.delay(Math.min(index, 6) * 40)
                        .duration(220)
                        .reduceMotion(motion)
                }
              >
                <MessageBubble
                  message={message}
                  readOnly={readOnly}
                  senderName={senderName(message)}
                  showSender
                  time={timeLabel(message.at, zone)}
                  mentionable={mentionable}
                  waitingFor={null}
                  seen={false}
                  replyToName={index > 0 && original ? senderName(original) : null}
                  loadPhoto={loadPhoto}
                  onOpenPhoto={onOpenPhoto}
                  onLongPress={() => onLongPress(message)}
                  onRetry={() => onRetry(message.id)}
                  onReact={(emoji) => onReact(message.id, emoji)}
                />
              </Animated.View>
            ))}
          </View>
        </ScrollView>
        <View style={[styles.readable, { paddingBottom: Math.max(insets.bottom, space.sm) }]}>
          {original?.removedByChurch || original?.deleted ? (
            <Text variant="callout" color={colors.subtle} style={styles.closed} testID="reply-closed">
              {original.removedByChurch ? "Removed by the church. It can't be replied to." : "Deleted. It can't be replied to."}
            </Text>
          ) : original && notice ? (
            <Text variant="callout" color={colors.subtle} style={styles.closed} testID="reply-notice">
              {notice}
            </Text>
          ) : original ? (
            <Composer
              people={mentionable}
              editing={null}
              replyingTo={{ name: senderName(original) }}
              idPrefix="reply-composer"
              onSend={onSend}
              onCancelEdit={() => {}}
              onCancelReply={onClose}
              onTyping={onTyping}
            />
          ) : null}
        </View>
      </KeyboardAvoidingView>
      {children}
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  top: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingTop: space.sm },
  grow: { flex: 1 },
  close: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.7 },
  closed: { paddingHorizontal: space.lg, paddingVertical: space.md, textAlign: "center" },
  content: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    width: "100%",
    maxWidth: READABLE_WIDTH,
    alignSelf: "center",
  },
  thread: { paddingLeft: space.md },
  // From the middle of the first message to the middle of the last, drawn down from the top.
  line: {
    position: "absolute",
    left: 0,
    top: MIN_TARGET / 2,
    bottom: MIN_TARGET / 2,
    width: 2,
    borderRadius: 1,
    backgroundColor: colors.hairline,
    transformOrigin: "top",
  },
  readable: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
});
