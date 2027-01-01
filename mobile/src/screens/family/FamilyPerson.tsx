import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { FamilyRow } from "@/shared/familyLinks";
import { displayName, initials } from "@/shared/names";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

/** One person of a family, with what they are or what is awaited, and the row's actions under it. */
export function FamilyPerson({
  row,
  title,
  lines = [],
  children,
}: {
  row: FamilyRow;
  /** What the row says; the person's name when left out. */
  title?: string;
  lines?: (string | null)[];
  children: ReactNode;
}) {
  return (
    <View style={styles.row} testID={`family-row-${row.id}`}>
      <AdaptiveRow style={styles.who}>
        <Avatar initials={initials(row)} size={44} photo={row.avatar_url} />
        <View style={styles.text}>
          <Text variant="bodyStrong">{title ?? displayName(row)}</Text>
          {lines.map((line) =>
            line ? (
              <Text key={line} variant="callout" color={colors.muted}>
                {line}
              </Text>
            ) : null,
          )}
        </View>
      </AdaptiveRow>
      <AdaptiveRow style={styles.actions}>{children}</AdaptiveRow>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  who: { gap: space.md },
  text: { ...adaptiveText, gap: 2 },
  actions: { gap: space.sm },
});
