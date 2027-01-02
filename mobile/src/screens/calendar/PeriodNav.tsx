import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useStacked } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import type { PeriodUnit } from "./grid";

function Arrow({ direction, unit, onPress }: { direction: "previous" | "next"; unit: PeriodUnit; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${direction === "previous" ? "Previous" : "Next"} ${unit}`}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
    >
      <Icon
        name={direction === "previous" ? "chevronLeft" : "chevronRight"}
        size={18}
        tintColor={colors.clayText}
      />
    </Pressable>
  );
}

/** The period on screen with its arrows and Today; the title goes on its own line at large text sizes. */
export function PeriodNav({
  title,
  unit,
  onStep,
  onToday,
}: {
  title: string;
  unit: PeriodUnit;
  onStep: (by: number) => void;
  onToday: () => void;
}) {
  const styles = useStyles();
  const stacked = useStacked();
  const heading = (
    <Text variant="heading" accessibilityLiveRegion="polite" style={[styles.title, stacked && styles.stackedTitle]}>
      {title}
    </Text>
  );
  const previous = <Arrow direction="previous" unit={unit} onPress={() => onStep(-1)} />;
  const next = <Arrow direction="next" unit={unit} onPress={() => onStep(1)} />;
  const today = <Button kind="plain" label="Today" onPress={onToday} />;
  if (stacked) {
    return (
      <View style={styles.stack}>
        {heading}
        <View style={styles.row}>
          {previous}
          {today}
          {next}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      {previous}
      {heading}
      {next}
      {today}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.xs },
    stack: { gap: space.xs },
    title: { flex: 1, textAlign: "center" },
    stackedTitle: { flex: 0, textAlign: "left" },
    arrow: {
      width: MIN_TARGET,
      height: MIN_TARGET,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.hairline,
    },
    pressed: { opacity: 0.7 },
  }),
);
