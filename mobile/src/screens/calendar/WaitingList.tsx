import { StyleSheet, View } from "react-native";

import type { AttendeePerson } from "@/shared/attendees";
import type { CountsRow } from "@/shared/headCounts";
import { displayName, initials } from "@/shared/names";
import { waitingHeading, type WaitingList as Waiting } from "@/shared/spots";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Text } from "@/ui/Text";

/** The answers waiting for a spot, in order: one line for each, and one for each hidden person on it. */
export function WaitingList({
  list,
  lineOf,
}: {
  list: Waiting<AttendeePerson>;
  /** What an answer brings, on one line; empty for a viewer who isn't told. */
  lineOf: (counts: CountsRow | null) => string;
}) {
  const colors = useColors();
  return (
    <View style={styles.list} testID="waiting-list">
      <Text variant="bodyStrong" accessibilityRole="header">
        {waitingHeading(list.size)}
      </Text>
      {list.entries.map(({ key, number, people, counts }) => {
        const line = lineOf(counts);
        return (
          <AdaptiveRow key={key} style={styles.entry}>
            <View style={styles.photos}>
              {people.map((person) => (
                <Avatar key={person.id} initials={initials(person)} size={40} photo={person.avatar_url} />
              ))}
            </View>
            <View style={styles.names}>
              <Text variant="body">{`${number}. ${people.map(displayName).join(", ")}`}</Text>
              {line ? (
                <Text variant="callout" color={colors.muted}>
                  {line}
                </Text>
              ) : null}
            </View>
          </AdaptiveRow>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.sm, paddingTop: space.sm },
  entry: { gap: space.md },
  photos: { flexDirection: "row", gap: space.xs },
  names: { ...adaptiveText, gap: 2 },
});
