import { Pressable, StyleSheet, View } from "react-native";

import type { Event, RsvpStatus } from "@/data/types";
import { describedRowLabel, eventSummary } from "@/screens/EventRow";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { coverOf } from "@/shared/coverPhoto";
import type { EveryDateStatus } from "@/shared/everyDate";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { CancelledLabel } from "@/ui/CancelledLabel";
import { Card, useCardStyles } from "@/ui/Card";
import { CoverThumb } from "@/ui/CoverThumb";
import { Text } from "@/ui/Text";

import { AnswerPlace, SpotFacts } from "./AnswerStatus";
import { EveryDateChoice } from "./EveryDateChoice";
import { ListReply } from "./ListReply";
import type { RowReply } from "./listReplies";

/**
 * A date in the List: its title, time and place open the event, and under
 * them the member answers without opening it. The two are separate touch
 * targets, so the card itself is not pressable.
 */
export function ListRow({
  event,
  zone,
  groupName,
  selected,
  onPress,
  reply,
  viewerId,
  testID,
}: {
  event: Event;
  zone: string;
  /** Named on the row when the calendar shows more than one group. */
  groupName?: string;
  selected?: boolean;
  onPress: () => void;
  /** Null when the date takes no replies. */
  reply:
    | (RowReply & {
        busy: boolean;
        onChoose: (status: RsvpStatus) => void;
        /** The answer for every date being saved, or none. */
        savingEvery: EveryDateStatus | null;
        onChooseEvery: (status: EveryDateStatus) => void;
      })
    | null;
  viewerId: string;
  testID?: string;
}) {
  const colors = useColors();
  const cardStyles = useCardStyles();
  const summary = eventSummary(event, zone);
  const line = groupName ? `${groupName} · ${summary}` : summary;
  const cover = coverOf(event);
  return (
    <Card style={[styles.card, selected && cardStyles.selected]} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={describedRowLabel({ event, line })}
        accessibilityHint="Opens the event"
        accessibilityState={{ selected: !!selected }}
        onPress={onPress}
        style={({ pressed }) => [styles.open, pressed && cardStyles.pressed]}
      >
        <View style={styles.text}>
          {isCancelledOccurrence(event) ? <CancelledLabel /> : null}
          <Text variant="bodyStrong">{event.title}</Text>
          <Text variant="callout" color={colors.muted}>
            {line}
          </Text>
        </View>
        {cover ? <CoverThumb cover={cover} /> : null}
      </Pressable>
      {reply ? (
        <View style={styles.reply}>
          <SpotFacts spots={reply.spots} />
          <ListReply status={reply.status} busy={reply.busy} off={reply.off} onChoose={reply.onChoose} />
          <AnswerPlace lines={reply.place} />
          {reply.everyDate ? (
            <View style={styles.every}>
              <EveryDateChoice
                shown={(reply.everyDate.statuses[viewerId] as EveryDateStatus | undefined) ?? null}
                busy={reply.savingEvery}
                disabled={reply.busy}
                onChoose={reply.onChooseEvery}
                statuses={reply.everyDate.statuses}
                people={reply.everyDate.people}
                viewerId={viewerId}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 0, gap: 0, overflow: "hidden" },
  open: { minHeight: MIN_TARGET, padding: space.lg, flexDirection: "row", alignItems: "center", gap: space.md },
  text: { flex: 1, gap: 2 },
  reply: { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg },
  every: { paddingTop: space.md },
});
