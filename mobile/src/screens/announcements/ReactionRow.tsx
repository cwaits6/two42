import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import {
  reactionChoices,
  reactionTotalLabel,
  singleEmoji,
  type ReactionTally,
} from "@/shared/announcementResponses";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { useWide } from "@/ui/ListDetail";
import { Text } from "@/ui/Text";

export function ReactionRow({
  tallies,
  busy,
  onToggle,
}: {
  tallies: ReactionTally[];
  /** A reaction is being saved; the row holds still until it returns. */
  busy: boolean;
  onToggle: (emoji: string) => Promise<WriteResult>;
}) {
  const wide = useWide();
  const [picking, setPicking] = useState(false);
  const [listing, setListing] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const total = reactionTotalLabel(tallies);

  async function react() {
    const emoji = singleEmoji(typed);
    if (!emoji) {
      setError("Choose one emoji.");
      return;
    }
    setError(null);
    // Choosing one the viewer already used would remove it.
    const result = tallies.some((t) => t.emoji === emoji && t.mine) ? ({ ok: true } as const) : await onToggle(emoji);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setTyped("");
    setPicking(false);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.chips}>
        {reactionChoices(tallies).map(({ emoji, tally }) => (
          <Pressable
            key={emoji}
            accessibilityRole="button"
            accessibilityLabel={
              tally
                ? `${emoji} ${tally.count}, ${tally.mine ? "remove your reaction" : "add your reaction"}`
                : `React with ${emoji}`
            }
            accessibilityState={{ selected: tally?.mine ?? false, disabled: busy }}
            disabled={busy}
            onPress={() => void onToggle(emoji)}
            style={({ pressed }) => [styles.chip, tally?.mine && styles.mine, (pressed || busy) && styles.dim]}
            testID={`reaction-${emoji}`}
          >
            <Text variant="body">{emoji}</Text>
            {tally ? <Text variant="bodyStrong">{String(tally.count)}</Text> : null}
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="React with another emoji"
          accessibilityState={{ expanded: picking, disabled: busy }}
          disabled={busy}
          onPress={() => {
            setPicking((open) => !open);
            setError(null);
          }}
          style={({ pressed }) => [styles.chip, (pressed || busy) && styles.dim]}
          testID="reaction-other"
        >
          <Text variant="bodyStrong" color={colors.clayText}>
            +
          </Text>
        </Pressable>
      </View>
      {picking ? (
        <View style={[styles.picker, wide && styles.pickerWide]}>
          <View style={wide ? styles.pickerField : undefined}>
            <Field
              label="Emoji"
              hint="Switch to the emoji keyboard and choose one."
              value={typed}
              onChangeText={setTyped}
              autoFocus
              autoCorrect={false}
              editable={!busy}
              error={error}
              testID="reaction-input"
            />
          </View>
          <Button label="React" busy={busy} onPress={react} testID="reaction-add" />
        </View>
      ) : null}
      {total ? (
        <Button
          kind="plain"
          label={total}
          accessibilityHint={listing ? "Hides who reacted" : "Shows who reacted"}
          accessibilityState={{ expanded: listing }}
          onPress={() => setListing((open) => !open)}
          style={styles.total}
          testID="reaction-total"
        />
      ) : null}
      {listing && total ? (
        <View style={styles.names} testID="reaction-names">
          {tallies.map((tally) => (
            <Text key={tally.emoji} variant="callout" color={colors.subtle}>
              {`${tally.emoji}  ${tally.names.join(", ")}`}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: MIN_TARGET,
    minWidth: MIN_TARGET,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.card,
  },
  mine: { borderColor: colors.clay, backgroundColor: colors.clayTint },
  dim: { opacity: 0.6 },
  picker: { gap: space.sm },
  pickerWide: { flexDirection: "row", alignItems: "flex-end" },
  pickerField: { flexGrow: 1, flexShrink: 1 },
  total: { alignSelf: "flex-start" },
  names: { gap: space.xs },
});
