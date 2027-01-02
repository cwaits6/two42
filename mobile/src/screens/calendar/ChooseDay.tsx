import { DateTime } from "luxon";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { NO_DATE } from "@/shared/copyEvent";
import { isoToLocalInput, localToUTCISO } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import DatePicker from "@/ui/DatePicker";
import { Text } from "@/ui/Text";

import { DayGrid } from "./DayGrid";
import { monthPeriod, step } from "./grid";
import { PeriodNav } from "./PeriodNav";
import { useDeviceWeekStart } from "./weekStart";

const NO_COUNTS = new Map<string, number>();
// A day on which no clock changes, to show a time of day that has no date yet.
const ANY_DAY = "2001-01-15";
const dayLabel = (day: DateTime) => day.setLocale("en-US").toFormat("cccc, LLLL d, yyyy");

/**
 * A date the form has none for yet: "No date", which opens a month to choose the day from. The phone's own
 * picker always holds a date, and says nothing when the host taps the one it holds.
 */
export function ChooseDay({
  label,
  zone,
  clock,
  onClock,
  onDay,
  disabled,
  testID,
}: {
  label: string;
  zone: string;
  /** The time of day, "HH:mm", when it is known before the date. */
  clock?: string;
  onClock?: (clock: string) => void;
  /** Called with "YYYY-MM-DD". */
  onDay: (day: string) => void;
  disabled: boolean;
  testID: string;
}) {
  const colors = useColors();
  const today = DateTime.now().setZone(zone).startOf("day");
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DateTime>(today);
  const month = monthPeriod(anchor, today, useDeviceWeekStart());
  return (
    <>
      <AdaptiveRow style={styles.row}>
        <Text variant="bodyStrong" style={adaptiveText}>
          {label}
        </Text>
        <View style={styles.controls}>
          <Button
            kind="secondary"
            label={NO_DATE}
            accessibilityLabel={`${label}, ${NO_DATE}`}
            accessibilityState={{ expanded: open, disabled }}
            disabled={disabled}
            onPress={() => setOpen(!open)}
            testID={testID}
          />
          {clock ? (
            <DatePicker
              testID={`${testID}-clock`}
              accessibilityLabel={`${label}, time`}
              value={new Date(localToUTCISO(`${ANY_DAY}T${clock}`, zone))}
              mode="time"
              display="compact"
              timeZoneName={zone}
              disabled={disabled}
              onValueChange={(_e, picked) => onClock?.(isoToLocalInput(picked.toISOString(), zone).slice(11, 16))}
            />
          ) : null}
        </View>
      </AdaptiveRow>
      {open && !disabled ? (
        <View style={styles.month} testID={`${testID}-month`}>
          <PeriodNav title={month.title} unit="month" onStep={(by) => setAnchor(step(anchor, "month", by))} onToday={() => setAnchor(today)} />
          <View style={Platform.OS === "android" && styles.days}>
            <DayGrid
              days={month.days}
              counts={NO_COUNTS}
              selectedKey=""
              today={today}
              onSelect={onDay}
              month={anchor.month}
              markColor={colors.clay}
              labelOf={dayLabel}
            />
          </View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.sm, justifyContent: "space-between" },
  controls: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  // Out into the card's padding, so seven days stay wide enough to tap.
  month: { gap: space.sm, marginHorizontal: -space.sm },
  // To the card's edge and a little over it: seven 48 dp days take 336 of a 360 dp window.
  days: { marginHorizontal: -space.md },
});
