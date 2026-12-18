import { Pressable, StyleSheet, View } from "react-native";

import type { ChatMessage, ChatPerson } from "@/data/messages/types";
import { radius, space } from "@/theme/tokens";
import { ANDROID_TARGET } from "@/ui/material";
import { Text } from "@/ui/Text";

import { mentionRuns } from "./mentions";
import { useMaterial } from "./parts.android";

/** The line under one of the viewer's own messages that hasn't reached the server. */
export function statusLine(message: Pick<ChatMessage, "status">, waitingFor: string | null): string | null {
  switch (message.status) {
    case "sending":
      return "Sending…";
    case "waiting":
      return waitingFor ? `Waiting for ${waitingFor} to open Messages` : "Waiting to send";
    case "failed":
      return "Not sent. Tap to try again";
    default:
      return null;
  }
}

/** The one line a list or a quote shows for a message; a message of photos alone has no text. */
export function messageLine(message: Pick<ChatMessage, "text" | "deleted" | "photos">): string {
  if (message.deleted) return "Message deleted";
  if (message.text) return message.text;
  return message.photos.length === 1 ? "Photo" : `${message.photos.length} photos`;
}

export function bubbleLabel(message: ChatMessage, senderName: string, time: string, replyTo: string | null = null): string {
  const photos =
    message.deleted || message.photos.length === 0 ? null : message.photos.length === 1 ? "1 photo" : `${message.photos.length} photos`;
  const text = message.deleted ? "Message deleted" : message.text || null;
  const reactions = message.reactions.map((r) => `${r.emoji} ${r.count}`).join(", ");
  return [
    message.mine ? "You" : senderName,
    replyTo ? `replying to ${replyTo}` : null,
    photos,
    text,
    time,
    message.edited && !message.deleted ? "Edited" : null,
    reactions || null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * One message: the bubble, the reactions in use under it, and its status.
 * A tap shows or hides the time it was sent; press and hold opens its actions.
 */
export function MessageBubble({
  message,
  senderName,
  showSender,
  time,
  timeShown,
  mentionable,
  waitingFor,
  seen,
  onPress,
  onLongPress,
  onRetry,
  onReact,
}: {
  message: ChatMessage;
  senderName: string;
  /** In a chat, the sender's name leads their run of messages. */
  showSender: boolean;
  time: string;
  /** The message was tapped, so its time shows under it. */
  timeShown: boolean;
  /** The people a mention in the text can name. */
  mentionable: readonly ChatPerson[];
  waitingFor: string | null;
  seen: boolean;
  onPress: () => void;
  onLongPress: () => void;
  onRetry: () => void;
  onReact: (emoji: string) => void;
}) {
  const { values, roles } = useMaterial();
  const mine = message.mine;
  const status = mine ? statusLine(message, waitingFor) : null;
  const failed = message.status === "failed";
  const ink = mine ? roles.onPrimaryContainer : roles.onSurface;
  return (
    <View style={[styles.wrap, mine ? styles.right : styles.left]} testID={`message-${message.id}`}>
      {showSender && !mine ? (
        <Text variant="caption" color={values.subtle} style={styles.sender}>
          {senderName}
        </Text>
      ) : null}
      <View style={[styles.clip, mine ? styles.mineShape : styles.theirsShape]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bubbleLabel(message, senderName, time)}
          accessibilityHint={message.deleted ? "Tap to show the time" : "Tap to show the time. Press and hold to react"}
          onPress={onPress}
          onLongPress={message.deleted ? undefined : onLongPress}
          delayLongPress={300}
          android_ripple={{ color: roles.scrim }}
          style={[
            styles.bubble,
            mine
              ? { backgroundColor: roles.primaryContainer }
              : { backgroundColor: roles.surfaceContainer, borderWidth: StyleSheet.hairlineWidth, borderColor: roles.outlineVariant },
            mine ? styles.mineShape : styles.theirsShape,
          ]}
          testID={`message-bubble-${message.id}`}
        >
          {message.deleted ? (
            <Text variant="body" color={mine ? ink : roles.onSurfaceVariant} style={styles.deleted}>
              Message deleted
            </Text>
          ) : !message.text ? (
            // Photos can't be opened here yet, so a message of photos alone says what it holds.
            <Text variant="body" color={mine ? ink : roles.onSurfaceVariant} style={styles.deleted} testID={`message-photos-${message.id}`}>
              {messageLine(message)}
            </Text>
          ) : (
            <Text variant="body" color={ink}>
              {mentionRuns(message.text, mentionable).map((run, index) =>
                run.mention ? (
                  <Text key={index} variant="bodyStrong" color={mine ? ink : values.clayText}>
                    {run.text}
                  </Text>
                ) : (
                  run.text
                ),
              )}
            </Text>
          )}
        </Pressable>
      </View>
      {message.reactions.length > 0 && !message.deleted ? (
        <View style={[styles.reactions, mine && styles.reactionsRight]}>
          {message.reactions.map((reaction) => (
            <View key={reaction.emoji} style={styles.chipClip}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${reaction.emoji} ${reaction.count}, ${reaction.mine ? "remove your reaction" : "add your reaction"}`}
                accessibilityState={{ selected: reaction.mine }}
                onPress={() => onReact(reaction.emoji)}
                android_ripple={{ color: roles.scrim }}
                style={[
                  styles.chip,
                  { backgroundColor: reaction.mine ? roles.secondaryContainer : values.panel },
                ]}
                testID={`message-reaction-${message.id}-${reaction.emoji}`}
              >
                <Text
                  variant="label"
                  color={reaction.mine ? roles.onSecondaryContainer : roles.onSurface}
                  maxFontSizeMultiplier={1.5}
                >{`${reaction.emoji} ${reaction.count}`}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {timeShown || (message.edited && !message.deleted) ? (
        <Text variant="caption" color={roles.onSurfaceVariant} testID={timeShown ? `message-time-${message.id}` : undefined}>
          {[timeShown ? time : null, message.edited && !message.deleted ? "Edited" : null].filter(Boolean).join(" · ")}
        </Text>
      ) : null}
      {status && failed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status}
          onPress={onRetry}
          style={styles.retry}
          testID={`message-retry-${message.id}`}
        >
          <Text variant="caption" color={values.danger}>
            {status}
          </Text>
        </Pressable>
      ) : status ? (
        <Text variant="caption" color={roles.onSurfaceVariant} testID={`message-status-${message.id}`}>
          {status}
        </Text>
      ) : null}
      {seen ? (
        <Text variant="caption" color={roles.onSurfaceVariant}>
          Seen
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { maxWidth: "84%", gap: 2, marginVertical: 2 },
  left: { alignSelf: "flex-start", alignItems: "flex-start" },
  right: { alignSelf: "flex-end", alignItems: "flex-end" },
  sender: { paddingHorizontal: space.sm },
  // The ripple is clipped to the bubble's shape by this wrapper.
  clip: { overflow: "hidden" },
  mineShape: { borderRadius: radius.md, borderBottomRightRadius: space.xs },
  theirsShape: { borderRadius: radius.md, borderBottomLeftRadius: space.xs },
  bubble: { minHeight: ANDROID_TARGET, minWidth: ANDROID_TARGET, justifyContent: "center", paddingHorizontal: space.lg, paddingVertical: space.sm },
  deleted: { fontStyle: "italic" },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  reactionsRight: { justifyContent: "flex-end" },
  chipClip: { borderRadius: radius.pill, overflow: "hidden" },
  chip: { minHeight: ANDROID_TARGET, minWidth: ANDROID_TARGET, alignItems: "center", justifyContent: "center", paddingHorizontal: space.md },
  retry: { minHeight: ANDROID_TARGET, justifyContent: "center" },
});
