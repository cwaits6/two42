import { Alert, Modal, Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { reportable } from "@/data/messages/reportRequest";
import type { ChatMessage } from "@/data/messages/types";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { ReactionRow } from "@/ui/reactions/ReactionRow";
import { Text } from "@/ui/Text";

import { messageLine } from "./MessageBubble";

/**
 * What press and hold on a message opens: the quick reactions with + for any
 * emoji, Reply and, on the viewer's own message, Edit and Delete. On someone
 * else's, Report message, and Block or Unblock its sender; a leader in their
 * group's chat, a team lead in their team's or a host in their event's also
 * gets Remove message. Once the chat has closed, only Report and Block are left.
 */
export function MessageActions({
  message,
  readOnly = false,
  viewerId,
  busy,
  onReact,
  onReply,
  onEdit,
  onDelete,
  onRemove,
  onClose,
  onDismissed,
  safety,
}: {
  /** The message held; null keeps the sheet closed. */
  message: ChatMessage | null;
  /** The chat has closed. */
  readOnly?: boolean;
  viewerId: string;
  busy: boolean;
  onReact: (emoji: string) => Promise<WriteResult>;
  /** Opens the message's conversation over the chat, to answer it. */
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Removes someone else's message for everyone; absent when the viewer may not. */
  onRemove?: () => void;
  onClose: () => void;
  /** iOS: the sheet has finished closing, so another modal can open from the screen. */
  onDismissed?: () => void;
  /** Report and block for someone else's message; `blocked` is null until the viewer's blocks are read. */
  safety?: {
    sender: { id: string; firstName: string; deleted: boolean } | null;
    blocked: boolean | null;
    onReport: () => void;
    onToggleBlock: () => void;
  };
}) {
  const own = !readOnly && !!message && message.mine && !message.deleted && !message.removedByChurch;
  // An edit or a delete names a row the server has; one still on its way has none yet.
  const settled = message?.status === "sent";
  return (
    <Modal visible={!!message} transparent animationType="fade" onRequestClose={onClose} onDismiss={onDismissed} accessibilityViewIsModal>
      {message ? (
        <View style={styles.fill}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.backdrop} testID="message-actions-close" />
          <View style={styles.sheet} testID="message-actions">
            <Text variant="callout" color={colors.subtle} numberOfLines={2}>
              {messageLine(message)}
            </Text>
            {readOnly ? null : (
              <>
                <ReactionRow tallies={message.reactions} personId={viewerId} busy={busy} onToggle={onReact} />
                <Button
                  kind="secondary"
                  label="Reply"
                  disabled={!settled || message.deleted || message.removedByChurch}
                  onPress={onReply}
                  testID="message-reply"
                />
              </>
            )}
            {own ? (
              <View style={styles.buttons}>
                <Button kind="secondary" label="Edit" disabled={!settled} onPress={onEdit} style={styles.button} testID="message-edit" />
                <Button
                  kind="danger"
                  label="Delete"
                  disabled={!settled}
                  onPress={() =>
                    Alert.alert("Delete this message?", "It is deleted for everyone in the conversation.", [
                      { text: "Cancel", style: "cancel" },
                      { text: "Delete", style: "destructive", onPress: onDelete },
                    ])
                  }
                  style={styles.button}
                  testID="message-delete"
                />
              </View>
            ) : null}
            {safety && reportable(message) ? (
              <View style={styles.buttons}>
                <Button kind="secondary" label="Report message" onPress={safety.onReport} style={styles.button} testID="message-report" />
                {safety.sender && !safety.sender.deleted ? (
                  <Button
                    kind="secondary"
                    label={`${safety.blocked ? "Unblock" : "Block"} ${safety.sender.firstName}`}
                    disabled={safety.blocked === null}
                    onPress={safety.onToggleBlock}
                    style={styles.button}
                    testID="message-block"
                  />
                ) : null}
              </View>
            ) : null}
            {!readOnly && !own && !message.deleted && onRemove ? (
              <Button
                kind="danger"
                label="Remove message"
                disabled={!settled}
                onPress={() =>
                  Alert.alert("Remove this message?", "It is removed for everyone in the chat.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Remove", style: "destructive", onPress: onRemove },
                  ])
                }
                testID="message-remove"
              />
            ) : null}
            <Button kind="plain" label="Close" onPress={onClose} />
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  sheet: {
    gap: space.lg,
    padding: space.xl,
    paddingBottom: space.xxl,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.paper,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  button: { flexGrow: 1 },
});
