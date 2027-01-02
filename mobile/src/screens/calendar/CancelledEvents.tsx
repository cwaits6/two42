import { useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";

import type { Event } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import {
  CANCELLED_EVENTS_HELP,
  CANCELLED_EVENTS_LABEL,
  cancelledEventLine,
  NO_CANCELLED_EVENTS,
  type CancelledEventRow,
} from "@/shared/cancelled";
import { useLoad } from "@/shared/useLoad";
import { dayKey, localToUTCISO } from "@/shared/zone";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { useSheetEnd } from "@/ui/sheetEnd";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { eventHref } from "./allGroups";
import { useEventChanges } from "./eventChanges";

/** The page of a row's date. A date moved to another day is found by the day it had in its series. */
export function cancelledEventHref(routeGroupId: string, row: CancelledEventRow, zone: string): Href {
  const event: Pick<Event, "id" | "group_id" | "start_time"> = { id: row.event_id, group_id: row.group_id, start_time: row.starts_at };
  if (row.occurrence_date && dayKey(row.starts_at, zone) !== row.occurrence_date) {
    event.start_time = localToUTCISO(`${row.occurrence_date}T12:00`, zone);
  }
  return eventHref(routeGroupId, event);
}

/** What the member can still restore, in the group shown or in all of theirs; each row opens the page that restores it. */
export function CancelledEvents({ all }: { all: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh } = useLoad(
    () => backend.cancelledEvents(viewer, all ? null : group.groupId),
    [group.groupId, all],
    "/g/[groupId]/calendar",
  );
  useEventChanges(() => refresh());
  const zone = viewer.timeZone;

  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.content, useSheetEnd()]} testID="cancelled-events">
      <Text variant="title">{CANCELLED_EVENTS_LABEL}</Text>
      <Text variant="callout" color={colors.muted}>
        {CANCELLED_EVENTS_HELP}
      </Text>
      {state.status === "loading" ? <Loading rows={1} label="Loading cancelled events" /> : null}
      {state.status === "failed" ? <Failed what="cancelled events" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && state.data.length === 0 ? <Empty message={NO_CANCELLED_EVENTS} /> : null}
      {state.status === "ready" && state.data.length > 0 ? (
        <RowGroup>
          {state.data.map((row) => (
            <Row
              key={`${row.event_id}|${row.occurrence_date ?? ""}`}
              label={row.title}
              detail={cancelledEventLine(row, zone)}
              accessibilityHint="Opens the event"
              onPress={() => {
                // The page opens on the calendar's own stack, where Back returns to the calendar.
                router.back();
                router.push(cancelledEventHref(group.groupId, row, zone));
              }}
              testID={`cancelled-event-${row.title}`}
            />
          ))}
        </RowGroup>
      ) : null}
      <Button label="Done" onPress={() => router.back()} testID="cancelled-events-done" />
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  }),
);
