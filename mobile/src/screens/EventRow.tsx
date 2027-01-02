import { StyleSheet, View } from "react-native";

import type { Event } from "@/data/types";
import { CANCELLED_LABEL } from "@/shared/cancelled";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { coverOf } from "@/shared/coverPhoto";
import { dateTile } from "@/shared/format";
import { formatEventTime } from "@/shared/zone";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { CancelledLabel } from "@/ui/CancelledLabel";
import { PressableCard } from "@/ui/Card";
import { CoverThumb } from "@/ui/CoverThumb";
import { Text } from "@/ui/Text";

export function eventSummary(event: Event, zone: string, timeLabel?: string): string {
  return [timeLabel ?? formatEventTime(event.start_time, zone), event.location].filter(Boolean).join(" · ");
}

/**
 * What VoiceOver reads for a row whose cover photo has a description; undefined for any other, which reads its own
 * texts. The row is one control, so VoiceOver never reaches the photo itself.
 */
export function describedRowLabel(parts: { before?: string; event: Event; line: string }): string | undefined {
  const { before, event, line } = parts;
  const description = coverOf(event)?.description;
  if (!description) return undefined;
  return [before, isCancelledOccurrence(event) ? CANCELLED_LABEL : null, event.title, line, description].filter(Boolean).join(", ");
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
  showCover = false,
}: {
  event: Event;
  zone: string;
  onPress: () => void;
  selected?: boolean;
  showTile?: boolean;
  groupName?: string;
  /** Shown in place of the start time, for a day's row of an event that runs over several days. */
  timeLabel?: string;
  showCover?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const summary = eventSummary(event, zone, timeLabel);
  const line = groupName ? `${groupName} · ${summary}` : summary;
  const tile = dateTile(event.start_time, zone);
  const stacked = useStacked();
  const cover = showCover ? coverOf(event) : null;
  const thumb = cover ? <CoverThumb cover={cover} /> : null;
  return (
    <PressableCard
      onPress={onPress}
      selected={selected}
      style={[styles.row, adaptiveRowStyle(stacked)]}
      accessibilityLabel={cover ? describedRowLabel({ before: showTile ? `${tile.weekday} ${tile.day}` : undefined, event, line }) : undefined}
      accessibilityHint="Opens the event"
    >
      {showTile ? (
        <View style={styles.leading}>
          <View style={styles.tile}>
            <Text variant="eyebrow" color={colors.clayText} maxFontSizeMultiplier={1.3}>
              {tile.weekday}
            </Text>
            <Text variant="heading" maxFontSizeMultiplier={1.3}>
              {tile.day}
            </Text>
          </View>
          {stacked ? thumb : null}
        </View>
      ) : null}
      <View style={styles.text}>
        {isCancelledOccurrence(event) ? <CancelledLabel /> : null}
        <Text variant="bodyStrong">{event.title}</Text>
        <Text variant="callout" color={colors.muted}>
          {line}
        </Text>
      </View>
      {stacked && showTile ? null : thumb}
    </PressableCard>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.md },
    leading: { flexDirection: "row", alignItems: "center", gap: space.md },
    tile: {
      minWidth: 52,
      paddingVertical: space.xs,
      borderRadius: radius.sm,
      backgroundColor: colors.panel,
      alignItems: "center",
    },
    text: { ...adaptiveText, gap: 2 },
  }),
);
