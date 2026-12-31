import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { reactionRow, reactionTotalLabel, rowChoices, type ReactionInUse } from "@/shared/reactionUsage";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { EmojiPicker } from "./EmojiPicker";
import type { SkinTone } from "./emojiList";
import { reactionUsage } from "./reactionUsage";
import type { ReactionUsageStore } from "./reactionUsageStore";

/**
 * Six emoji that learn what the person uses most, the other emoji in use, and
 * + for the full list. It knows nothing of what is being reacted to.
 */
export function ReactionRow({
  tallies,
  personId,
  busy,
  onToggle,
  usage = reactionUsage,
}: {
  /** The emoji in use on this item. */
  tallies: ReactionInUse[];
  /** The signed-in person; their most-used emoji are kept on this phone under it. */
  personId: string;
  /** A reaction is being saved; the row holds still until it returns. */
  busy: boolean;
  /** Adds the viewer's reaction, or removes it if they have one. */
  onToggle: (emoji: string) => Promise<WriteResult>;
  usage?: ReactionUsageStore;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [picking, setPicking] = useState(false);
  const [listing, setListing] = useState(false);
  // Read once per mount, so a chip never moves while the row is on screen.
  const [row, setRow] = useState(() => usage.held(personId) ?? reactionRow([]));
  const [tone, setTone] = useState<SkinTone>(() => usage.heldSkinTone(personId) ?? 0);
  const total = reactionTotalLabel(tallies);

  useEffect(() => {
    let live = true;
    void usage.load(personId).then((saved) => {
      if (live) setRow(saved);
    });
    void usage.skinTone(personId).then((saved) => {
      if (live) setTone(saved);
    });
    return () => {
      live = false;
    };
  }, [usage, personId]);

  async function toggle(emoji: string) {
    const adding = !tallies.some((t) => t.emoji === emoji && t.mine);
    const result = await onToggle(emoji);
    // Only a reaction that was added and saved counts toward most used.
    if (result.ok && adding) await usage.record(personId, emoji);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.chips}>
        {rowChoices(row, tallies).map(({ emoji, tally }) => (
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
            onPress={() => void toggle(emoji)}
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
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => setPicking(true)}
          style={({ pressed }) => [styles.chip, (pressed || busy) && styles.dim]}
          testID="reaction-other"
        >
          <Text variant="bodyStrong" color={colors.clayText}>
            +
          </Text>
        </Pressable>
      </View>
      <EmojiPicker
        open={picking}
        onClose={() => setPicking(false)}
        skinTone={tone}
        onSkinToneChange={(chosen) => {
          setTone(chosen);
          void usage.setSkinTone(personId, chosen);
        }}
        onSelect={(emoji) => {
          setPicking(false);
          // Choosing one the viewer already used would remove it.
          if (!tallies.some((t) => t.emoji === emoji && t.mine)) void toggle(emoji);
        }}
      />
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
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
    total: { alignSelf: "flex-start" },
    names: { gap: space.xs },
  }),
);
