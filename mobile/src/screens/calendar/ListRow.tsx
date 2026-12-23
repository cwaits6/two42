import { Pressable, StyleSheet, View } from "react-native";

import type { Event, RsvpStatus } from "@/data/types";
import { eventSummary } from "@/screens/EventRow";
import { colors, MIN_TARGET, space } from "@/theme/tokens";
import { Card, styles as cardStyles } from "@/ui/Card";
import { Text } from "@/ui/Text";

import { AnswerPlace, SpotFacts } from "./AnswerStatus";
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
  testID,
}: {
  event: Event;
  zone: string;
  /** Named on the row when the calendar shows more than one group. */
  groupName?: string;
  selected?: boolean;
  onPress: () => void;
  /** Null when the date takes no replies. */
  reply: (RowReply & { busy: boolean; onChoose: (status: RsvpStatus) => void }) | null;
  testID?: string;
}) {
  const summary = eventSummary(event, zone);
  return (
    <Card style={[styles.card, selected && cardStyles.selected]} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Opens the event"
        accessibilityState={{ selected: !!selected }}
        onPress={onPress}
        style={({ pressed }) => [styles.open, pressed && cardStyles.pressed]}
      >
        <Text variant="bodyStrong">{event.title}</Text>
        <Text variant="callout" color={colors.muted}>
          {groupName ? `${groupName} · ${summary}` : summary}
        </Text>
      </Pressable>
      {reply ? (
        <View style={styles.reply}>
          <SpotFacts spots={reply.spots} />
          <ListReply status={reply.status} busy={reply.busy} off={reply.off} onChoose={reply.onChoose} />
          <AnswerPlace lines={reply.place} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 0, gap: 0, overflow: "hidden" },
  open: { minHeight: MIN_TARGET, padding: space.lg, gap: 2, justifyContent: "center" },
  reply: { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
