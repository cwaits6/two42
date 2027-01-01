import { StyleSheet, View } from "react-native";

import type { ServingRosterMember } from "@/data/servingBackend";
import { personInitials, personName } from "@/shared/servingDisplay";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

/** A team's people, one to a row, for someone who only reads the roster. */
export function TeamPeople({ members }: { members: ServingRosterMember[] }) {
  const colors = useColors();
  return (
    <View>
      {members.map((m) => {
        const name = personName(m);
        return (
          <View key={m.id} accessible accessibilityLabel={m.is_leader ? `${name}, Team lead` : name} style={styles.row}>
            <Avatar initials={personInitials(m)} size={32} photo={m.avatar_url} />
            <AdaptiveRow style={styles.text}>
              <Text variant="body" style={styles.name}>
                {name}
              </Text>
              {m.is_leader ? (
                <Text variant="caption" color={colors.marigoldText}>
                  Team lead
                </Text>
              ) : null}
            </AdaptiveRow>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.xs },
  text: { ...adaptiveText, gap: space.sm },
  name: { flexShrink: 1 },
});
