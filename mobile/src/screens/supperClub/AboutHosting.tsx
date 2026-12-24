import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

const PREVIEW_LINES = 4;

/** What hosting a supper means, in full, on the Supper club page. */
export function AboutHostingSection({ text }: { text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <View style={styles.section} testID="about-hosting">
      <Text variant="heading">About hosting</Text>
      <Text>{text}</Text>
    </View>
  );
}

/** The same text in the sign-up form: four lines, then Read more, which leaves it open. */
export function AboutHostingPreview({ text }: { text: string | null }) {
  const [open, setOpen] = useState(false);
  // Where the fifth line starts; null when four lines hold it all.
  const [cut, setCut] = useState<number | null>(null);
  if (!text?.trim()) return null;
  const clipped = cut !== null && !open;
  return (
    <View style={styles.preview} testID="about-hosting-preview">
      <Text variant="bodyStrong" accessibilityRole="header">
        About hosting
      </Text>
      {/* Clipped by height: iOS drops a blank line where numberOfLines cuts, which joins two paragraphs. */}
      <View style={clipped ? [styles.clip, { maxHeight: cut }] : undefined} testID="about-hosting-text">
        <Text onTextLayout={(event) => setCut(event.nativeEvent.lines[PREVIEW_LINES]?.y ?? null)}>{text}</Text>
      </View>
      {clipped ? (
        <Button kind="plain" label="Read more" style={styles.more} onPress={() => setOpen(true)} testID="about-hosting-more" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  preview: { gap: space.xs, marginBottom: space.sm },
  clip: { overflow: "hidden" },
  more: { alignSelf: "flex-start", paddingHorizontal: 0 },
});
