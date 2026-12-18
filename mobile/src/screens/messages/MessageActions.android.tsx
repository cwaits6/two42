import { useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { WriteResult } from "@/data/backend";
import type { ChatMessage } from "@/data/messages/types";
import { reactionRow, reactionTotalLabel, rowChoices } from "@/shared/reactionUsage";
import { radius, space } from "@/theme/tokens";
import { Icon, type IconName } from "@/ui/Icon";
import { ANDROID_TARGET, MATERIAL_ITEM } from "@/ui/material";
import { EmojiPicker } from "@/ui/reactions/EmojiPicker";
import type { SkinTone } from "@/ui/reactions/emojiList";
import { reactionUsage } from "@/ui/reactions/reactionUsage";
import { Text } from "@/ui/Text";

import { messageLine } from "./MessageBubble.android";
import { useMaterial } from "./parts.android";

function SheetRow({
  icon,
  label,
  danger = false,
  disabled,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const { values, roles } = useMaterial();
  const ink = danger ? values.danger : roles.onSurface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: roles.secondaryContainer }}
      style={[styles.row, disabled && styles.off]}
      testID={testID}
    >
      <Icon name={icon} size={24} tintColor={ink} />
      <Text variant="body" color={ink}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * What press and hold on a message opens: a Material bottom sheet with the
 * quick reactions, + for any emoji and, on the viewer's own message, Edit and
 * Delete. The system Back, or a tap above the sheet, closes it.
 */
export function MessageActions({
  message,
  viewerId,
  busy,
  onReact,
  onEdit,
  onDelete,
  onClose,
}: {
  /** The message held; null keeps the sheet closed. */
  message: ChatMessage | null;
  viewerId: string;
  busy: boolean;
  onReact: (emoji: string) => Promise<WriteResult>;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { values, roles } = useMaterial();
  const insets = useSafeAreaInsets();
  const [picking, setPicking] = useState(false);
  const [row, setRow] = useState(() => reactionUsage.held(viewerId) ?? reactionRow([]));
  const [tone, setTone] = useState<SkinTone>(() => reactionUsage.heldSkinTone(viewerId) ?? 0);
  const open = !!message;
  // Read again each time the sheet opens: a reaction added from it changes the row.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void reactionUsage.load(viewerId).then((saved) => {
      if (live) setRow(saved);
    });
    void reactionUsage.skinTone(viewerId).then((saved) => {
      if (live) setTone(saved);
    });
    return () => {
      live = false;
    };
  }, [viewerId, open]);

  const own = !!message && message.mine && !message.deleted;
  // An edit or a delete names a row the server has; one still on its way has none yet.
  const settled = message?.status === "sent";
  const tallies = message?.reactions ?? [];
  const total = reactionTotalLabel(tallies);

  async function toggle(emoji: string) {
    const adding = !tallies.some((t) => t.emoji === emoji && t.mine);
    const result = await onReact(emoji);
    // Only a reaction that was added and saved counts toward most used.
    if (result.ok && adding) await reactionUsage.record(viewerId, emoji);
  }

  return (
    <Modal visible={open} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose} accessibilityViewIsModal testID="message-actions-modal">
      {message ? (
        <View style={styles.fill}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={[styles.backdrop, { backgroundColor: roles.scrim }]}
            testID="message-actions-close"
          />
          <View
            style={[styles.sheet, { backgroundColor: roles.surfaceContainer, marginTop: insets.top + ANDROID_TARGET }]}
            testID="message-actions"
          >
            <View style={[styles.handle, { backgroundColor: roles.onSurfaceVariant }]} />
            <ScrollView
              contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, space.lg) }]}
              keyboardShouldPersistTaps="handled"
            >
              <Text variant="callout" color={roles.onSurfaceVariant} numberOfLines={2} style={styles.quote}>
                {messageLine(message)}
              </Text>
              <View style={styles.chips}>
                {rowChoices(row, tallies).map(({ emoji, tally }) => (
                  <View key={emoji} style={styles.chipClip}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        tally ? `${emoji} ${tally.count}, ${tally.mine ? "remove your reaction" : "add your reaction"}` : `React with ${emoji}`
                      }
                      accessibilityState={{ selected: tally?.mine ?? false, disabled: busy }}
                      disabled={busy}
                      onPress={() => void toggle(emoji)}
                      android_ripple={{ color: roles.scrim }}
                      style={[styles.chip, { backgroundColor: tally?.mine ? roles.secondaryContainer : values.panel }, busy && styles.off]}
                      testID={`reaction-${emoji}`}
                    >
                      <Text variant="body" color={roles.onSurface}>
                        {emoji}
                      </Text>
                      {tally ? (
                        <Text variant="bodyStrong" color={tally.mine ? roles.onSecondaryContainer : roles.onSurface}>
                          {String(tally.count)}
                        </Text>
                      ) : null}
                    </Pressable>
                  </View>
                ))}
                <View style={styles.chipClip}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="React with another emoji"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => setPicking(true)}
                    android_ripple={{ color: roles.scrim }}
                    style={[styles.chip, { backgroundColor: values.panel }, busy && styles.off]}
                    testID="reaction-other"
                  >
                    <Icon name="add" size={24} tintColor={roles.onSurface} />
                  </Pressable>
                </View>
              </View>
              {total ? (
                <View style={styles.names} testID="reaction-names">
                  {tallies.map((tally) => (
                    <Text key={tally.emoji} variant="callout" color={roles.onSurfaceVariant}>
                      {`${tally.emoji}  ${tally.names.join(", ")}`}
                    </Text>
                  ))}
                </View>
              ) : null}
              {own ? (
                <View>
                  <SheetRow icon="edit" label="Edit" disabled={!settled} onPress={onEdit} testID="message-edit" />
                  <SheetRow
                    icon="delete"
                    label="Delete"
                    danger
                    disabled={!settled}
                    onPress={() =>
                      Alert.alert("Delete this message?", "It is deleted for everyone in the conversation.", [
                        { text: "Cancel", style: "cancel" },
                        { text: "Delete", style: "destructive", onPress: onDelete },
                      ])
                    }
                    testID="message-delete"
                  />
                </View>
              ) : null}
            </ScrollView>
          </View>
          <EmojiPicker
            open={picking}
            onClose={() => setPicking(false)}
            skinTone={tone}
            onSkinToneChange={(chosen) => {
              setTone(chosen);
              void reactionUsage.setSkinTone(viewerId, chosen);
            }}
            onSelect={(emoji) => {
              setPicking(false);
              // Choosing one the viewer already used would remove it.
              if (!tallies.some((t) => t.emoji === emoji && t.mine)) void toggle(emoji);
            }}
          />
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  // Shrinks to what is left under the status bar, with room above it to tap out.
  sheet: { flexShrink: 1, gap: space.md, paddingTop: space.md, borderTopLeftRadius: radius.lg + space.xs, borderTopRightRadius: radius.lg + space.xs },
  handle: { alignSelf: "center", width: 32, height: 4, borderRadius: 2, opacity: 0.4 },
  content: { gap: space.md },
  quote: { paddingHorizontal: space.xl },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, paddingHorizontal: space.lg },
  chipClip: { borderRadius: radius.pill, overflow: "hidden" },
  chip: {
    minHeight: ANDROID_TARGET,
    minWidth: ANDROID_TARGET,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingHorizontal: space.md,
  },
  names: { gap: space.xs, paddingHorizontal: space.xl },
  row: { minHeight: MATERIAL_ITEM, flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.xl },
  off: { opacity: 0.5 },
});
