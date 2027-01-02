import type { DateTime } from "luxon";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { fonts, MIN_TARGET, radius, space, type Color } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useStacked } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

import { dayLabel, weekdayName } from "./grid";

// Seven days share one row at every text size, so their numbers stop growing
// here; each day's events below them scale in full, and each day's spoken
// label carries its whole date and how many events it has.
const DAY_MAX_SCALE = 1.5;

type Props = {
  days: DateTime[];
  /** How many events are on each day, by "YYYY-MM-DD"; empty while they load. */
  counts: Map<string, number>;
  selectedKey: string;
  today: DateTime;
  onSelect: (key: string) => void;
  /** Month: letter headings over the columns, and days of the next or last month dimmed. */
  month?: number;
  markColor: Color;
  /** A day's own dot color, by "YYYY-MM-DD", where the calendar shows more than one group; else `markColor`. */
  markColors?: ReadonlyMap<string, Color>;
  /** What a screen reader says for a day; left out, its date and how many events it has. */
  labelOf?: (day: DateTime) => string;
};

/** Seven columns of days, in the order `days` gives them; a dot under a day that has events. */
export function DayGrid({ days, counts, selectedKey, today, onSelect, month, markColor, markColors, labelOf }: Props) {
  const colors = useColors();
  const styles = useStyles();
  const stacked = useStacked();
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  return (
    <View style={styles.grid}>
      {month !== undefined ? (
        <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {weeks[0].map((day) => (
            <Text
              key={day.weekday}
              variant="caption"
              color={colors.muted}
              maxFontSizeMultiplier={DAY_MAX_SCALE}
              style={[styles.column, styles.letter]}
            >
              {weekdayName(day, true)}
            </Text>
          ))}
        </View>
      ) : null}
      {weeks.map((week) => (
        <View key={week[0].toISODate()} style={styles.week}>
          {week.map((day) => {
            const key = day.toISODate()!;
            const count = counts.get(key) ?? 0;
            return (
              <Day
                key={key}
                day={day}
                weekday={month === undefined ? weekdayName(day, stacked) : null}
                label={labelOf ? labelOf(day) : dayLabel(day, count, today)}
                marked={count > 0}
                selected={key === selectedKey}
                isToday={day.hasSame(today, "day")}
                dimmed={month !== undefined && day.month !== month}
                onPress={() => onSelect(key)}
                markColor={markColors?.get(key) ?? markColor}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Day({
  day,
  weekday,
  label,
  marked,
  selected,
  isToday,
  dimmed,
  onPress,
  markColor,
}: {
  day: DateTime;
  weekday: string | null;
  label: string;
  marked: boolean;
  selected: boolean;
  isToday: boolean;
  dimmed: boolean;
  onPress: () => void;
  markColor: Color;
}) {
  const colors = useColors();
  const styles = useStyles();
  const numberColor = selected ? (isToday ? colors.white : colors.onEspresso) : isToday ? colors.clayText : dimmed ? colors.muted : colors.espresso;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.column, styles.day, pressed && styles.pressed]}
    >
      {weekday ? (
        <Text variant="caption" color={colors.muted} maxFontSizeMultiplier={DAY_MAX_SCALE}>
          {weekday}
        </Text>
      ) : null}
      <View style={[styles.number, selected && { backgroundColor: isToday ? colors.clay : colors.espresso }]}>
        <Text
          variant="body"
          color={numberColor}
          maxFontSizeMultiplier={DAY_MAX_SCALE}
          style={(isToday || selected) && styles.strong}
        >
          {day.day}
        </Text>
      </View>
      <View style={[styles.mark, marked && { backgroundColor: markColor }]} />
    </Pressable>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    grid: { gap: 2 },
    week: { flexDirection: "row" },
    column: { flex: 1, minWidth: 0 },
    letter: { textAlign: "center", fontFamily: fonts.semibold },
    day: {
      minHeight: MIN_TARGET + space.sm,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: space.xs,
      borderRadius: radius.sm,
      gap: 2,
    },
    number: {
      minWidth: 34,
      minHeight: 34,
      paddingHorizontal: 2,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    strong: { fontFamily: fonts.semibold },
    mark: { width: 7, height: 7, borderRadius: 4 },
    pressed: { backgroundColor: colors.panel },
  }),
);
