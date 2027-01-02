import { Pressable, StyleSheet, View } from "react-native";

import type { ReplySummary } from "@/data/types";
import { householdOrder } from "@/shared/householdReply";
import { displayName } from "@/shared/names";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

export const CHOOSE_WHO = "Choose who this reply is for.";

/** Who a reply on the event's page is for. */
export function HouseholdChooser({
  people,
  viewerId,
  chosenIds,
  onToggle,
  disabled,
}: {
  people: ReplySummary["household"];
  viewerId: string;
  chosenIds: readonly string[];
  onToggle: (id: string) => void;
  disabled: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.people} testID="reply-for">
      <Text variant="bodyStrong">Who is this reply for?</Text>
      {householdOrder(people, viewerId).map((person) => {
        const chosen = chosenIds.includes(person.id);
        const name = person.id === viewerId ? "You" : displayName(person);
        return (
          <Pressable
            key={person.id}
            testID={person.id === viewerId ? "reply-for-you" : "reply-for-other"}
            accessibilityRole="checkbox"
            accessibilityLabel={name}
            accessibilityState={{ checked: chosen, disabled }}
            disabled={disabled}
            onPress={() => onToggle(person.id)}
            style={({ pressed }) => [styles.person, chosen && styles.personChosen, (pressed || disabled) && styles.dim]}
          >
            <Icon name={chosen ? "checkboxChecked" : "checkbox"} size={24} tintColor={chosen ? colors.clayText : colors.muted} />
            <Text variant="body" style={styles.name}>
              {name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    people: { gap: space.sm },
    person: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
    },
    personChosen: { borderColor: colors.clayText },
    // Wraps inside the row, so a long name grows the row instead of leaving it.
    name: { flexShrink: 1 },
    dim: { opacity: 0.7 },
  }),
);
