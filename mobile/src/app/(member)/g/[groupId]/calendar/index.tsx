import { Stack, type Href } from "expo-router";
import { Fragment, useState } from "react";

import type { Event } from "@/data/types";
import { GroupChip } from "@/screens/GroupChip";
import { useGroup } from "@/member/GroupContext";
import { EventDetail } from "@/screens/EventDetail";
import { EventRow } from "@/screens/EventRow";
import { backend } from "@/services";
import { dayHeading } from "@/shared/format";
import { useLoad } from "@/shared/useLoad";
import { dayKey } from "@/shared/zone";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const PAGE = 20;

/** A date of an event: an expanded repeat keeps its series id, so the start time tells dates apart. */
const occurrenceKey = (event: Event) => `${event.id}|${event.start_time}`;

function hrefFor(groupId: string, key: string): Href {
  const [id, start] = key.split("|");
  return `/g/${groupId}/calendar/${id}?occurrence=${encodeURIComponent(start)}` as Href;
}

export default function Calendar() {
  const { viewer, group } = useGroup();
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.upcomingEvents(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/calendar",
  );
  const [shown, setShown] = useState(PAGE);
  const selection = useSelection<string>((key) => hrefFor(group.groupId, key));
  const events = state.status === "ready" ? state.data : [];
  const zone = viewer.timeZone;
  const open = selection.selected?.split("|") ?? null;

  const visible = events.slice(0, shown);
  const list = visible.map((event, i) => {
    const day = dayKey(event.start_time, zone);
    const firstOfDay = i === 0 || dayKey(visible[i - 1].start_time, zone) !== day;
    const key = occurrenceKey(event);
    return (
      <Fragment key={key}>
        {firstOfDay ? (
          <Text variant="eyebrow" color={colors.marigoldText} accessibilityRole="header">
            {dayHeading(event.start_time, zone).toUpperCase()}
          </Text>
        ) : null}
        <EventRow
          event={event}
          zone={zone}
          showTile={false}
          selected={selection.selected === key}
          onPress={() => selection.open(key)}
        />
      </Fragment>
    );
  });

  return (
    <>
      <Stack.Screen options={{ title: "Calendar", headerTitle: () => <GroupChip /> }} />
      <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
        {state.status === "loading" ? <Loading label="Loading the calendar" /> : null}
        {state.status === "failed" ? <Failed what="the calendar" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && events.length === 0 ? <Empty message="No upcoming events." /> : null}
        {events.length > 0 ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose an event to see it here."
            list={
              <>
                {list}
                {events.length > shown ? (
                  <Button kind="secondary" label="Show more dates" onPress={() => setShown(shown + PAGE)} />
                ) : null}
              </>
            }
            detail={
              open ? (
                <DetailPane>
                  <EventDetail key={selection.selected} eventId={open[0]} occurrence={open[1]} />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
