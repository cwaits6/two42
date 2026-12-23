import { StyleSheet, View } from "react-native";

import { replyByLine, spotsLine, type DateSpots, type PlaceLines } from "@/shared/spots";
import { space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

import { curly } from "./curly";

/** Over the answer: the spots left on the date, and until when it takes replies. */
export function SpotFacts({ spots }: { spots: DateSpots }) {
  const replyBy = replyByLine(spots);
  if (spots.left === null && !replyBy) return null;
  return (
    <View style={styles.lines} testID="spot-facts">
      {spots.left !== null ? <Text variant="bodyStrong">{spotsLine(spots.left)}</Text> : null}
      {replyBy ? <Text variant="callout">{curly(replyBy)}</Text> : null}
    </View>
  );
}

/** Under the answer: how to join a full date's list, and who of the household stands where on it. */
export function AnswerPlace({ lines }: { lines: PlaceLines }) {
  if (!lines.help && !lines.own && lines.household.length === 0) return null;
  return (
    <View style={styles.lines} testID="answer-place" accessibilityLiveRegion="polite">
      {lines.help ? <Text variant="callout">{curly(lines.help)}</Text> : null}
      {lines.own ? <Text variant="bodyStrong">{curly(lines.own)}</Text> : null}
      {lines.household.map((line, i) => (
        <Text key={`${i}-${line}`} variant="callout">
          {curly(line)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ lines: { gap: space.xs } });
