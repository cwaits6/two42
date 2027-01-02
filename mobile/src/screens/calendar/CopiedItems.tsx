import { StyleSheet, View } from "react-native";

import { COPIED_ITEMS_LINE, neededLabel, type CopiedItem } from "@/shared/copyEvent";
import { ITEMS_COPY } from "@/shared/eventItems";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Card } from "@/ui/Card";
import { rowAccessibilityLabel } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { curly } from "./curly";

/** The list a copy starts with, to read only: the host changes it on the new event's page. */
export function CopiedItems({ items }: { items: readonly CopiedItem[] }) {
  const colors = useColors();
  const styles = useStyles();
  if (items.length === 0) return null;
  return (
    <Card testID="copied-items">
      <Text variant="heading">{curly(ITEMS_COPY.title)}</Text>
      <View>
        {items.map((item, index) => (
          <View
            key={item.id}
            accessible
            accessibilityLabel={rowAccessibilityLabel(item.name, neededLabel(item.needed))}
            style={[styles.item, index > 0 && styles.divided]}
          >
            <AdaptiveRow style={styles.row}>
              <Text variant="bodyStrong" style={adaptiveText}>
                {item.name}
              </Text>
              <Text variant="callout" color={colors.muted}>
                {neededLabel(item.needed)}
              </Text>
            </AdaptiveRow>
          </View>
        ))}
      </View>
      <Text variant="callout" color={colors.muted}>
        {curly(COPIED_ITEMS_LINE)}
      </Text>
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    item: { minHeight: MIN_TARGET, justifyContent: "center", paddingVertical: space.sm },
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    row: { gap: space.md, justifyContent: "space-between" },
  }),
);
