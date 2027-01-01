import { StyleSheet, View } from "react-native";

import type { GroupLabel } from "@/data/peopleBackend";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { rowAccessibilityLabel } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { LabelDot } from "./LabelDot";

/** The group's labels a person has, in the group's order. */
export function labelsIn<L extends GroupLabel>(labels: readonly L[], applied: ReadonlySet<string> | undefined): L[] {
  return applied ? labels.filter((label) => applied.has(label.id)) : [];
}

/** What a person's row reads out: the name, its detail, then each label. */
export function spokenWithLabels(name: string, detail: string | null, labels: readonly GroupLabel[]): string {
  return rowAccessibilityLabel(name, detail, labels.map((label) => label.name).join(", "));
}

/** A person's labels under their name: the color as a dot, the name always in text. */
export function LabelPills({ labels }: { labels: readonly GroupLabel[] }) {
  const styles = useStyles();
  if (labels.length === 0) return null;
  return (
    <View style={styles.pills}>
      {labels.map((label) => (
        <View key={label.id} style={styles.pill}>
          <LabelDot color={label.color} />
          <Text variant="caption" style={styles.name}>
            {label.name}
          </Text>
        </View>
      ))}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    pills: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, marginTop: space.xs },
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      maxWidth: "100%",
      paddingHorizontal: space.sm,
      paddingVertical: 2,
      borderRadius: radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
      backgroundColor: colors.paper,
    },
    name: { flexShrink: 1 },
  }),
);
