import { StyleSheet, View } from "react-native";

import {
  RELATIONSHIPS,
  SETUP_HEADING,
  SETUP_HELP,
  showsAsLine,
  toggleChoice,
  type FamilyChoices,
  type FamilyGender,
  type QuestionHousehold,
} from "@/shared/familyLinks";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { SideChoice } from "./SideChoice";

/** Asks, on the Household step, which of the people found are the member's parents or children. */
export function FamilyQuestion({
  households,
  choices,
  onChange,
  gender,
}: {
  households: readonly QuestionHousehold[];
  choices: FamilyChoices;
  onChange: (choices: FamilyChoices) => void;
  gender: FamilyGender;
}) {
  const colors = useColors();
  if (households.length === 0) return null;
  return (
    <Card testID="family-question">
      <Text variant="heading" accessibilityRole="header">
        {SETUP_HEADING}
      </Text>
      <Text variant="callout" color={colors.muted}>
        {SETUP_HELP}
      </Text>
      {households.map((household) => {
        const showsAs = household.people.some((person) => choices[person.id] === "parent");
        return (
          <View key={household.id} style={styles.household}>
            {household.name ? (
              <Text variant="bodyStrong" accessibilityRole="header">
                {household.name}
              </Text>
            ) : null}
            {household.people.map((person) => (
              <View key={person.id} style={styles.person}>
                <Text variant="body">{person.name}</Text>
                <SideChoice
                  options={RELATIONSHIPS}
                  value={choices[person.id] ?? null}
                  onPress={(side) => onChange(toggleChoice(choices, person.id, side))}
                  person={person.name}
                  testID={`family-choice-${person.id}`}
                />
              </View>
            ))}
            {/* Always takes its room, so no choice moves between two taps. */}
            <View
              style={showsAs ? null : styles.reserved}
              accessibilityElementsHidden={!showsAs}
              importantForAccessibility={showsAs ? "auto" : "no-hide-descendants"}
              testID={`family-shows-as-${household.id}`}
            >
              <Text variant="callout" accessibilityLiveRegion="polite">
                {showsAsLine(gender)}
              </Text>
            </View>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  household: { gap: space.md, marginTop: space.sm },
  person: { gap: space.sm },
  reserved: { opacity: 0 },
});
