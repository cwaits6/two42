import { Pressable, StyleSheet, View } from "react-native";

import type { ChatMessage, ChatPerson } from "@/data/messages/types";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

import { mentionRuns } from "./mentions";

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

export function bubbleLabel(message: ChatMessage, senderName: string, time: string): string {
  const text = message.deleted ? "Message deleted" : message.text;
  const reactions = message.reactions.map((r) => `${r.emoji} ${r.count}`).join(", ");
  return [message.mine ? "You" : senderName, text, time, message.edited && !message.deleted ? "Edited" : null, reactions || null]
    .filter(Boolean)
    .join(", ");
}

/** One message: the bubble, the reactions in use under it, and its status. */
export function MessageBubble({
  message,
  senderName,
  showSender,
  time,
  mentionable,
  waitingFor,
  seen,
  onLongPress,
  onRetry,
  onReact,
}: {
  message: ChatMessage;
  senderName: string;
  /** In a chat, the sender's name leads their run of messages. */
  showSender: boolean;
  /** The message's time, for VoiceOver. */
  time: string;
  /** The people a mention in the text can name. */
  mentionable: readonly ChatPerson[];
  waitingFor: string | null;
  seen: boolean;
  onLongPress: () => void;
  onRetry: () => void;
  onReact: (emoji: string) => void;
}) {
  const mine = message.mine;
  const status = mine ? statusLine(message, waitingFor) : null;
  const failed = message.status === "failed";
  const textColor = mine ? colors.white : colors.espresso;
  return (
    <View style={[styles.wrap, mine ? styles.right : styles.left]} testID={`message-${message.id}`}>
      {showSender && !mine ? (
        <Text variant="caption" color={colors.subtle} style={styles.sender}>
          {senderName}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={bubbleLabel(message, senderName, time)}
        accessibilityHint={message.deleted ? undefined : "Press and hold to react"}
        onLongPress={message.deleted ? undefined : onLongPress}
        delayLongPress={300}
        style={({ pressed }) => [styles.bubble, mine ? styles.mine : styles.theirs, pressed && styles.dim]}
        testID={`message-bubble-${message.id}`}
      >
        {message.deleted ? (
          <Text variant="body" color={mine ? colors.white : colors.muted} style={styles.deleted}>
            Message deleted
          </Text>
        ) : (
          <Text variant="body" color={textColor}>
            {mentionRuns(message.text, mentionable).map((run, index) =>
              run.mention ? (
                <Text key={index} variant="bodyStrong" color={mine ? colors.white : colors.clayText}>
                  {run.text}
                </Text>
              ) : (
                run.text
              ),
            )}
          </Text>
        )}
      </Pressable>
      {message.reactions.length > 0 && !message.deleted ? (
        <View style={[styles.reactions, mine && styles.reactionsRight]}>
          {message.reactions.map((reaction) => (
            <Pressable
              key={reaction.emoji}
              accessibilityRole="button"
              accessibilityLabel={`${reaction.emoji} ${reaction.count}, ${reaction.mine ? "remove your reaction" : "add your reaction"}`}
              accessibilityState={{ selected: reaction.mine }}
              onPress={() => onReact(reaction.emoji)}
              style={({ pressed }) => [styles.chip, reaction.mine && styles.chipMine, pressed && styles.dim]}
              testID={`message-reaction-${message.id}-${reaction.emoji}`}
            >
              <Text variant="label" maxFontSizeMultiplier={1.5}>{`${reaction.emoji} ${reaction.count}`}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {message.edited && !message.deleted ? (
        <Text variant="caption" color={colors.muted}>
          Edited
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
          <Text variant="caption" color={colors.danger}>
            {status}
          </Text>
        </Pressable>
      ) : status ? (
        <Text variant="caption" color={colors.muted} testID={`message-status-${message.id}`}>
          {status}
        </Text>
      ) : null}
      {seen ? (
        <Text variant="caption" color={colors.muted}>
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
  bubble: { minHeight: MIN_TARGET, justifyContent: "center", paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.md },
  mine: { backgroundColor: colors.clay },
  theirs: { backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline },
  deleted: { fontStyle: "italic" },
  dim: { opacity: 0.7 },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  reactionsRight: { justifyContent: "flex-end" },
  chip: {
    minHeight: MIN_TARGET,
    minWidth: MIN_TARGET,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.sunken,
  },
  chipMine: { backgroundColor: colors.clayTint },
  retry: { minHeight: MIN_TARGET, justifyContent: "center" },
});
