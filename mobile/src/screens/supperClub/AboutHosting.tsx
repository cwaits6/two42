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
  const [lines, setLines] = useState(0);
  if (!text?.trim()) return null;
  return (
    <View style={styles.preview} testID="about-hosting-preview">
      <Text variant="bodyStrong" accessibilityRole="header">
        About hosting
      </Text>
      <View>
        <Text numberOfLines={open ? undefined : PREVIEW_LINES}>{text}</Text>
        {open ? null : (
          // A clamped Text may report only the lines it shows, so an unseen copy counts them all.
          <Text
            style={styles.measure}
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onTextLayout={(event) => setLines(event.nativeEvent.lines.length)}
            testID="about-hosting-measure"
          >
            {text}
          </Text>
        )}
      </View>
      {lines > PREVIEW_LINES && !open ? (
        <Button kind="plain" label="Read more" style={styles.more} onPress={() => setOpen(true)} testID="about-hosting-more" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  preview: { gap: space.xs },
  measure: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0, pointerEvents: "none" },
  more: { alignSelf: "flex-start", paddingHorizontal: 0 },
});
