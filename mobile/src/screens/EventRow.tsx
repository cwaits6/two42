import { StyleSheet, View } from "react-native";

import type { Event } from "@/data/types";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { dateTile } from "@/shared/format";
import { formatEventTime } from "@/shared/zone";
import { colors, radius, space } from "@/theme/tokens";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { CancelledLabel } from "@/ui/CancelledLabel";
import { PressableCard } from "@/ui/Card";
import { Text } from "@/ui/Text";

export function eventSummary(event: Event, zone: string, timeLabel?: string): string {
  return [timeLabel ?? formatEventTime(event.start_time, zone), event.location].filter(Boolean).join(" · ");
}

/** A date tile, the event's title, and its time and place. */
export function EventRow({
  event,
  zone,
  onPress,
  selected,
  showTile = true,
  groupName,
  timeLabel,
}: {
  event: Event;
  zone: string;
  onPress: () => void;
  selected?: boolean;
  showTile?: boolean;
  groupName?: string;
  /** Shown in place of the start time, for a day's row of an event that runs over several days. */
  timeLabel?: string;
}) {
  const summary = eventSummary(event, zone, timeLabel);
  const tile = dateTile(event.start_time, zone);
  const stacked = useStacked();
  return (
    <PressableCard onPress={onPress} selected={selected} style={[styles.row, adaptiveRowStyle(stacked)]} accessibilityHint="Opens the event">
      {showTile ? (
        <View style={styles.tile}>
          <Text variant="eyebrow" color={colors.clayText} maxFontSizeMultiplier={1.3}>
            {tile.weekday}
          </Text>
          <Text variant="heading" maxFontSizeMultiplier={1.3}>
            {tile.day}
          </Text>
        </View>
      ) : null}
      <View style={styles.text}>
        {isCancelledOccurrence(event) ? <CancelledLabel /> : null}
        <Text variant="bodyStrong">{event.title}</Text>
        <Text variant="callout" color={colors.muted}>
          {groupName ? `${groupName} · ${summary}` : summary}
        </Text>
      </View>
    </PressableCard>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md },
  tile: {
    minWidth: 52,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.panel,
    alignItems: "center",
  },
  text: { ...adaptiveText, gap: 2 },
});
